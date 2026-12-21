import crypto from 'crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import {
  dbGet,
  dbRun,
  withTransaction,
  normalizePhoneDigits,
  formatIndianPhone,
  hashAadhaar,
  maskAadhaar
} from '../db.js';
import {
  createSession,
  revokeSessionByRefreshToken,
  hashToken,
  signAccessToken,
  authenticateToken
} from '../middleware/auth.js';
import {
  validateBody,
  registerSchema,
  loginSchema,
  refreshSchema,
  otpRequestSchema,
  otpVerifySchema,
  sosPinSchema
} from '../validators/index.js';
import { sendOtpSms, isSmsProviderConfigured } from '../services/sms.js';
import { IS_TEST } from '../config.js';

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: IS_TEST ? 1000 : 10,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip || '')}:${String(req.body?.loginInput || '').toLowerCase()}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many login attempts. Please wait 15 minutes.' }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: IS_TEST ? 1000 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many registrations from this IP. Please try again later.' }
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: IS_TEST ? 1000 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many OTP requests. Please wait 15 minutes.' }
});

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    phone: u.phone,
    email: u.email,
    role: u.role,
    aadhaarMasked: u.aadhaarMasked || null,
    societyId: u.societyId || null,
    workerId: u.workerId || null,
    kycVerified: Boolean(u.kycVerified)
  };
}

