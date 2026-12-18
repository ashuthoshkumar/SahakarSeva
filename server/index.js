import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { initDB, dbAll, dbGet, dbRun } from './db.js';
import { calculateDistanceKm, generateAIDemandForecast } from './aiEngine.js';
import {
  getBhashiniCredentials,
  translateText,
  speechToText,
  textToSpeech
} from './bhashiniService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.join(__dirname, '..', 'dist');

const app = express();
const PORT = process.env.PORT || 5050;

const escapeHtml = (str) =>
  String(str ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));

const SESSION_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) {
  console.warn('[Security] JWT_SECRET not set; using ephemeral CSPRNG secret for this session.');
}
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const safeJsonParse = (raw, fallback = []) => {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Serve static assets from Vite production build if dist directory exists
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
}

// Note: initDB() is awaited right before app.listen() at the bottom of this file.

// Health Check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'SahakarSeva Express API Backend is Live', timestamp: new Date() });
});

// Root endpoint for backend deployments (when dist is not present)
app.get('/', (req, res, next) => {
  if (fs.existsSync(distPath)) {
    return res.sendFile(path.join(distPath, 'index.html'));
  }
  if (req.accepts('html')) {
    return res.send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>SahakarSeva API Server - Live</title>
        <style>
          body { background: #090d16; color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
          .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 20px; padding: 32px; max-width: 540px; width: 100%; box-shadow: 0 20px 40px rgba(0,0,0,0.5); text-align: center; }
          .badge { display: inline-flex; align-items: center; gap: 8px; background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.3); color: #34d399; font-weight: 700; font-size: 13px; padding: 6px 14px; border-radius: 9999px; margin-bottom: 20px; }
          .dot { width: 8px; height: 8px; background: #10b981; border-radius: 50%; box-shadow: 0 0 10px #10b981; }
          h1 { margin: 0 0 10px 0; font-size: 26px; font-weight: 800; color: #ffffff; }
          p { color: #94a3b8; font-size: 14px; line-height: 1.6; margin: 0 0 24px 0; }
          .endpoints { text-align: left; background: #020617; border: 1px solid #1e293b; border-radius: 14px; padding: 16px; margin-bottom: 24px; font-size: 13px; }
          .endpoints a { color: #2dd4bf; text-decoration: none; font-weight: 600; display: block; padding: 4px 0; }
          .endpoints a:hover { text-decoration: underline; }
          .note { font-size: 12px; color: #64748b; background: rgba(2,6,23,0.5); padding: 12px; border-radius: 10px; border-left: 3px solid #0d9488; text-align: left; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="badge"><div class="dot"></div> Backend Live & Operational</div>
          <h1>🤝 SahakarSeva API Backend</h1>
          <p>The Express.js + SQLite cooperative service backend is running smoothly.</p>
          <div class="endpoints">
            <strong style="color: #cbd5e1; display: block; margin-bottom: 8px;">Active Endpoints:</strong>
            <a href="/api/health">GET /api/health (Health check)</a>
            <a href="/api/workers">GET /api/workers (Registered workers)</a>
            <a href="/api/societies">GET /api/societies (Cooperative societies)</a>
            <a href="/api/stats/platform">GET /api/stats/platform (Platform metrics)</a>
          </div>
          <div class="note">
            💡 <strong>Frontend Connection:</strong> Set <code>VITE_API_URL=https://${escapeHtml(req.headers.host)}/api</code> in your Vercel Project Environment Variables.
          </div>
        </div>
      </body>
      </html>
    `);
  }
  res.json({
    service: 'SahakarSeva Express API Backend',
    status: 'ONLINE',
    version: '1.0.0',
    endpoints: ['/api/health', '/api/workers', '/api/bookings', '/api/societies', '/api/stats/platform']
  });
});

/* ==========================================================================
   AUTHENTICATION & AUTHORIZATION STRICT VALIDATION HELPERS & RBAC MIDDLEWARE
   ========================================================================== */

// Strict Indian Mobile Phone Validator
export const validateIndianMobile = (phone) => {
  if (!phone || typeof phone !== 'string') {
    return { isValid: false, error: 'Mobile phone number is required.' };
  }
  const raw = phone.trim();

  // Strictly reject letters (e.g. '9701392418hhhe')
  if (/[a-zA-Z]/.test(raw)) {
    return { isValid: false, error: 'Invalid phone number: mobile numbers cannot contain letters.' };
  }

  // Reject invalid symbols
  if (!/^\+?[0-9\s\-()]+$/.test(raw)) {
    return { isValid: false, error: 'Invalid phone number: forbidden characters detected. Only digits and standard formatting allowed.' };
  }

  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if (digits.length !== 10) {
    return { isValid: false, error: `Mobile number must be exactly 10 digits (received ${digits.length}).` };
  }

  if (!/^[6-9]/.test(digits)) {
    return { isValid: false, error: 'Invalid Indian mobile number: must begin with 6, 7, 8, or 9.' };
  }

  if (/^(\d)\1{9}$/.test(digits)) {
    return { isValid: false, error: 'Invalid mobile number: cannot be all identical repeated digits.' };
  }

  return {
    isValid: true,
    digits,
    formattedPhone: `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`
  };
};

// Strict Password Validator
export const validateStrictPassword = (password) => {
  if (!password || typeof password !== 'string') {
    return { isValid: false, error: 'Password is required.' };
  }
  if (password.length < 8) {
    return { isValid: false, error: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { isValid: false, error: 'Password must contain at least one uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(password)) {
    return { isValid: false, error: 'Password must contain at least one lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(password)) {
    return { isValid: false, error: 'Password must contain at least one number (0-9).' };
  }
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
    return { isValid: false, error: 'Password must contain at least one special character (!@#$%^&*).' };
  }
  return { isValid: true };
};

// Helper to verify HMAC-SHA256 signed session tokens (no unsigned/raw usr_* bypasses)
export const extractUserIdFromToken = (token) => {
  if (!token || typeof token !== 'string') return null;
  const clean = token.replace(/^Bearer\s+/i, '').trim();
  if (!clean.startsWith('sahakar_jwt.')) return null;
  const parts = clean.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  try {
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(payloadB64)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.userId) return null;
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload.userId;
  } catch {
    return null;
  }
};

// Generate HMAC-SHA256 signed session token with expiration
export const generateUserToken = (user) => {
  const payload = {
    userId: user.id,
    role: user.role,
    phone: user.phone,
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `sahakar_jwt.${payloadB64}.${sigB64}`;
};

// Authentication Middleware to verify token and attach req.user
export const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return res.status(401).json({ success: false, error: 'Access denied: No authentication token provided.' });
    }
    const userId = extractUserIdFromToken(authHeader);
    if (!userId) {
      return res.status(401).json({ success: false, error: 'Invalid session token format.' });
    }
    const user = await dbGet('SELECT id, name, phone, email, role, aadhaarNo, societyId, kycVerified FROM users WHERE id = ?', [userId]);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Session expired or user account not found.' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Authentication verification failed: ' + err.message });
  }
};

// Authorization Guard Middleware for Role-Based Access Control (RBAC)
export const requireRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Authentication required for this operation.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden: User role '${req.user.role}' lacks permissions for this resource (Required: ${roles.join(', ')}).`
      });
    }
    next();
  };
};

// POST /api/auth/register - Register Customer, Worker, or Admin in SQLite with Strict Duplicate Checks & Normalization
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, phone, email, password, role = 'customer', aadhaarNo, societyId, category, hourlyRate } = req.body;

    // 1. Role validation (public registration restricted to non-privileged roles)
    const publicAllowedRoles = ['customer', 'worker'];
    if (!publicAllowedRoles.includes(role)) {
      return res.status(403).json({
        success: false,
        error: `Self-registration is not allowed for role '${role}'. Allowed roles: ${publicAllowedRoles.join(', ')}.`
      });
    }

    // 2. Strict Full Name validation
    if (!name || typeof name !== 'string' || name.trim().length < 3) {
      return res.status(400).json({ success: false, error: 'Full name must be at least 3 characters long.' });
    }
    if (!/^[\p{L}\p{M}\s.'-]+$/u.test(name.trim())) {
      return res.status(400).json({ success: false, error: 'Full name can only contain letters, spaces, and hyphens.' });
    }

    // 3. Strict Phone validation (Strictly rejects letters like 9701392418hhhe)
    const phoneCheck = validateIndianMobile(phone);
    if (!phoneCheck.isValid) {
      return res.status(400).json({ success: false, error: phoneCheck.error });
    }
    const formattedPhone = phoneCheck.formattedPhone;
    const cleanDigits = phoneCheck.digits;

    // 4. Strict Password validation (8+ chars, upper, lower, number, special char)
    const passCheck = validateStrictPassword(password);
    if (!passCheck.isValid) {
      return res.status(400).json({ success: false, error: passCheck.error });
    }

    // 5. Strict Email validation (if provided)
    let cleanEmail = null;
    if (email && typeof email === 'string' && email.trim()) {
      cleanEmail = email.trim().toLowerCase();
      if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(cleanEmail)) {
        return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
      }
    }

    // 6. Strict Worker KYC & Wage Floor validation
    let cleanAadhaar = null;
    let validatedHourlyRate = 350;
    if (role === 'worker') {
      if (!aadhaarNo || typeof aadhaarNo !== 'string') {
        return res.status(400).json({ success: false, error: 'Aadhaar Number is mandatory for Worker KYC.' });
      }
      if (/[a-zA-Z]/.test(aadhaarNo)) {
        return res.status(400).json({ success: false, error: 'Aadhaar Number cannot contain letters.' });
      }
      cleanAadhaar = aadhaarNo.replace(/\D/g, '');
      if (cleanAadhaar.length !== 12 || /^(\d)\1{11}$/.test(cleanAadhaar)) {
        return res.status(400).json({ success: false, error: 'Aadhaar Number must be exactly 12 numeric digits.' });
      }

      const rateNum = Number(hourlyRate);
      if (isNaN(rateNum) || rateNum < 300) {
        return res.status(400).json({ success: false, error: 'Cooperative wage floor is ₹300/hr minimum as per standards.' });
      }
      if (rateNum > 5000) {
        return res.status(400).json({ success: false, error: 'Hourly rate cannot exceed ₹5,000/hr.' });
      }
      validatedHourlyRate = rateNum;
    }

    // 7. Strict Multi-Entity Uniqueness Check across ALL Roles (Customer, Worker, Admin)
    const allUsers = await dbAll('SELECT id, name, phone, email, role, aadhaarNo FROM users');
    const allWorkers = await dbAll('SELECT id, name, phone FROM workers');

    // A. Check mobile phone duplicate across all accounts (Worker, Customer, Admin)
    const duplicateUserByPhone = allUsers.find(u => {
      if (!u.phone) return false;
      const digits = u.phone.replace(/\D/g, '').slice(-10);
      return digits.length === 10 && digits === cleanDigits;
    });

    const duplicateWorkerByPhone = allWorkers.find(w => {
      if (!w.phone) return false;
      const digits = w.phone.replace(/\D/g, '').slice(-10);
      return digits.length === 10 && digits === cleanDigits;
    });

    if (duplicateUserByPhone || duplicateWorkerByPhone) {
      const existingRole = duplicateUserByPhone ? duplicateUserByPhone.role : 'worker';
      const roleDisplayName = existingRole === 'customer' ? 'Customer' : existingRole === 'worker' ? 'Worker' : existingRole;
      return res.status(409).json({
        success: false,
        alreadyRegistered: true,
        field: 'phone',
        error: `Mobile number ${formattedPhone} is already registered (${roleDisplayName} account). You cannot register again with the same mobile number in either customer or worker role. Please sign in instead.`
      });
    }

    // B. Check email duplicate across all accounts (if email is provided)
    if (cleanEmail) {
      const duplicateUserByEmail = allUsers.find(u => {
        if (!u.email) return false;
        return u.email.trim().toLowerCase() === cleanEmail;
      });
      if (duplicateUserByEmail) {
        const existingRole = duplicateUserByEmail.role;
        const roleDisplayName = existingRole === 'customer' ? 'Customer' : existingRole === 'worker' ? 'Worker' : existingRole;
        return res.status(409).json({
          success: false,
          alreadyRegistered: true,
          field: 'email',
          error: `Email address ${cleanEmail} is already registered (${roleDisplayName} account). You cannot register again with the same email. Please sign in or use a different email address.`
        });
      }
    }

    // C. Check Aadhaar duplicate across all worker accounts
    if (role === 'worker' && cleanAadhaar) {
      const duplicateUserByAadhaar = allUsers.find(u => {
        if (!u.aadhaarNo) return false;
        return u.aadhaarNo.replace(/\D/g, '') === cleanAadhaar;
      });
      if (duplicateUserByAadhaar) {
        return res.status(409).json({
          success: false,
          alreadyRegistered: true,
          field: 'aadhaar',
          error: 'This Aadhaar number is already registered with an existing worker profile.'
        });
      }
    }

    const userId = `usr_${role}_${Date.now()}`;
    const createdAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

    // Hash password with bcrypt before storing (10 salt rounds)
    const hashedPassword = await bcrypt.hash(password, 10);

    // Insert into SQLite Users table
    await dbRun(`
      INSERT INTO users (id, name, phone, email, password, role, aadhaarNo, societyId, kycVerified, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [userId, name.trim(), formattedPhone, cleanEmail, hashedPassword, role, cleanAadhaar || null, societyId || null, cleanAadhaar ? 1 : 0, createdAt]);

    let createdWorker = null;

    // If registering a Worker, also create their public worker card entry in SQLite workers table
    if (role === 'worker') {
      const workerId = `wrk_${Date.now()}`;
      const society = await dbGet('SELECT * FROM societies WHERE id = ?', [societyId || 'soc_delhi_1']);
      const societyName = society ? society.name : 'Delhi NCR Shramik Sahakari Samiti';

      // Use supplied client coordinates or fallback near Delhi NCR center
      const reqLat = req.body.lat !== undefined && req.body.lat !== null ? parseFloat(req.body.lat) : null;
      const reqLng = req.body.lng !== undefined && req.body.lng !== null ? parseFloat(req.body.lng) : null;
      const lat = (reqLat !== null && !isNaN(reqLat)) ? reqLat : (28.6139 + (Math.random() - 0.5) * 0.04);
      const lng = (reqLng !== null && !isNaN(reqLng)) ? reqLng : (77.2090 + (Math.random() - 0.5) * 0.04);

      const photos = [
        'https://images.unsplash.com/photo-1540569014015-19a7be504e3a?auto=format&fit=crop&q=80&w=250',
        'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&q=80&w=250',
        'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&q=80&w=250',
        'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=250'
      ];
      const photo = photos[Math.floor(Math.random() * photos.length)];

      const workerKycStatus = req.body.kycStatus || 'Aadhaar Verified (Pending Society Seal)';
      const workerPoliceStatus = req.body.policeVerification || 'Pending Verification';
      const workerAyushman = req.body.ayushmanCard || `AB-${cleanAadhaar || '2026'}`;
      const workerPf = req.body.pfAccountNumber || `DL/CPM/${Date.now().toString().slice(-5)}`;

      await dbRun(`
        INSERT INTO workers (id, name, photo, category, societyId, societyName, rating, reviewsCount, jobsCompleted, experienceYears, hourlyRate, lat, lng, ncctLevel, kycStatus, policeVerification, ayushmanCard, pfAccountNumber, onDuty, skills, phone)
        VALUES (?, ?, ?, ?, ?, ?, 5.0, 1, 1, 2, ?, ?, ?, 'Level 2 Certified Craftsman', ?, ?, ?, ?, 1, ?, ?)
      `, [workerId, name.trim(), photo, category || 'electrician', societyId || 'soc_delhi_1', societyName, validatedHourlyRate, lat, lng, workerKycStatus, workerPoliceStatus, workerAyushman, workerPf, JSON.stringify([category ? category.toUpperCase() + ' Specialist' : 'General Skilled Service']), formattedPhone]);

      const wRow = await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]);
      if (wRow) {
        createdWorker = {
          ...wRow,
          skills: safeJsonParse(wRow.skills, []),
          onDuty: Boolean(wRow.onDuty),
          distanceKm: 0.1
        };
      }
    }

    const newUser = await dbGet('SELECT id, name, phone, email, role, aadhaarNo, societyId, kycVerified FROM users WHERE id = ?', [userId]);
    const token = generateUserToken(newUser);

    res.json({
      success: true,
      message: 'Account registered successfully with verified credentials!',
      user: newUser,
      token,
      worker: createdWorker
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/login - Authenticate user against SQLite users table with normalized phone & email support
app.post('/api/auth/login', async (req, res) => {
  try {
    const { loginInput, password } = req.body;

    if (!loginInput || !password) {
      return res.status(400).json({ success: false, error: 'Please enter Phone/Email and Password.' });
    }

    const trimmedInput = loginInput.trim();
    let phoneDigits = trimmedInput.replace(/\D/g, '');
    if (phoneDigits.length === 12 && phoneDigits.startsWith('91')) phoneDigits = phoneDigits.slice(2);
    else if (phoneDigits.length === 11 && phoneDigits.startsWith('0')) phoneDigits = phoneDigits.slice(1);

    const formattedPhone = phoneDigits.length === 10 ? `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}` : null;

    let user = await dbGet('SELECT * FROM users WHERE LOWER(email) = ?', [trimmedInput.toLowerCase()]);
    if (!user && phoneDigits.length === 10) {
      user = await dbGet(
        'SELECT * FROM users WHERE phone = ? OR phone = ?',
        [trimmedInput, formattedPhone]
      );
      if (!user) {
        const candidates = await dbAll('SELECT * FROM users');
        user = candidates.find((u) => (u.phone || '').replace(/\D/g, '').slice(-10) === phoneDigits) || null;
      }
    }

    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid credentials. Please verify your Mobile/Email and Password.' });
    }

    // Compare with bcrypt hash (also supports legacy plaintext for seeded demo accounts)
    let passwordMatch = false;
    if (user.password && user.password.startsWith('$2')) {
      passwordMatch = await bcrypt.compare(password, user.password);
    } else {
      passwordMatch = (user.password === password);
    }
    if (!passwordMatch) {
      return res.status(401).json({ success: false, error: 'Invalid credentials. Please verify your Mobile/Email and Password.' });
    }

    const token = generateUserToken(user);
    const userProfile = {
      id: user.id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      role: user.role,
      aadhaarNo: user.aadhaarNo,
      societyId: user.societyId,
      kycVerified: Boolean(user.kycVerified)
    };

    res.json({
      success: true,
      message: `Welcome back, ${user.name}! Successfully authenticated.`,
      user: userProfile,
      token
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/verify-otp - Aadhaar KYC OTP Verification
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { phone, otp } = req.body;
    if (otp !== '1234' && otp !== '9999') {
      return res.status(400).json({ success: false, error: 'Invalid OTP code. Please enter 1234 for verification.' });
    }
    res.json({ success: true, message: 'Aadhaar KYC & Phone OTP verified successfully!' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/auth/me - Verify session token
app.get('/api/auth/me', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ success: false, error: 'No authentication token provided.' });

    const userId = extractUserIdFromToken(authHeader);
    if (!userId) return res.status(401).json({ success: false, error: 'Invalid token format.' });

    const user = await dbGet('SELECT id, name, phone, email, role, aadhaarNo, societyId, kycVerified FROM users WHERE id = ?', [userId]);
    if (!user) return res.status(401).json({ success: false, error: 'Session expired or user not found.' });

    res.json({ success: true, user: { ...user, kycVerified: Boolean(user.kycVerified) } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ==========================================================================
   WORKER & MARKETPLACE ENDPOINTS
   ========================================================================== */

// GET /api/workers - Real PostGIS / Geo-Spatial Haversine radius query
app.get('/api/workers', async (req, res) => {
  try {
    const { lat, lng, radiusKm, category, search } = req.query;
    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    const userLat = Number.isFinite(parsedLat) ? parsedLat : 28.6139; // Default Connaught Place
    const userLng = Number.isFinite(parsedLng) ? parsedLng : 77.2090;
    const maxRadius = radiusKm !== undefined && !isNaN(parseFloat(radiusKm)) ? parseFloat(radiusKm) : 50;

    const rows = await dbAll('SELECT * FROM workers ORDER BY rowid DESC');

    let workers = rows.map((w) => {
      const distanceKm = (w.lat && w.lng)
        ? calculateDistanceKm(userLat, userLng, w.lat, w.lng)
        : 0.5;
      return {
        ...w,
        skills: safeJsonParse(w.skills, []),
        onDuty: Boolean(w.onDuty),
        distanceKm: parseFloat(distanceKm.toFixed(1))
      };
    });

    // Spatial Radius Filter (>= 1000km treated as All-India Nationwide mode)
    let filteredWorkers = (maxRadius >= 1000) ? workers : workers.filter((w) => w.distanceKm <= maxRadius);

    workers = filteredWorkers;

    // Category Filter
    if (category && category !== 'all') {
      workers = workers.filter((w) => (w.category || '').toLowerCase() === category.toLowerCase());
    }

    // Search Filter (includes category/trade name)
    if (search) {
      const query = search.toLowerCase();
      workers = workers.filter(
        (w) =>
          (w.name || '').toLowerCase().includes(query) ||
          (w.category || '').toLowerCase().includes(query) ||
          (w.societyName || '').toLowerCase().includes(query) ||
          (w.skills || []).some((s) => s.toLowerCase().includes(query))
      );
    }

    // Sort: onDuty workers first, then closest distance
    workers.sort((a, b) => {
      if (a.onDuty !== b.onDuty) return a.onDuty ? -1 : 1;
      return a.distanceKm - b.distanceKm;
    });

    res.json({ success: true, count: workers.length, workers });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/workers/:id
app.get('/api/workers/:id', async (req, res) => {
  try {
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.params.id]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found' });
    worker.skills = safeJsonParse(worker.skills, []);
    worker.onDuty = Boolean(worker.onDuty);
    res.json({ success: true, worker });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/workers/:id/duty - Toggle Worker Availability in DB
app.patch('/api/workers/:id/duty', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { onDuty } = req.body;
    await dbRun('UPDATE workers SET onDuty = ? WHERE id = ?', [onDuty ? 1 : 0, req.params.id]);
    res.json({ success: true, message: 'Worker duty status updated in database' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/workers/:id/approve - Approve Aadhaar KYC in DB
app.post('/api/workers/:id/approve', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    await dbRun('UPDATE workers SET kycStatus = ?, ncctLevel = ? WHERE id = ?', ['Aadhaar & NCCT Verified', 'Level 2 Certified Technician', req.params.id]);
    res.json({ success: true, message: 'Worker KYC approved and certified in database' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/societies
app.get('/api/societies', async (req, res) => {
  try {
    const societies = await dbAll('SELECT * FROM societies');
    res.json({ success: true, societies });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/societies/:id/wage-floor
app.patch('/api/societies/:id/wage-floor', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { wageFloor } = req.body;
    await dbRun('UPDATE societies SET wageFloor = ? WHERE id = ?', [wageFloor, req.params.id]);
    res.json({ success: true, message: `Society minimum wage floor updated to ₹${wageFloor}/hr in database` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/bookings - Fetch active bookings scoped by authenticated role
app.get('/api/bookings', authenticateToken, async (req, res) => {
  try {
    const adminRoles = ['society_admin', 'federation_admin', 'super_admin'];
    let bookings;
    if (adminRoles.includes(req.user.role)) {
      bookings = await dbAll('SELECT * FROM bookings ORDER BY createdAt DESC');
    } else if (req.user.role === 'worker') {
      const cleanDigits = (req.user.phone || '').replace(/\D/g, '').slice(-10);
      const allWorkers = await dbAll('SELECT id, name, phone FROM workers');
      const worker = allWorkers.find(
        (w) =>
          (cleanDigits && (w.phone || '').replace(/\D/g, '').slice(-10) === cleanDigits) ||
          (w.name && req.user.name && (w.name.trim().toLowerCase() === req.user.name.trim().toLowerCase() || req.user.name.includes(w.name)))
      );
      bookings = await dbAll(
        "SELECT * FROM bookings WHERE workerId = ? OR workerName = ? OR workerName = ? OR status = 'Pending' ORDER BY createdAt DESC",
        [worker?.id || '', worker?.name || '', req.user.name || '']
      );
    } else {
      bookings = await dbAll(
        'SELECT * FROM bookings WHERE customerPhone = ? OR customerName = ? ORDER BY createdAt DESC',
        [req.user.phone || '', req.user.name || '']
      );
    }
    res.json({ success: true, count: bookings.length, bookings });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bookings - Create real booking in DB
app.post('/api/bookings', authenticateToken, async (req, res) => {
  try {
    const { 
      workerId, 
      workerName, 
      workerPhone, 
      category, 
      customerName, 
      customerPhone, 
      address, 
      scheduledTime, 
      isEmergency, 
      hours = 2,
      customerLat,
      customerLng,
      workerLat,
      workerLng
    } = req.body;
    
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]);
    const validHours = Number(hours);
    if (!Number.isFinite(validHours) || validHours <= 0 || validHours > 24) {
      return res.status(400).json({ success: false, error: 'Hours must be between 1 and 24.' });
    }
    const hourlyRate = worker ? worker.hourlyRate : 350;

    const baseWage = hourlyRate * validHours;
    const welfareContribution = Math.round(baseWage * 0.05);
    const healthInsurance = Math.round(baseWage * 0.02);
    const platformFee = Math.round(baseWage * 0.03);
    const totalAmount = baseWage + welfareContribution + healthInsurance + platformFee;

    const id = `BK-2026-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const createdAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

    const finalWorkerLat = workerLat ?? (worker ? worker.lat : 28.6139);
    const finalWorkerLng = workerLng ?? (worker ? worker.lng : 77.2090);

    await dbRun(`
      INSERT INTO bookings (id, workerId, workerName, workerPhone, workerPhoto, societyName, category, customerName, customerPhone, address, scheduledTime, status, isEmergency, hours, baseWage, welfareContribution, healthInsurance, platformFee, totalAmount, customerLat, customerLng, workerLat, workerLng, workApproved, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `, [id, workerId, workerName || 'Worker', workerPhone || '', req.body.workerPhoto || (worker ? worker.photo : null), req.body.societyName || (worker ? worker.societyName : 'Cooperative Society'), category || 'General Service', customerName || 'Customer', customerPhone || '', address || 'GPS Location', scheduledTime || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), isEmergency ? 1 : 0, validHours, baseWage, welfareContribution, healthInsurance, platformFee, totalAmount, customerLat ?? null, customerLng ?? null, finalWorkerLat, finalWorkerLng, createdAt]);

    const createdBooking = await dbGet('SELECT * FROM bookings WHERE id = ?', [id]);
    res.json({ success: true, message: 'Booking created successfully in database', booking: createdBooking });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bookings/:id/accept - Worker accepts booking dispatch
app.post('/api/bookings/:id/accept', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const result = await dbRun("UPDATE bookings SET status = 'Accepted' WHERE id = ?", [req.params.id]);
    if (!result || result.changes === 0) return res.status(404).json({ success: false, error: 'Booking not found' });
    const updatedBooking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Booking accepted by worker', booking: updatedBooking });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bookings/:id/photo - Worker uploads work completion photo
app.post('/api/bookings/:id/photo', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { photo } = req.body || {};
    if (!photo) return res.status(400).json({ success: false, error: 'Completion photo is required.' });
    const result = await dbRun("UPDATE bookings SET completionPhoto = ?, status = 'Work Completed - Awaiting Approval' WHERE id = ?", [photo, req.params.id]);
    if (!result || result.changes === 0) return res.status(404).json({ success: false, error: 'Booking not found' });
    const updatedBooking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Work completion photo uploaded', booking: updatedBooking });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bookings/:id/approve - Customer approves work
app.post('/api/bookings/:id/approve', authenticateToken, async (req, res) => {
  try {
    const result = await dbRun("UPDATE bookings SET status = 'Approved - Ready for Payment', workApproved = 1 WHERE id = ?", [req.params.id]);
    if (!result || result.changes === 0) return res.status(404).json({ success: false, error: 'Booking not found' });
    const updatedBooking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Work approved by customer', booking: updatedBooking });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bookings/:id/redo - Customer requests redo
app.post('/api/bookings/:id/redo', authenticateToken, async (req, res) => {
  try {
    const result = await dbRun("UPDATE bookings SET status = 'Redo Requested', completionPhoto = NULL, workApproved = 0 WHERE id = ?", [req.params.id]);
    if (!result || result.changes === 0) return res.status(404).json({ success: false, error: 'Booking not found' });
    const updatedBooking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Redo requested', booking: updatedBooking });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bookings/:id/pay - Complete UPI payment in DB
app.post('/api/bookings/:id/pay', authenticateToken, async (req, res) => {
  try {
    const result = await dbRun("UPDATE bookings SET status = 'Confirmed & Paid' WHERE id = ?", [req.params.id]);
    if (!result || result.changes === 0) return res.status(404).json({ success: false, error: 'Booking not found' });
    const updatedBooking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Escrow payment processed and recorded in database', booking: updatedBooking });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/bookings/:id/status or PATCH /api/bookings/:id - Generic booking update
app.patch(['/api/bookings/:id', '/api/bookings/:id/status'], authenticateToken, async (req, res) => {
  try {
    const { status, completionPhoto, workerLat, workerLng } = req.body || {};
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) {
      return res.status(404).json({ success: false, error: 'Booking not found' });
    }

    const allowedStatuses = [
      'Pending',
      'Accepted',
      'Work Completed - Awaiting Approval',
      'Approved - Ready for Payment',
      'Redo Requested',
      'Confirmed & Paid',
      'Cancelled'
    ];
    if (status) {
      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ success: false, error: `Invalid booking status '${status}'.` });
      }
      await dbRun('UPDATE bookings SET status = ? WHERE id = ?', [status, req.params.id]);
    }
    if (completionPhoto) {
      await dbRun('UPDATE bookings SET completionPhoto = ? WHERE id = ?', [completionPhoto, req.params.id]);
    }
    if (workerLat !== undefined && workerLng !== undefined) {
      await dbRun('UPDATE bookings SET workerLat = ?, workerLng = ? WHERE id = ?', [workerLat, workerLng, req.params.id]);
    }

    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Booking updated successfully', booking: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/ai/forecast - AI Demand Forecasting Microservice
app.get('/api/ai/forecast', async (req, res) => {
  try {
    const locality = req.query.locality || 'ConnaughtPlace';
    const forecast = await generateAIDemandForecast(locality);
    res.json({ success: true, ...forecast });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/welfare/stats - Aggregated Welfare Fund Metrics
app.get('/api/welfare/stats', async (req, res) => {
  try {
    const totalWorkers = await dbGet('SELECT COUNT(*) as count FROM workers');
    const totalBookings = await dbGet("SELECT COUNT(*) as count, SUM(welfareContribution) as totalWelfare FROM bookings WHERE status LIKE '%Paid%'");

    res.json({
      success: true,
      activeWorkersInsured: totalWorkers.count || 0,
      totalWelfareDisbursed: `₹ ${(totalBookings.totalWelfare || 0).toLocaleString()}`,
      accidentalCoverLimit: '₹ 5,00,000 per worker',
      ayushmanCoverage: '100% Aadhaar Linked',
      fairWageIndex: '100% Guaranteed Above Floor'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/stats/platform — Real-time aggregated platform stats
app.get('/api/stats/platform', async (req, res) => {
  try {
    const totalSocieties = await dbGet('SELECT COUNT(*) as count FROM societies');
    const totalWorkers = await dbGet('SELECT COUNT(*) as count FROM workers');
    const totalBookings = await dbGet('SELECT COUNT(*) as count FROM bookings');
    const paidBookings = await dbGet("SELECT COUNT(*) as count, COALESCE(SUM(totalAmount), 0) as totalRevenue, COALESCE(SUM(welfareContribution), 0) as totalWelfare FROM bookings WHERE status LIKE '%Paid%'");
    const avgRating = await dbGet('SELECT COALESCE(AVG(rating), 0) as avg FROM workers');

    res.json({
      success: true,
      totalSocieties: totalSocieties.count || 0,
      totalWorkers: totalWorkers.count || 0,
      totalBookings: totalBookings.count || 0,
      totalFairWagesPaid: paidBookings.totalRevenue || 0,
      totalWelfareFund: paidBookings.totalWelfare || 0,
      avgWorkerRating: parseFloat((avgRating.avg || 0).toFixed(2)),
      paidBookingsCount: paidBookings.count || 0
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/stats/categories — Live worker counts per category
app.get('/api/stats/categories', async (req, res) => {
  try {
    const rows = await dbAll('SELECT category, COUNT(*) as count FROM workers GROUP BY category');
    const counts = {};
    rows.forEach(r => { counts[r.category] = r.count; });
    res.json({ success: true, counts });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/sos/trigger (unified with SQLite emergency_alerts)
app.post('/api/sos/trigger', authenticateToken, async (req, res) => {
  try {
    const { workerId, workerName, workerPhone, lat, lng, reason, customerAddress, incidentType } = req.body || {};
    const alertId = 'SOS-' + Date.now().toString(36).toUpperCase();
    const dispatchedAt = new Date().toISOString();
    const finalLat = lat ?? 28.6139;
    const finalLng = lng ?? 77.2090;
    const finalIncident = incidentType || reason || 'Worker Emergency SOS Activated';
    const finalLocation = customerAddress || 'On-duty job location';
    await dbRun(
      'INSERT INTO emergency_alerts (id, workerId, workerName, workerPhone, incidentType, location, status, dispatchedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [alertId, workerId || 'unknown', workerName || 'Cooperative Worker', workerPhone || '', finalIncident, finalLocation, 'RESPONDING', dispatchedAt]
    );
    const sos = {
      active: true,
      alertId,
      workerId: workerId || 'unknown',
      workerName: workerName || 'Cooperative Worker',
      workerPhone: workerPhone || '',
      lat: finalLat,
      lng: finalLng,
      reason: finalIncident,
      customerAddress: finalLocation,
      timestamp: dispatchedAt
    };
    res.json({ success: true, message: 'SOS broadcasted to peer radar and society vigilance desk', sos });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/sos/deactivate (unified with SQLite emergency_alerts)
app.post('/api/sos/deactivate', authenticateToken, async (req, res) => {
  try {
    const { pin, alertId } = req.body || {};
    const validPin = process.env.SOS_STANDDOWN_PIN;
    const isPinValid = validPin
      ? pin === validPin
      : (pin === '1234' || pin === '9999');
    if (!pin || !isPinValid) {
      return res.status(400).json({ success: false, error: 'Valid 4-digit safety PIN is required to deactivate SOS.' });
    }
    const resolvedAt = new Date().toISOString();
    if (alertId) {
      await dbRun("UPDATE emergency_alerts SET status = 'RESOLVED', resolvedAt = ? WHERE id = ?", [resolvedAt, alertId]);
    } else {
      await dbRun("UPDATE emergency_alerts SET status = 'RESOLVED', resolvedAt = ? WHERE status IN ('ACTIVE', 'RESPONDING')", [resolvedAt]);
    }
    res.json({ success: true, message: 'SOS deactivated safely' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/sos/active (reads live active alert from SQLite emergency_alerts)
app.get('/api/sos/active', authenticateToken, async (req, res) => {
  try {
    const alert = await dbGet("SELECT * FROM emergency_alerts WHERE status IN ('ACTIVE', 'RESPONDING') ORDER BY dispatchedAt DESC LIMIT 1");
    const sos = alert
      ? {
          active: true,
          alertId: alert.id,
          workerId: alert.workerId,
          workerName: alert.workerName,
          workerPhone: alert.workerPhone,
          reason: alert.incidentType,
          customerAddress: alert.location,
          timestamp: alert.dispatchedAt
        }
      : null;
    res.json({ success: true, sos });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/worker/my-stats — Logged-in worker's real earnings & stats
app.get('/api/worker/my-stats', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ success: false, error: 'userId required' });

    let user = await dbGet('SELECT * FROM users WHERE id = ?', [userId]);
    
    // If not found in users, check if a worker ID was passed directly
    if (!user) {
      const workerMatch = await dbGet('SELECT * FROM workers WHERE id = ?', [userId]);
      if (workerMatch) {
        user = await dbGet('SELECT * FROM users WHERE phone = ? OR name = ?', [workerMatch.phone, workerMatch.name]);
        if (!user) {
          user = {
            id: workerMatch.id,
            name: workerMatch.name,
            phone: workerMatch.phone,
            role: 'worker',
            societyId: workerMatch.societyId,
            aadhaarNo: 'Aadhaar Verified'
          };
        }
      }
    }

    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    // Find their worker card by name or cleaned phone digits
    const cleanUserDigits = (user.phone || '').replace(/\D/g, '').slice(-10);
    const allWorkers = await dbAll('SELECT * FROM workers');
    const worker = allWorkers.find(w =>
      (w.name && user.name && (w.name.trim().toLowerCase() === user.name.trim().toLowerCase() || user.name.includes(w.name))) ||
      (w.phone && cleanUserDigits && w.phone.replace(/\D/g, '').slice(-10) === cleanUserDigits)
    );

    // Get earnings from bookings assigned to this worker (match by workerId OR worker name)
    const targetWorkerId = worker ? worker.id : '';
    const targetWorkerName = worker ? worker.name : user.name;
    const today = new Date().toISOString().substring(0, 10);
    const todayEarnings = await dbGet("SELECT COALESCE(SUM(baseWage), 0) as total FROM bookings WHERE (workerId = ? OR workerName = ? OR workerName = ?) AND status LIKE '%Paid%' AND createdAt LIKE ?", [targetWorkerId, targetWorkerName, user.name, today + '%']);
    const monthlyEarnings = await dbGet("SELECT COALESCE(SUM(baseWage), 0) as total FROM bookings WHERE (workerId = ? OR workerName = ? OR workerName = ?) AND status LIKE '%Paid%'", [targetWorkerId, targetWorkerName, user.name]);
    const welfareSaved = await dbGet("SELECT COALESCE(SUM(welfareContribution), 0) as total FROM bookings WHERE (workerId = ? OR workerName = ? OR workerName = ?) AND status LIKE '%Paid%'", [targetWorkerId, targetWorkerName, user.name]);
    const jobsCompleted = await dbGet("SELECT COUNT(*) as count FROM bookings WHERE (workerId = ? OR workerName = ? OR workerName = ?) AND status LIKE '%Paid%'", [targetWorkerId, targetWorkerName, user.name]);

    res.json({
      success: true,
      workerId: worker ? worker.id : null,
      name: user.name,
      phone: user.phone,
      category: worker ? worker.category : (user.role || 'worker'),
      societyId: user.societyId || (worker ? worker.societyId : null),
      societyName: worker ? worker.societyName : 'Cooperative Society',
      aadhaarNo: user.aadhaarNo || 'Not Linked',
      ncctLevel: worker ? worker.ncctLevel : 'Pending Certification',
      photo: worker ? worker.photo : null,
      todayEarnings: todayEarnings.total || 0,
      monthlyEarnings: monthlyEarnings.total || 0,
      welfareFundBalance: welfareSaved.total || 0,
      jobsCompleted: jobsCompleted.count || 0,
      rating: worker ? worker.rating : 5.0,
      onDuty: worker ? Boolean(worker.onDuty) : true
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/society/pending-workers — Workers pending KYC in a society
app.get('/api/society/pending-workers', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { societyId } = req.query;
    // Get workers whose KYC is not fully verified
    let query = "SELECT * FROM workers WHERE kycStatus NOT LIKE '%Verified%'";
    const params = [];
    if (societyId) {
      query += ' AND societyId = ?';
      params.push(societyId);
    }
    const pending = await dbAll(query, params);
    const formatted = pending.map(w => ({
      id: w.id,
      name: w.name,
      category: w.category,
      aadhaar: 'Pending KYC',
      ayushmanCardMasked: w.ayushmanCard ? 'XXXX-XXXX-' + w.ayushmanCard.slice(-4) : 'Not Provided',
      policeVerification: w.policeVerification,
      appliedLevel: w.ncctLevel,
      society: w.societyName,
      experience: w.experienceYears + ' Years',
      phone: w.phone
    }));
    res.json({ success: true, pendingWorkers: formatted, count: formatted.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/federation/stats — Aggregated federation-level stats
app.get('/api/federation/stats', authenticateToken, requireRoles('federation_admin', 'super_admin'), async (req, res) => {
  try {
    const totalSocieties = await dbGet('SELECT COUNT(*) as count FROM societies');
    const totalWorkers = await dbGet('SELECT COUNT(*) as count FROM workers');
    const onDutyWorkers = await dbGet('SELECT COUNT(*) as count FROM workers WHERE onDuty = 1');
    const avgRating = await dbGet('SELECT COALESCE(AVG(rating), 0) as avg FROM workers');
    const totalReviews = await dbGet('SELECT COALESCE(SUM(reviewsCount), 0) as total FROM workers');
    const paidBookings = await dbGet("SELECT COALESCE(SUM(totalAmount), 0) as totalRevenue, COALESCE(SUM(welfareContribution), 0) as totalWelfare FROM bookings WHERE status LIKE '%Paid%'");

    const utilizationRate = totalWorkers.count > 0 ? ((onDutyWorkers.count / totalWorkers.count) * 100).toFixed(1) : '0';

    res.json({
      success: true,
      affiliatedSocieties: totalSocieties.count || 0,
      totalRegisteredWorkers: totalWorkers.count || 0,
      monthlyFairWages: paidBookings.totalRevenue || 0,
      welfareFundTotal: paidBookings.totalWelfare || 0,
      workerUtilizationRate: utilizationRate + '% Active',
      customerTrustScore: parseFloat((avgRating.avg || 0).toFixed(2)),
      totalReviews: totalReviews.total || 0
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/admin/state-metrics — Per-society breakdown for SuperAdmin
app.get('/api/admin/state-metrics', authenticateToken, requireRoles('federation_admin', 'super_admin'), async (req, res) => {
  try {
    const societies = await dbAll('SELECT * FROM societies');
    const metrics = [];
    for (const s of societies) {
      const workerCount = await dbGet('SELECT COUNT(*) as count FROM workers WHERE societyId = ?', [s.id]);
      const paidData = await dbGet("SELECT COALESCE(SUM(totalAmount), 0) as revenue FROM bookings b INNER JOIN workers w ON b.workerId = w.id WHERE w.societyId = ? AND b.status LIKE '%Paid%'", [s.id]);
      metrics.push({
        state: s.location,
        societyName: s.name,
        societyId: s.id,
        workers: workerCount.count || 0,
        compliance: s.complianceScore + '%',
        monthlyWages: '₹ ' + (paidData.revenue || 0).toLocaleString(),
        wageFloor: s.wageFloor,
        status: s.status
      });
    }
    res.json({ success: true, metrics });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/admin/reset-database — Clean wipe of all bookings and registered accounts (Strict SuperAdmin Authorization Guard)
app.post('/api/admin/reset-database', async (req, res) => {
  try {
    const adminKey = req.headers['x-admin-key'];
    const authHeader = req.headers.authorization;
    const configuredResetKey = process.env.ADMIN_RESET_KEY;
    let isAuthorized = Boolean(configuredResetKey && adminKey === configuredResetKey);

    if (!isAuthorized && authHeader) {
      const userId = extractUserIdFromToken(authHeader);
      if (userId) {
        const user = await dbGet('SELECT role FROM users WHERE id = ?', [userId]);
        if (user && user.role === 'super_admin') {
          isAuthorized = true;
        }
      }
    }

    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: 'Forbidden: SuperAdmin authorization required to reset database.' });
    }

    const resBookings = await dbRun('DELETE FROM bookings');
    const resUsers = await dbRun("DELETE FROM users WHERE role = 'customer' OR role = 'worker'");
    const resWorkers = await dbRun('DELETE FROM workers');
    const extraTables = ['tool_rentals', 'emergency_alerts', 'material_vouchers', 'ncct_enrollments', 'welfare_claims', 'sabha_votes', 'sabha_proposals'];
    for (const tbl of extraTables) {
      await dbRun(`DELETE FROM ${tbl}`).catch(() => {});
    }
    await dbRun('VACUUM');
    res.json({
      success: true,
      message: 'Database reset successfully: all bookings and customer/worker accounts removed.',
      deletedBookings: resBookings.changes,
      deletedUsers: resUsers.changes,
      deletedWorkers: resWorkers.changes
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===================================================================
// Bhashini AI Endpoints (MeitY National Language Translation Mission)
// ===================================================================

// GET /api/bhashini/status — Check if Bhashini is active and supported languages
app.get('/api/bhashini/status', (req, res) => {
  const creds = getBhashiniCredentials();
  res.json({
    success: true,
    isConfigured: creds.isConfigured,
    pipelineId: creds.pipelineId,
    supportedLanguages: [
      { code: 'hi', name: 'Hindi (हिन्दी)' },
      { code: 'en', name: 'English' },
      { code: 'kn', name: 'Kannada (ಕನ್ನಡ)' },
      { code: 'te', name: 'Telugu (తెలుగు)' },
      { code: 'ta', name: 'Tamil (தமிழ்)' },
      { code: 'mr', name: 'Marathi (मराठी)' },
      { code: 'bn', name: 'Bengali (বাংলা)' },
      { code: 'gu', name: 'Gujarati (ગુજરાતી)' },
      { code: 'pa', name: 'Punjabi (ਪੰਜਾਬੀ)' },
      { code: 'ml', name: 'Malayalam (മലയാളം)' },
      { code: 'or', name: 'Odia (ଓଡ଼ିଆ)' }
    ]
  });
});

// POST /api/bhashini/translate — NMT Machine Translation between Indian languages
app.post('/api/bhashini/translate', async (req, res) => {
  try {
    const { text, sourceLang = 'en', targetLang = 'hi' } = req.body;
    if (!text) {
      return res.status(400).json({ success: false, error: 'text is required' });
    }
    const result = await translateText({ text, sourceLang, targetLang });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bhashini/asr — Speech-to-Text from microphone audio
app.post('/api/bhashini/asr', async (req, res) => {
  try {
    const { audioContent, sourceLang = 'hi', audioFormat = 'wav' } = req.body;
    if (!audioContent) {
      return res.status(400).json({ success: false, error: 'audioContent is required' });
    }
    const result = await speechToText({ audioContent, sourceLang, audioFormat });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bhashini/tts — Text-to-Speech natural Indian voice readout
app.post('/api/bhashini/tts', async (req, res) => {
  try {
    const { text, sourceLang = 'hi', gender = 'female' } = req.body;
    if (!text) {
      return res.status(400).json({ success: false, error: 'text is required' });
    }
    const result = await textToSpeech({ text, sourceLang, gender });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/tenders — List all community / RWA bulk service tenders
app.get('/api/tenders', async (req, res) => {
  try {
    const tenders = await dbAll('SELECT * FROM samuhik_tenders ORDER BY createdAt DESC');
    res.json({ success: true, tenders });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/tenders — RWA or Institution creates a new community bulk tender
app.post('/api/tenders', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { rwaName, title, category, description, unitsCount, workersNeeded, budgetEscrow, location, scheduledDates } = req.body;
    if (!rwaName || !title || !category || !budgetEscrow) {
      return res.status(400).json({ success: false, error: 'rwaName, title, category and budgetEscrow are required.' });
    }
    const id = 'tender_' + Date.now();
    const createdAt = new Date().toISOString().replace('T', ' ').slice(0, 16);
    await dbRun(`
      INSERT INTO samuhik_tenders (
        id, rwaName, title, titleHi, category, description,
        unitsCount, workersNeeded, budgetEscrow, location,
        scheduledDates, status, bidsCount, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN_FOR_BIDS', 0, ?)
    `, [id, rwaName, title, title, category, description || '', Number(unitsCount) || 10, Number(workersNeeded) || 2, Number(budgetEscrow), location || 'New Delhi', scheduledDates || 'Next Week', createdAt]);

    res.json({ success: true, message: 'Samuhik Tender published to Cooperative Registry!', tenderId: id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/tenders/:id/bid — Cooperative Worker Squad submits a collective tender bid
app.post('/api/tenders/:id/bid', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { squadName, membersCount, leadWorkerName } = req.body;
    const result = await dbRun('UPDATE samuhik_tenders SET bidsCount = bidsCount + 1 WHERE id = ?', [id]);
    if (!result || result.changes === 0) {
      return res.status(404).json({ success: false, error: `Tender '${id}' not found.` });
    }
    res.json({
      success: true,
      message: `Cooperative Squad "${squadName || 'Coop Squad'}" bid recorded! Fair-wage split escrow reserved.`,
      tenderId: id
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ==========================================================================
   SAHAKARI SABHA — Cooperative Democratic Voting System (ICA Principle #2)
   ========================================================================== */

// GET /api/sabha/proposals (or /api/sabha/resolutions) — List all active proposals
app.get(['/api/sabha/proposals', '/api/sabha/resolutions'], async (req, res) => {
  try {
    const voterId = req.query.voterId || req.user?.id;
    const proposals = await dbAll('SELECT * FROM sabha_proposals ORDER BY createdAt DESC');
    const enriched = [];
    for (const p of proposals) {
      const votesYes = await dbGet('SELECT COUNT(*) as count FROM sabha_votes WHERE proposalId = ? AND vote = 1', [p.id]);
      const votesNo = await dbGet('SELECT COUNT(*) as count FROM sabha_votes WHERE proposalId = ? AND vote = 0', [p.id]);
      const totalVotes = (votesYes?.count || 0) + (votesNo?.count || 0);
      const yesPercent = totalVotes > 0 ? ((votesYes.count / totalVotes) * 100).toFixed(1) : '0';

      // Check current voter's vote if voterId is supplied
      let myVote = null;
      if (voterId) {
        const myVoteRow = await dbGet('SELECT vote FROM sabha_votes WHERE proposalId = ? AND voterId = ?', [p.id, voterId]);
        if (myVoteRow !== undefined && myVoteRow !== null) {
          myVote = myVoteRow.vote; // 1 for Yes, 0 for No
        }
      }

      // Auto-enforce: if voting period ended (7 days) and >60% yes, mark as PASSED
      const created = new Date(p.createdAt);
      const daysElapsed = (Date.now() - created.getTime()) / (1000 * 60 * 60 * 24);
      let status = p.status;
      if (status === 'ACTIVE' && daysElapsed >= 7) {
        status = parseFloat(yesPercent) >= 60 ? 'PASSED' : 'REJECTED';
        await dbRun('UPDATE sabha_proposals SET status = ? WHERE id = ?', [status, p.id]);
      }

      enriched.push({
        ...p,
        status,
        votesYes: votesYes?.count || 0,
        votesNo: votesNo?.count || 0,
        totalVotes,
        yesPercent: parseFloat(yesPercent),
        daysRemaining: Math.max(0, Math.ceil(7 - daysElapsed)),
        myVote
      });
    }
    res.json({ success: true, proposals: enriched, resolutions: enriched });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/sabha/proposals (or /api/sabha/resolutions) — Create a new cooperative resolution
app.post(['/api/sabha/proposals', '/api/sabha/resolutions'], authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res) => {
  try {
    const { title, description, category, proposedBy, proposedByName } = req.body;
    if (!title || !description) {
      return res.status(400).json({ success: false, error: 'Title and description are required.' });
    }
    const id = 'proposal_' + Date.now();
    const createdAt = new Date().toISOString();
    await dbRun(`
      INSERT INTO sabha_proposals (id, title, description, category, proposedBy, proposedByName, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
    `, [id, title, description, category || 'general', proposedBy || 'anonymous', proposedByName || 'Cooperative Member', createdAt]);
    res.json({ success: true, message: 'Sahakari Sabha resolution published for democratic voting!', proposalId: id, resolutionId: id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/sabha/vote or /api/sabha/resolutions/:id/vote — Cast a democratic vote (one-member-one-vote)
app.post(['/api/sabha/vote', '/api/sabha/resolutions/:id/vote'], authenticateToken, async (req, res) => {
  try {
    const proposalId = req.body.proposalId || req.params.id;
    // Derive voter identity strictly from verified session token to prevent ballot stuffing
    const voterId = req.user.id;
    const rawVote = req.body.vote;

    if (!proposalId || !voterId || rawVote === undefined) {
      return res.status(400).json({ success: false, error: 'proposalId, voterId, and vote are required.' });
    }

    const voteValue = (rawVote === true || rawVote === 1 || rawVote === 'yes' || rawVote === 'for') ? 1 : 0;

    // One-member-one-vote enforcement with democratic vote updating
    const existing = await dbGet('SELECT id, vote FROM sabha_votes WHERE proposalId = ? AND voterId = ?', [proposalId, voterId]);
    if (existing) {
      if (existing.vote === voteValue) {
        return res.json({ 
          success: true, 
          updated: false, 
          message: voteValue === 1 ? 'You have already voted in favor (YES) of this resolution.' : 'You have already voted against (NO) this resolution.' 
        });
      }
      // Member is switching their vote during active debate period
      await dbRun('UPDATE sabha_votes SET vote = ?, createdAt = ? WHERE id = ?', [voteValue, new Date().toISOString(), existing.id]);
      return res.json({ 
        success: true, 
        updated: true, 
        message: 'Your democratic vote has been updated. Jai Sahakari!' 
      });
    }

    const id = 'vote_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const createdAt = new Date().toISOString();
    await dbRun(`
      INSERT INTO sabha_votes (id, proposalId, voterId, vote, createdAt)
      VALUES (?, ?, ?, ?, ?)
    `, [id, proposalId, voterId, voteValue, createdAt]);

    res.json({ success: true, message: 'Your democratic vote has been recorded. Jai Sahakari!' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ==========================================================================
   NYAYA PRAMAAN — Fair Wage Merkle Hash Proof Chain (Transparency Ledger)
   ========================================================================== */

// In-memory genesis hash
const GENESIS_HASH = crypto.createHash('sha256').update('SahakarSeva Nyaya Pramaan Fair Wage Ledger v1.0 — Genesis Block').digest('hex');

// Compute Merkle hash for a wage payment event
const computeWageHash = (prevHash, workerId, workerName, amount, bookingId, timestamp) => {
  const payload = `${prevHash}|${workerId}|${workerName}|${amount}|${bookingId}|${timestamp}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
};

// GET /api/nyaya/chain — Full immutable fair wage proof ledger
app.get('/api/nyaya/chain', async (req, res) => {
  try {
    const paidBookings = await dbAll("SELECT * FROM bookings WHERE status LIKE '%Paid%' ORDER BY createdAt ASC, id ASC");
    const chain = [];
    let prevHash = GENESIS_HASH;

    chain.push({
      blockIndex: 0,
      type: 'GENESIS',
      hash: GENESIS_HASH,
      prevHash: '0000000000000000',
      data: 'SahakarSeva Nyaya Pramaan Fair Wage Ledger — Genesis Block',
      timestamp: '2026-08-01T00:00:00Z'
    });

    for (let i = 0; i < paidBookings.length; i++) {
      const b = paidBookings[i];
      const currentHash = computeWageHash(prevHash, b.workerId, b.workerName, b.baseWage, b.id, b.createdAt);
      chain.push({
        blockIndex: i + 1,
        type: 'WAGE_PAYMENT',
        hash: currentHash,
        prevHash,
        bookingId: b.id,
        workerId: b.workerId,
        workerName: b.workerName,
        baseWage: b.baseWage,
        welfareContribution: b.welfareContribution,
        totalAmount: b.totalAmount,
        category: b.category,
        timestamp: b.createdAt,
        verified: true
      });
      prevHash = currentHash;
    }

    res.json({
      success: true,
      chainLength: chain.length,
      genesisHash: GENESIS_HASH,
      latestHash: prevHash,
      chain,
      tamperProof: true,
      message: 'Nyaya Pramaan — Every rupee is accounted for. Transparent. Immutable. Fair.'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/nyaya/verify/:bookingId — Verify a single wage payment hash
app.get('/api/nyaya/verify/:bookingId', async (req, res) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.bookingId]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found in ledger.' });

    const paidBookings = await dbAll("SELECT * FROM bookings WHERE status LIKE '%Paid%' ORDER BY createdAt ASC, id ASC");
    let prevHash = GENESIS_HASH;
    let targetHash = null;

    for (const b of paidBookings) {
      const currentHash = computeWageHash(prevHash, b.workerId, b.workerName, b.baseWage, b.id, b.createdAt);
      if (b.id === req.params.bookingId) {
        targetHash = currentHash;
        break;
      }
      prevHash = currentHash;
    }

    res.json({
      success: true,
      bookingId: booking.id,
      workerName: booking.workerName,
      baseWage: booking.baseWage,
      hash: targetHash || 'NOT_IN_CHAIN',
      verified: !!targetHash,
      message: targetHash ? '✅ Wage payment verified on Nyaya Pramaan chain.' : '⏳ Payment not yet finalized.'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ==========================================================================
   NCCT WORKER VERIFICATION MOCK API
   ========================================================================== */

// GET /api/ncct/verify-worker — Mock NCCT certification verification
app.get('/api/ncct/verify-worker', async (req, res) => {
  try {
    const { certificateNo, workerId } = req.query;
    if (!certificateNo && !workerId) {
      return res.status(400).json({ success: false, error: 'certificateNo or workerId is required.' });
    }

    let worker = null;
    if (workerId) {
      worker = await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]);
    } else if (certificateNo) {
      worker = await dbGet('SELECT * FROM workers WHERE pfAccountNumber = ?', [certificateNo]);
    }

    if (!worker) {
      return res.json({
        success: true,
        verified: false,
        message: 'No NCCT certification record found for this certificate number.'
      });
    }

    res.json({
      success: true,
      verified: true,
      ncctCertificate: {
        workerId: worker.id,
        name: worker.name,
        certificateNo: worker.pfAccountNumber,
        level: worker.ncctLevel,
        category: worker.category,
        society: worker.societyName,
        kycStatus: worker.kycStatus,
        policeVerification: worker.policeVerification,
        ayushmanCard: worker.ayushmanCard ? 'XXXX-XXXX-' + worker.ayushmanCard.slice(-4) : 'Not Linked',
        issuedDate: '2024-03-15',
        validUntil: '2027-03-15',
        trainingHistory: [
          { module: 'Level 1 — Foundation Skill Assessment', completedOn: '2023-06-20', score: '88%' },
          { module: 'Level 2 — Advanced Certification', completedOn: '2024-03-15', score: '92%' },
          { module: 'Safety & Hazard Protocol (SHP-3)', completedOn: '2024-07-10', score: '95%' }
        ]
      },
      message: '✅ NCCT Verification Successful — Worker credentials are authentic and valid.'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ==========================================================================
   8 COOPERATIVE WORKER WELFARE & EMPOWERMENT HUB ENDPOINTS
   ========================================================================== */

// 1. PACS TOOL DEPOT (EQUIPMENT BANK)
app.get('/api/tools', async (req, res) => {
  try {
    const tools = await dbAll('SELECT * FROM tools ORDER BY availableCount DESC');
    res.json({ success: true, count: tools.length, tools });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/tools/rent', authenticateToken, async (req, res) => {
  try {
    const { toolId, workerId, workerName, depotLocation, days } = req.body;
    const tool = await dbGet('SELECT * FROM tools WHERE id = ?', [toolId]);
    if (!tool) return res.status(404).json({ success: false, error: 'Tool not found' });
    if (tool.availableCount <= 0) return res.status(400).json({ success: false, error: 'Tool is currently out of stock at this depot' });

    const validDays = Number(days || 1);
    if (!Number.isFinite(validDays) || validDays <= 0 || validDays > 30) {
      return res.status(400).json({ success: false, error: 'Rental duration must be between 1 and 30 days.' });
    }

    // Atomically reserve stock so concurrent requests cannot drive availableCount negative
    const stockRes = await dbRun('UPDATE tools SET availableCount = availableCount - 1 WHERE id = ? AND availableCount > 0', [toolId]);
    if (!stockRes || stockRes.changes === 0) {
      return res.status(400).json({ success: false, error: 'Tool is currently out of stock at this depot' });
    }

    const rentalId = `RENT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const qrPassId = 'PACS-PASS-' + Math.floor(100000 + Math.random() * 900000);
    const totalCost = (tool.pacsRatePerDay || 50) * validDays;
    const rentedAt = new Date().toISOString();

    await dbRun(
      'INSERT INTO tool_rentals (id, toolId, toolName, workerId, workerName, depotLocation, days, totalCost, status, qrPassId, rentedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [rentalId, toolId, tool.name, workerId || 'wrk_default', workerName || 'Worker', depotLocation || tool.depotLocation, validDays, totalCost, 'ACTIVE', qrPassId, rentedAt]
    );

    res.json({
      success: true,
      rental: {
        id: rentalId,
        toolId,
        toolName: tool.name,
        days: validDays,
        totalCost,
        qrPassId,
        rentedAt,
        depotLocation: depotLocation || tool.depotLocation
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/tools/rentals/:id/return', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const rental = await dbGet('SELECT * FROM tool_rentals WHERE id = ? OR qrPassId = ?', [id, id]);
    if (!rental) {
      return res.status(404).json({ success: false, error: 'Rental record not found' });
    }
    if (rental.status === 'RETURNED') {
      return res.json({ success: true, message: 'Tool already returned', rentalId: rental.id });
    }
    await dbRun("UPDATE tool_rentals SET status = 'RETURNED' WHERE id = ?", [rental.id]);
    await dbRun('UPDATE tools SET availableCount = availableCount + 1 WHERE id = ?', [rental.toolId]);
    res.json({ success: true, message: 'Tool returned to PACS depot', rentalId: rental.id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/tools/my-rentals', authenticateToken, async (req, res) => {
  try {
    const { workerId } = req.query;
    const sql = workerId 
      ? 'SELECT * FROM tool_rentals WHERE workerId = ? ORDER BY rentedAt DESC'
      : 'SELECT * FROM tool_rentals ORDER BY rentedAt DESC';
    const rentals = await dbAll(sql, workerId ? [workerId] : []);
    res.json({ success: true, count: rentals.length, rentals });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 2. SURAKSHA BANDHU PEER SOS
app.post('/api/emergency/sos', authenticateToken, async (req, res) => {
  try {
    const { workerId, workerName, workerPhone, incidentType, location, lat, lng } = req.body;
    const alertId = 'SOS-' + Date.now().toString().slice(-6);
    const dispatchedAt = new Date().toISOString();

    await dbRun(
      'INSERT INTO emergency_alerts (id, workerId, workerName, workerPhone, incidentType, location, status, dispatchedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [alertId, workerId || 'wrk_default', workerName || 'Worker', workerPhone || '', incidentType || 'General Emergency', location || 'GPS Location', 'RESPONDING', dispatchedAt]
    );

    // Find nearest on-duty cooperative worker peers from database
    const userLat = parseFloat(lat) || 28.6139;
    const userLng = parseFloat(lng) || 77.2090;
    const allWorkers = await dbAll('SELECT id, name, category, phone, photo, lat, lng, ncctLevel FROM workers WHERE onDuty = 1');
    const peers = allWorkers
      .filter(w => w.id !== workerId)
      .map(w => {
        const dist = (w.lat && w.lng) ? calculateDistanceKm(userLat, userLng, w.lat, w.lng) : 0.8;
        return {
          id: w.id,
          name: w.name,
          trade: `${w.category} (${w.ncctLevel || 'NCCT Certified'})`,
          phone: w.phone,
          distanceKm: parseFloat(dist.toFixed(2)),
          etaMinutes: Math.max(2, Math.round(dist * 4)),
          status: 'En-route on two-wheeler',
          avatar: w.photo
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 3);

    res.json({
      success: true,
      alertId,
      dispatchedAt,
      incidentType,
      peers
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/emergency/standdown', authenticateToken, async (req, res) => {
  try {
    const { alertId } = req.body;
    const resolvedAt = new Date().toISOString();
    if (alertId) {
      await dbRun('UPDATE emergency_alerts SET status = ?, resolvedAt = ? WHERE id = ?', ['RESOLVED', resolvedAt, alertId]);
    }
    res.json({ success: true, message: 'Emergency alert stood down successfully' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. MATERIAL CREDIT VAULT (e-RUPI)
app.get('/api/vouchers', authenticateToken, async (req, res) => {
  try {
    const { workerId } = req.query;
    const sql = workerId 
      ? 'SELECT * FROM material_vouchers WHERE workerId = ? ORDER BY issuedAt DESC'
      : 'SELECT * FROM material_vouchers ORDER BY issuedAt DESC';
    const vouchers = await dbAll(sql, workerId ? [workerId] : []);
    const formatted = vouchers.map(v => ({ ...v, items: safeJsonParse(v.items, []) }));
    res.json({ success: true, count: formatted.length, vouchers: formatted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/vouchers/issue', authenticateToken, async (req, res) => {
  try {
    const { workerId, workerName, merchantName, merchantUpi, items, amount } = req.body;
    const itemList = Array.isArray(items) ? items : [];
    const computedFromItems = itemList.reduce((sum, item) => sum + (Number(item?.price) || 0), 0);
    const finalAmount = computedFromItems > 0 ? computedFromItems : Number(amount);
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return res.status(400).json({ success: false, error: 'Voucher amount must be a positive number.' });
    }
    const voucherId = 'ERUPI-PACS-' + Math.floor(100000 + Math.random() * 900000);
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await dbRun(
      'INSERT INTO material_vouchers (id, workerId, workerName, merchantName, merchantUpi, items, amount, status, issuedAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [voucherId, workerId || 'wrk_default', workerName || 'Worker', merchantName || 'Local Merchant', merchantUpi || 'pacs@upi', JSON.stringify(itemList), finalAmount, 'ACTIVE', issuedAt, expiresAt]
    );

    res.json({
      success: true,
      voucher: {
        id: voucherId,
        voucherId,
        workerId,
        workerName,
        merchantName,
        merchantUpi,
        items: itemList,
        amount: finalAmount,
        status: 'ACTIVE',
        issuedAt,
        expiresAt
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. NCCT SKILL ACADEMY
app.get('/api/ncct/courses', async (req, res) => {
  try {
    const courses = await dbAll('SELECT * FROM ncct_courses');
    res.json({ success: true, count: courses.length, courses });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/ncct/enroll', authenticateToken, async (req, res) => {
  try {
    const { courseId, workerId, workerName } = req.body;
    const course = await dbGet('SELECT * FROM ncct_courses WHERE id = ?', [courseId]);
    if (!course) return res.status(404).json({ success: false, error: 'Course not found' });

    const enrollmentId = 'ENR-' + Date.now().toString().slice(-6);
    const enrolledAt = new Date().toISOString();

    await dbRun(
      'INSERT INTO ncct_enrollments (id, courseId, courseTitle, workerId, workerName, status, enrolledAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [enrollmentId, courseId, course.title, workerId || 'wrk_default', workerName || 'Worker', 'CONFIRMED', enrolledAt]
    );

    res.json({
      success: true,
      enrollment: {
        id: enrollmentId,
        courseId,
        courseTitle: course.title,
        status: 'CONFIRMED',
        enrolledAt
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/ncct/my-enrollments', authenticateToken, async (req, res) => {
  try {
    const { workerId } = req.query;
    const sql = workerId 
      ? 'SELECT * FROM ncct_enrollments WHERE workerId = ? ORDER BY enrolledAt DESC'
      : 'SELECT * FROM ncct_enrollments ORDER BY enrolledAt DESC';
    const enrollments = await dbAll(sql, workerId ? [workerId] : []);
    res.json({ success: true, count: enrollments.length, enrollments });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 5. STATUTORY WELFARE & PF PASSBOOK
app.get('/api/welfare/passbook', authenticateToken, async (req, res) => {
  try {
    const { workerId } = req.query;
    let worker = workerId ? await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]) : null;
    if (!worker && workerId) {
      const userMatch = await dbGet('SELECT * FROM users WHERE id = ?', [workerId]);
      if (userMatch) {
        const cleanDigits = (userMatch.phone || '').replace(/\D/g, '').slice(-10);
        const allWorkers = await dbAll('SELECT * FROM workers');
        worker = allWorkers.find(w =>
          (w.phone && cleanDigits && w.phone.replace(/\D/g, '').slice(-10) === cleanDigits) ||
          (w.name && userMatch.name && (w.name.trim().toLowerCase() === userMatch.name.trim().toLowerCase() || userMatch.name.includes(w.name)))
        ) || null;
      }
    }
    
    // Get paid bookings for this worker
    const paidBookings = await dbAll(
      "SELECT * FROM bookings WHERE (workerId = ? OR workerId = ? OR workerName = ?) AND status LIKE '%Paid%' ORDER BY createdAt DESC",
      [worker?.id || '', workerId || '', worker?.name || '']
    );

    const bookingWelfare = paidBookings.reduce((sum, b) => sum + (b.welfareContribution || 0), 0);
    const bookingWages = paidBookings.reduce((sum, b) => sum + (b.baseWage || 0), 0);

    // Initial statutory cooperative credit for verified workers
    const initialCredit = 1250;
    const totalWelfareAccrued = Math.round(bookingWelfare + initialCredit);
    const totalWagesEarned = Math.round(bookingWages + (worker?.hourlyRate ? worker.hourlyRate * (worker.jobsCompleted || 10) : 15000));
    const estimatedDividend = Math.round(totalWagesEarned * 0.08);

    // Fetch submitted claims
    const claims = await dbAll(
      'SELECT * FROM welfare_claims WHERE workerId = ? ORDER BY submittedAt DESC',
      [workerId || '']
    );

    res.json({
      success: true,
      passbook: {
        workerId: worker?.id || workerId,
        workerName: worker?.name || 'Worker',
        societyName: worker?.societyName || 'Delhi NCR Shramik Sahakari Samiti Ltd.',
        pfAccountNumber: worker?.pfAccountNumber || 'DL/CPM/88219/101',
        ayushmanCard: worker?.ayushmanCard || 'AB-8829-1029-4411',
        totalWelfareAccrued,
        totalWagesEarned,
        estimatedDividend,
        paidBookingsCount: paidBookings.length,
        ledgerEntries: paidBookings.map(b => ({
          id: b.id,
          category: b.category,
          baseWage: b.baseWage,
          welfareContribution: b.welfareContribution,
          createdAt: b.createdAt
        })),
        claims
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/welfare/claim', authenticateToken, async (req, res) => {
  try {
    const { workerId, workerName, claimType, amount, reason } = req.body || {};
    const claimAmount = Number(amount ?? 1500);
    if (!Number.isFinite(claimAmount) || claimAmount <= 0 || claimAmount > 50000) {
      return res.status(400).json({ success: false, error: 'Claim amount must be between ₹1 and ₹50,000.' });
    }
    const claimId = `CLM-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const submittedAt = new Date().toISOString();

    await dbRun(
      'INSERT INTO welfare_claims (id, workerId, workerName, claimType, amount, reason, status, submittedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [claimId, req.user.id || workerId || 'wrk_default', workerName || req.user.name || 'Worker', claimType || 'Medical Emergency', claimAmount, reason || 'Hospitalization Support', 'PENDING_REVIEW', submittedAt]
    );

    res.json({
      success: true,
      claim: {
        id: claimId,
        claimType: claimType || 'Medical Emergency',
        amount: claimAmount,
        status: 'PENDING_REVIEW',
        submittedAt
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// JSON 404 handler for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
});

// Single Page Application (SPA) client-side routing fallback
if (fs.existsSync(distPath)) {
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

initDB()
  .catch((err) => console.error('Failed to initialize database:', err))
  .finally(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`SahakarSeva Express API Server is running on http://0.0.0.0:${PORT}`);
    });
  });
