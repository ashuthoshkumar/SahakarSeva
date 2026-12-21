import crypto from 'crypto';

export const name = '003_backfill_links_and_ledger';

const GENESIS_HASH = crypto
  .createHash('sha256')
  .update('SahakarSeva Nyaya Pramaan Fair Wage Ledger v1.0 — Genesis Block')
  .digest('hex');

export function computeLedgerHash(prevHash, bookingId, workerId, amountPaise, timestamp) {
  return crypto
    .createHash('sha256')
    .update(`${prevHash}|${bookingId}|${workerId}|${amountPaise}|${timestamp}`)
    .digest('hex');
}

export async function up({ dbAll, dbGet, dbRun }) {
  // Backfill users.phoneDigits
  const users = await dbAll('SELECT id, phone, role, name, phoneDigits FROM users');
  for (const u of users) {
    const digits = (u.phone || '').replace(/\D/g, '').slice(-10);
    if (!u.phoneDigits && digits.length === 10) {
      await dbRun('UPDATE users SET phoneDigits = ? WHERE id = ?', [digits, u.id]).catch(() => {});
    }
  }

  // Backfill users.workerId by exact phone digits match
  const workers = await dbAll('SELECT id, phone FROM workers');
  const workerByDigits = new Map();
  for (const w of workers) {
    const digits = (w.phone || '').replace(/\D/g, '').slice(-10);
    if (digits.length === 10) workerByDigits.set(digits, w.id);
  }
  for (const u of users) {
    if (u.role === 'worker') {
      const digits = (u.phoneDigits || u.phone || '').replace(/\D/g, '').slice(-10);
      const matchedWorkerId = workerByDigits.get(digits);
      if (matchedWorkerId) {
        await dbRun('UPDATE users SET workerId = ? WHERE id = ? AND workerId IS NULL', [matchedWorkerId, u.id]);
      }
    }
  }

  // Backfill bookings.customerId by phone match
  const bookings = await dbAll('SELECT id, customerPhone, customerId, baseWage, welfareContribution, healthInsurance, platformFee, totalAmount, status, workerId, createdAt, paidAt FROM bookings ORDER BY createdAt ASC, id ASC');
  const userByDigits = new Map();
  for (const u of users) {
    const digits = (u.phoneDigits || u.phone || '').replace(/\D/g, '').slice(-10);
    if (digits.length === 10) userByDigits.set(digits, u.id);
  }
  for (const b of bookings) {
    if (!b.customerId) {
      const cDigits = (b.customerPhone || '').replace(/\D/g, '').slice(-10);
      const custId = userByDigits.get(cDigits);
      if (custId) {
        await dbRun('UPDATE bookings SET customerId = ? WHERE id = ?', [custId, b.id]);
      }
    }
    // Backfill integer paise fields if missing
    const basePaise = Math.round((Number(b.baseWage) || 0) * 100);
    const welfarePaise = Math.round((Number(b.welfareContribution) || 0) * 100);
    const insurancePaise = Math.round((Number(b.healthInsurance) || 0) * 100);
    const platformPaise = Math.round((Number(b.platformFee) || 0) * 100);
    const totalPaise = Math.round((Number(b.totalAmount) || 0) * 100) || (basePaise + welfarePaise + insurancePaise + platformPaise);
    await dbRun(
      'UPDATE bookings SET baseWagePaise = COALESCE(baseWagePaise, ?), welfarePaise = COALESCE(welfarePaise, ?), insurancePaise = COALESCE(insurancePaise, ?), platformFeePaise = COALESCE(platformFeePaise, ?), totalPaise = COALESCE(totalPaise, ?), workerNetPaise = COALESCE(workerNetPaise, ?) WHERE id = ?',
      [basePaise, welfarePaise, insurancePaise, platformPaise, totalPaise, basePaise, b.id]
    );
  }

  // Backfill wage_ledger and welfare_ledger for already Paid bookings (once)
  const lastRow = await dbGet('SELECT blockIndex, hash FROM wage_ledger ORDER BY blockIndex DESC LIMIT 1');
  let nextIndex = lastRow ? lastRow.blockIndex + 1 : 1;
  let prevHash = lastRow ? lastRow.hash : GENESIS_HASH;

  const paidBookings = bookings.filter((b) => (b.status || '').includes('Paid'));
  for (const b of paidBookings) {
    const existsLedger = await dbGet('SELECT blockIndex FROM wage_ledger WHERE bookingId = ?', [b.id]);
    const amountPaise = Math.round((Number(b.baseWage) || 0) * 100);
    const welfarePaise = Math.round((Number(b.welfareContribution) || 0) * 100);
    const insurancePaise = Math.round((Number(b.healthInsurance) || 0) * 100);
    const ts = b.paidAt || new Date(b.createdAt || Date.now()).toISOString();
    if (!existsLedger) {
      const hash = computeLedgerHash(prevHash, b.id, b.workerId || '', amountPaise, ts);
      await dbRun(
        'INSERT INTO wage_ledger (blockIndex, bookingId, workerId, amountPaise, timestamp, prevHash, hash) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [nextIndex, b.id, b.workerId || '', amountPaise, ts, prevHash, hash]
      );
      prevHash = hash;
      nextIndex += 1;
    }

    const existsWelfare = await dbGet('SELECT id FROM welfare_ledger WHERE bookingId = ?', [b.id]);
    if (!existsWelfare && b.workerId) {
      await dbRun(
        'INSERT INTO welfare_ledger (id, workerId, bookingId, welfarePaise, insurancePaise, baseWagePaise, type, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [crypto.randomUUID(), b.workerId, b.id, welfarePaise, insurancePaise, amountPaise, 'BOOKING_CREDIT', ts]
      ).catch(() => {});
    }
  }
}
