import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, JWT_EXPIRES_IN, REFRESH_TOKEN_TTL_DAYS } from '../config.js';
import { dbGet, dbRun } from '../db.js';

export const hashToken = (rawToken) =>
  crypto.createHash('sha256').update(String(rawToken)).digest('hex');

export const signAccessToken = (user) =>
  jwt.sign(
    { sub: user.id, role: user.role, societyId: user.societyId || null, workerId: user.workerId || null },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: JWT_EXPIRES_IN }
  );

export async function createSession(user) {
  const sessionId = crypto.randomUUID();
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const refreshTokenHash = hashToken(refreshToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await dbRun(
    `INSERT INTO sessions (id, userId, refreshTokenHash, expiresAt, createdAt)
     VALUES (?, ?, ?, ?, ?)`,
    [sessionId, user.id, refreshTokenHash, expiresAt.toISOString(), now.toISOString()]
  );

  return {
    token: signAccessToken(user),
    refreshToken,
    expiresIn: JWT_EXPIRES_IN
  };
}

export async function revokeSessionByRefreshToken(refreshToken) {
  if (!refreshToken) return;
  const h = hashToken(refreshToken);
  await dbRun('UPDATE sessions SET revokedAt = ? WHERE refreshTokenHash = ? AND revokedAt IS NULL', [
    new Date().toISOString(),
    h
  ]);
}

export async function verifyAccessToken(token) {
  if (!token || typeof token !== 'string') return null;
  const clean = token.replace(/^Bearer\s+/i, '').trim();
  if (!clean) return null;
  try {
    const decoded = jwt.verify(clean, JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded?.sub) return null;
    return await dbGet(
      'SELECT id, name, phone, phoneDigits, email, role, aadhaarMasked, societyId, workerId, kycVerified FROM users WHERE id = ?',
      [decoded.sub]
    );
  } catch {
    return null;
  }
}

export const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader || (req.query?.token ? `Bearer ${req.query.token}` : null);
    if (!token) {
      return res.status(401).json({ success: false, error: 'Authentication required.' });
    }
    const user = await verifyAccessToken(token);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid or expired session token.' });
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

export const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    req.user = await verifyAccessToken(authHeader);
  }
  next();
};

export const requireRoles = (...roles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: insufficient permissions for this resource.'
    });
  }
  next();
};

export const isAdminRole = (role) =>
  ['society_admin', 'federation_admin', 'super_admin'].includes(role);

export const isGlobalAdmin = (role) =>
  ['federation_admin', 'super_admin'].includes(role);

// Explicit allowlist serializer for public worker responses (never exposes phone, Aadhaar, or internal IDs)
export function serializePublicWorker(w) {
  let skills = [];
  try {
    skills = typeof w.skills === 'string' ? JSON.parse(w.skills) : (Array.isArray(w.skills) ? w.skills : []);
  } catch {
    skills = [];
  }
  return {
    id: w.id,
    name: w.name,
    photo: w.photo || null,
    category: w.category,
    societyId: w.societyId,
    societyName: w.societyName,
    rating: Number(w.rating) || 0,
    reviewsCount: Number(w.reviewsCount) || 0,
    jobsCompleted: Number(w.jobsCompleted) || 0,
    experienceYears: Number(w.experienceYears) || 0,
    hourlyRate: Number(w.hourlyRate) || 0,
    lat: w.lat,
    lng: w.lng,
    ncctLevel: w.ncctLevel,
    kycStatus: w.kycStatus,
    policeVerification: w.policeVerification,
    onDuty: Boolean(w.onDuty),
    skills,
    distanceKm: w.distanceKm
  };
}
