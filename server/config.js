import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Load .env once centrally (uses Node built-in loadEnvFile if available, else parses manually)
export function loadEnvOnce() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  if (typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
      return;
    } catch {
      // Fall through to manual parser
    }
  }
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split('\n')) {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (match && !match[1].startsWith('#')) {
      const key = match[1].trim();
      let value = (match[2] || '').trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

loadEnvOnce();

export const NODE_ENV = process.env.NODE_ENV || 'development';
export const IS_PROD = NODE_ENV === 'production';
export const IS_TEST = NODE_ENV === 'test';
export const PORT = Number(process.env.PORT || 5050);

// Persistent DB path (configurable via DB_PATH)
export const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, 'data', 'sahakar_seva.db');

// Demo data seeding: default false in production, true otherwise
export const SEED_DEMO_DATA = process.env.SEED_DEMO_DATA !== undefined
  ? process.env.SEED_DEMO_DATA === 'true'
  : !IS_PROD;

// Strict JWT_SECRET enforcement in production
const rawJwtSecret = (process.env.JWT_SECRET || '').trim();
if (IS_PROD && rawJwtSecret.length < 32) {
  console.error('FATAL: JWT_SECRET environment variable must be set and at least 32 characters long in production.');
  process.exit(1);
}
export const JWT_SECRET = rawJwtSecret.length >= 32
  ? rawJwtSecret
  : (rawJwtSecret || crypto.randomBytes(32).toString('hex'));

if (!IS_PROD && rawJwtSecret.length < 32) {
  console.warn('[Config] Using development JWT secret (not suitable for production).');
}

export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '12h';
export const REFRESH_TOKEN_TTL_DAYS = Number(process.env.REFRESH_TOKEN_TTL_DAYS || 7);

// CORS allowlist
const DEFAULT_CORS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'capacitor://localhost',
  'https://localhost',
  'https://sahakar-seva.vercel.app'
];
export const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : DEFAULT_CORS;

export const ADMIN_RESET_KEY = process.env.ADMIN_RESET_KEY || '';
export const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
export const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
export const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
export const SMS_PROVIDER = process.env.SMS_PROVIDER || (IS_PROD ? 'none' : 'console');
export const SENTRY_DSN = process.env.SENTRY_DSN || '';
