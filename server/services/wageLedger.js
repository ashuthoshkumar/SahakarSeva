import crypto from 'crypto';
import { dbAll, dbGet, dbRun } from '../db.js';

export const GENESIS_HASH = crypto
  .createHash('sha256')
  .update('SahakarSeva Nyaya Pramaan Fair Wage Ledger v1.0 — Genesis Block')
  .digest('hex');

export function computeBlockHash(prevHash, bookingId, workerId, amountPaise, timestamp) {
  return crypto
    .createHash('sha256')
    .update(`${prevHash}|${bookingId}|${workerId}|${amountPaise}|${timestamp}`)
    .digest('hex');
}

// Append a new immutable block inside an active transaction
export async function appendWageLedgerBlock({ bookingId, workerId, amountPaise, timestamp = new Date().toISOString() }) {
  const existing = await dbGet('SELECT * FROM wage_ledger WHERE bookingId = ?', [bookingId]);
  if (existing) return existing;

  const last = await dbGet('SELECT blockIndex, hash FROM wage_ledger ORDER BY blockIndex DESC LIMIT 1');
  const blockIndex = last ? last.blockIndex + 1 : 1;
  const prevHash = last ? last.hash : GENESIS_HASH;
  const hash = computeBlockHash(prevHash, bookingId, workerId, amountPaise, timestamp);

  await dbRun(
    `INSERT INTO wage_ledger (blockIndex, bookingId, workerId, amountPaise, timestamp, prevHash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [blockIndex, bookingId, workerId, amountPaise, timestamp, prevHash, hash]
  );

  return { blockIndex, bookingId, workerId, amountPaise, timestamp, prevHash, hash };
}

// Verify every stored block sequentially without ever mutating stored hashes
export async function verifyFullChain() {
  const rows = await dbAll('SELECT * FROM wage_ledger ORDER BY blockIndex ASC');
  let expectedPrevHash = GENESIS_HASH;
  let firstBrokenIndex = null;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const expectedIndex = i + 1;
    const recomputed = computeBlockHash(row.prevHash, row.bookingId, row.workerId, row.amountPaise, row.timestamp);
    if (
      row.blockIndex !== expectedIndex ||
      row.prevHash !== expectedPrevHash ||
      row.hash !== recomputed
    ) {
      firstBrokenIndex = row.blockIndex;
      break;
    }
    expectedPrevHash = row.hash;
  }

  return {
    valid: firstBrokenIndex === null,
    firstBrokenIndex,
    genesisHash: GENESIS_HASH,
    latestHash: rows.length > 0 ? rows[rows.length - 1].hash : GENESIS_HASH,
    chainLength: rows.length + 1,
    rows
  };
}

export async function verifyBookingInChain(bookingId) {
  const { valid, firstBrokenIndex, rows } = await verifyFullChain();
  const idx = rows.findIndex((r) => r.bookingId === bookingId);
  if (idx === -1) {
    return { found: false, valid };
  }
  const block = rows[idx];
  const prev = idx > 0 ? rows[idx - 1] : { blockIndex: 0, hash: GENESIS_HASH };
  const next = idx < rows.length - 1 ? rows[idx + 1] : null;
  const recomputed = computeBlockHash(block.prevHash, block.bookingId, block.workerId, block.amountPaise, block.timestamp);
  const blockValid = block.hash === recomputed && (firstBrokenIndex === null || block.blockIndex < firstBrokenIndex);
  return {
    found: true,
    chainValid: valid,
    blockValid,
    block,
    proof: {
      previousHash: prev.hash,
      blockHash: block.hash,
      nextHash: next ? next.hash : null
    }
  };
}