// POST /api/auth/register
router.post('/register', registerLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const { name, phone, email, password, role, aadhaarNo, societyId, category, hourlyRate, lat, lng, sosPin } = req.validatedBody;

    const phoneDigits = normalizePhoneDigits(phone);
    if (!phoneDigits) {
      return res.status(400).json({ success: false, error: 'Phone must be a valid 10-digit Indian mobile number.' });
    }
    const formattedPhone = formatIndianPhone(phoneDigits);
    const cleanEmail = email ? email.trim().toLowerCase() : null;

    if (!/^[\p{L}\p{M}\s.'-]+$/u.test(name)) {
      return res.status(400).json({ success: false, error: 'Full name can only contain letters, spaces, and hyphens.' });
    }
    if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      return res.status(400).json({ success: false, error: 'Password must contain uppercase, lowercase, number, and symbol.' });
    }

    // Indexed duplicate checks (no full table scans)
    const dupPhone = await dbGet('SELECT id, role FROM users WHERE phoneDigits = ?', [phoneDigits]);
    if (dupPhone) {
      return res.status(409).json({ success: false, alreadyRegistered: true, field: 'phone', error: 'This mobile number is already registered.' });
    }
    if (cleanEmail) {
      const dupEmail = await dbGet('SELECT id FROM users WHERE LOWER(email) = ?', [cleanEmail]);
      if (dupEmail) {
        return res.status(409).json({ success: false, alreadyRegistered: true, field: 'email', error: 'This email address is already registered.' });
      }
    }

    let aadhaarMasked = null;
    let aadhaarHash = null;
    let society = null;
    let validatedRate = null;

    if (role === 'worker') {
      const cleanAadhaar = String(aadhaarNo || '').replace(/\D/g, '');
      if (cleanAadhaar.length !== 12 || /^(\d)\1{11}$/.test(cleanAadhaar)) {
        return res.status(400).json({ success: false, error: 'Aadhaar must be exactly 12 valid numeric digits.' });
      }
      aadhaarMasked = maskAadhaar(cleanAadhaar);
      aadhaarHash = hashAadhaar(cleanAadhaar);
      const dupAadhaar = await dbGet('SELECT id FROM users WHERE aadhaarHash = ?', [aadhaarHash]);
      if (dupAadhaar) {
        return res.status(409).json({ success: false, alreadyRegistered: true, field: 'aadhaar', error: 'This Aadhaar number is already registered.' });
      }

      if (!societyId) {
        return res.status(400).json({ success: false, error: 'A valid societyId is required for worker registration.' });
      }
      society = await dbGet('SELECT * FROM societies WHERE id = ?', [societyId]);
      if (!society) {
        return res.status(400).json({ success: false, error: 'Specified cooperative society does not exist.' });
      }

      const floor = Math.max(300, Number(society.wageFloor) || 300);
      const rateNum = Number(hourlyRate);
      if (!Number.isFinite(rateNum) || rateNum < floor || rateNum > 5000) {
        return res.status(400).json({ success: false, error: `Hourly rate must be between ₹${floor} and ₹5,000.` });
      }
      validatedRate = rateNum;
    }

    const userId = crypto.randomUUID();
    const workerId = role === 'worker' ? crypto.randomUUID() : null;
    const passwordHash = await bcrypt.hash(password, 10);
    const sosPinHash = sosPin ? await bcrypt.hash(sosPin, 10) : null;
    const createdAt = new Date().toISOString();

    await withTransaction(async () => {
      if (role === 'worker') {
        const finalLat = Number.isFinite(lat) ? lat : 28.6139;
        const finalLng = Number.isFinite(lng) ? lng : 77.2090;
        const cat = category || 'electrician';
        // Ignore any client-supplied kycStatus/policeVerification/ayushmanCard/pfAccountNumber.
        // Always start as 'Pending Verification'.
        await dbRun(
          `INSERT INTO workers (id, name, photo, category, societyId, societyName, rating, reviewsCount, jobsCompleted, experienceYears, hourlyRate, lat, lng, ncctLevel, kycStatus, policeVerification, ayushmanCard, pfAccountNumber, onDuty, skills, phone)
           VALUES (?, ?, NULL, ?, ?, ?, 0, 0, 0, 1, ?, ?, ?, 'Pending Assessment', 'Pending Verification', 'Pending Verification', NULL, NULL, 0, ?, ?)`,
          [workerId, name, cat, society.id, society.name, validatedRate, finalLat, finalLng, JSON.stringify([cat]), formattedPhone]
        );
      }

      await dbRun(
        `INSERT INTO users (id, name, phone, phoneDigits, email, password, role, aadhaarNo, aadhaarMasked, aadhaarHash, societyId, workerId, sosPinHash, kycVerified, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?)`,
        [userId, name, formattedPhone, phoneDigits, cleanEmail, passwordHash, role, aadhaarMasked, aadhaarHash, society ? society.id : null, workerId, sosPinHash, createdAt]
      );
    });

    const newUser = await dbGet('SELECT * FROM users WHERE id = ?', [userId]);
    const session = await createSession(newUser);
    res.status(201).json({
      success: true,
      message: 'Account registered successfully.',
      user: sanitizeUser(newUser),
      ...session
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { loginInput, password } = req.validatedBody;
    const trimmed = loginInput.trim();
    const phoneDigits = normalizePhoneDigits(trimmed);

    let user = await dbGet('SELECT * FROM users WHERE LOWER(email) = ?', [trimmed.toLowerCase()]);
    if (!user && phoneDigits) {
      user = await dbGet('SELECT * FROM users WHERE phoneDigits = ?', [phoneDigits]);
    }
    if (!user || !user.password) {
      return res.status(401).json({ success: false, error: 'Invalid credentials.' });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({ success: false, error: 'Invalid credentials.' });
    }

    const session = await createSession(user);
    res.json({
      success: true,
      user: sanitizeUser(user),
      ...session
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/refresh
router.post('/refresh', validateBody(refreshSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.validatedBody;
    const tokenHash = hashToken(refreshToken);
    const session = await dbGet('SELECT * FROM sessions WHERE refreshTokenHash = ?', [tokenHash]);
    if (!session || session.revokedAt || new Date(session.expiresAt).getTime() < Date.now()) {
      return res.status(401).json({ success: false, error: 'Refresh token invalid or expired.' });
    }
    const user = await dbGet('SELECT * FROM users WHERE id = ?', [session.userId]);
    if (!user) {
      return res.status(401).json({ success: false, error: 'User not found.' });
    }
    res.json({ success: true, token: signAccessToken(user), user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout (revoke refresh token)
router.post('/logout', async (req, res, next) => {
  try {
    const refreshToken = req.body?.refreshToken;
    await revokeSessionByRefreshToken(refreshToken);
    res.json({ success: true, message: 'Logged out.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/request-otp
router.post('/request-otp', otpLimiter, validateBody(otpRequestSchema), async (req, res, next) => {
  try {
    if (!isSmsProviderConfigured()) {
      return res.status(501).json({ success: false, error: 'SMS OTP provider is not configured.' });
    }
    const phoneDigits = normalizePhoneDigits(req.validatedBody.phone);
    if (!phoneDigits) {
      return res.status(400).json({ success: false, error: 'Invalid 10-digit mobile number.' });
    }
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = await bcrypt.hash(code, 8);
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);

    await dbRun(
      'INSERT INTO otp_challenges (id, phoneDigits, codeHash, attempts, maxAttempts, verified, expiresAt, createdAt) VALUES (?, ?, ?, 0, 5, 0, ?, ?)',
      [id, phoneDigits, codeHash, expiresAt.toISOString(), now.toISOString()]
    );
    await sendOtpSms(phoneDigits, code);
    res.json({ success: true, message: 'OTP sent to registered mobile number.', expiresInSeconds: 300 });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/verify-otp
router.post('/verify-otp', otpLimiter, validateBody(otpVerifySchema), async (req, res, next) => {
  try {
    if (!isSmsProviderConfigured()) {
      return res.status(501).json({ success: false, error: 'SMS OTP provider is not configured.' });
    }
    const phoneDigits = normalizePhoneDigits(req.validatedBody.phone);
    if (!phoneDigits) {
      return res.status(400).json({ success: false, error: 'Invalid 10-digit mobile number.' });
    }
    const challenge = await dbGet(
      'SELECT * FROM otp_challenges WHERE phoneDigits = ? AND verified = 0 ORDER BY createdAt DESC LIMIT 1',
      [phoneDigits]
    );
    if (!challenge) {
      return res.status(400).json({ success: false, error: 'No active OTP request found.' });
    }
    if (new Date(challenge.expiresAt).getTime() < Date.now()) {
      return res.status(400).json({ success: false, error: 'OTP expired. Request a new code.' });
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      return res.status(429).json({ success: false, error: 'Maximum OTP attempts exceeded.' });
    }

    const match = await bcrypt.compare(req.validatedBody.otp, challenge.codeHash);
    if (!match) {
      await dbRun('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?', [challenge.id]);
      return res.status(400).json({ success: false, error: 'Invalid OTP code.' });
    }

    await dbRun('UPDATE otp_challenges SET verified = 1 WHERE id = ?', [challenge.id]);
    res.json({ success: true, verified: true, message: 'OTP verified successfully.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/sos-pin (workers set/update their personal hashed stand-down PIN)
router.post('/sos-pin', authenticateToken, validateBody(sosPinSchema), async (req, res, next) => {
  try {
    const hash = await bcrypt.hash(req.validatedBody.pin, 10);
    await dbRun('UPDATE users SET sosPinHash = ? WHERE id = ?', [hash, req.user.id]);
    res.json({ success: true, message: 'Personal SOS stand-down PIN updated.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', authenticateToken, (req, res) => {
  res.json({ success: true, user: sanitizeUser(req.user) });
});

export default router;
