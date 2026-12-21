import express from 'express';
import { verifyFullChain, verifyBookingInChain } from '../services/wageLedger.js';
import { dbGet } from '../db.js';

const router = express.Router();

// GET /api/nyaya/chain — Reads stored wage_ledger rows & verifies cryptographic integrity
router.get('/chain', async (_req, res, next) => {
  try {
    const result = await verifyFullChain();
    const chain = [
      {
        blockIndex: 0,
        type: 'GENESIS',
        hash: result.genesisHash,
        prevHash: '0000000000000000',
        data: 'SahakarSeva Nyaya Pramaan Fair Wage Ledger — Genesis Block',
        timestamp: '2026-08-01T00:00:00.000Z'
      },
      ...result.rows.map((r) => ({
        blockIndex: r.blockIndex,
        type: 'WAGE_PAYMENT',
        hash: r.hash,
        prevHash: r.prevHash,
        bookingId: r.bookingId,
        workerId: r.workerId,
        amountPaise: r.amountPaise,
        baseWage: r.amountPaise / 100,
        timestamp: r.timestamp,
        verified: result.firstBrokenIndex === null || r.blockIndex < result.firstBrokenIndex
      }))
    ];

    res.json({
      success: true,
      valid: result.valid,
      tamperProof: result.valid,
      firstBrokenIndex: result.firstBrokenIndex,
      chainLength: result.chainLength,
      genesisHash: result.genesisHash,
      latestHash: result.latestHash,
      chain
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/nyaya/verify/:bookingId — Stored hash + inclusion proof with neighboring hashes
router.get('/verify/:bookingId', async (req, res, next) => {
  try {
    const check = await verifyBookingInChain(req.params.bookingId);
    if (!check.found) {
      return res.json({
        success: true,
        bookingId: req.params.bookingId,
        verified: false,
        chainValid: check.valid,
        hash: 'NOT_IN_CHAIN',
        message: 'Payment not yet finalized on ledger.'
      });
    }
    const worker = await dbGet('SELECT name FROM workers WHERE id = ?', [check.block.workerId]);
    res.json({
      success: true,
      bookingId: check.block.bookingId,
      workerId: check.block.workerId,
      workerName: worker?.name || 'Verified Worker',
      amountPaise: check.block.amountPaise,
      baseWage: check.block.amountPaise / 100,
      hash: check.block.hash,
      verified: check.blockValid,
      chainValid: check.chainValid,
      proof: check.proof,
      message: check.blockValid
        ? 'Wage payment verified on immutable Nyaya Pramaan ledger.'
        : 'LEDGER INTEGRITY WARNING: Hash verification failed.'
    });
  } catch (err) {
    next(err);
  }
});

export default router;
