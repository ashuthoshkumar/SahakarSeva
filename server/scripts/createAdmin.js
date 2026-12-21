import crypto from 'crypto';
import readline from 'readline';
import bcrypt from 'bcryptjs';
import { initDB, dbGet, dbRun, normalizePhoneDigits, formatIndianPhone } from '../db.js';

function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => {
    rl.close();
    resolve(ans.trim());
  }));
}

function isStrongPassword(pw) {
  return (
    typeof pw === 'string' &&
    pw.length >= 12 &&
    /[A-Z]/.test(pw) &&
    /[a-z]/.test(pw) &&
    /[0-9]/.test(pw) &&
    /[^A-Za-z0-9]/.test(pw)
  );
}

async function main() {
  await initDB();

  const name = process.env.ADMIN_NAME || (await prompt('Admin full name: '));
  const email = (process.env.ADMIN_EMAIL || (await prompt('Admin email: '))).toLowerCase();
  const phoneInput = process.env.ADMIN_PHONE || (await prompt('Admin 10-digit mobile: '));
  const role = process.env.ADMIN_ROLE || (await prompt('Role (society_admin|federation_admin|super_admin): '));
  const societyId = process.env.ADMIN_SOCIETY_ID || (role === 'society_admin' ? await prompt('Society ID (e.g. soc_delhi_1): ') : null);
  const password = process.env.ADMIN_PASSWORD || (await prompt('Strong password (12+ chars, upper/lower/num/symbol): '));

  const allowedRoles = ['society_admin', 'federation_admin', 'super_admin'];
  if (!allowedRoles.includes(role)) {
    throw new Error(`Invalid role "${role}". Must be one of: ${allowedRoles.join(', ')}`);
  }
  const phoneDigits = normalizePhoneDigits(phoneInput);
  if (!phoneDigits) {
    throw new Error('Phone must be a valid 10-digit Indian mobile number.');
  }
  if (!isStrongPassword(password)) {
    throw new Error('Password must be at least 12 characters with upper, lower, number, and symbol.');
  }
  if (role === 'society_admin') {
    const society = await dbGet('SELECT id FROM societies WHERE id = ?', [societyId]);
    if (!society) throw new Error(`Society "${societyId}" not found.`);
  }

  const existing = await dbGet('SELECT id FROM users WHERE LOWER(email) = ? OR phoneDigits = ?', [email, phoneDigits]);
  if (existing) {
    throw new Error(`An account with email "${email}" or phone "${phoneDigits}" already exists.`);
  }

  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(password, 12);
  await dbRun(
    `INSERT INTO users (id, name, phone, phoneDigits, email, password, role, societyId, kycVerified, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [id, name, formatIndianPhone(phoneDigits), phoneDigits, email, passwordHash, role, societyId || null, new Date().toISOString()]
  );

  console.log(`Created ${role} account: ${email} (id=${id})`);
}

main().catch((err) => {
  console.error('create-admin failed:', err.message);
  process.exit(1);
});
