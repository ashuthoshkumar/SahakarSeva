import crypto from 'crypto';
import express from 'express';
import { dbGet, dbRun, withTransaction } from '../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { BOOKING_STATUS } from '../services/bookingState.js';
import {
  createPaymentOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
  signDemoPayment
} from '../services/paymentProvider.js';
import { appendWageLedgerBlock } from '../services/wageLedger.js';

const router = express.Router();

// Helper: atomically mark booking Paid + insert welfare_ledger + insert wage_ledger block
export async function finalizePaidBooking({ bookingId, orderId, paymentId, signature, webhookEventId = null }) {
  return await withTransaction(async () => {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [bookingId]);
    if (!booking) {
      const err = new Error('Booking not found.');
      err.statusCode = 404;
      throw err;
    }
    if (booking.status === BOOKING_STATUS.PAID) {
      return { alreadyPaid: true, booking };
    }
    if (booking.status !== BOOKING_STATUS.APPROVED) {
      const err = new Error(`Booking must be '${BOOKING_STATUS.APPROVED}' before payment.`);
      err.statusCode = 409;
      throw err;
    }

    const now = new Date().toISOString();
    await dbRun(
      'UPDATE bookings SET status = ?, paidAt = ? WHERE id = ? AND status = ?',
      [BOOKING_STATUS.PAID, now, booking.id, BOOKING_STATUS.APPROVED]
    );

    if (orderId) {
      await dbRun(
        `UPDATE payments SET paymentId = ?, status = 'CAPTURED', signature = ?, webhookEventId = COALESCE(?, webhookEventId), verifiedAt = ?
         WHERE orderId = ?`,
        [paymentId, signature, webhookEventId, now, orderId]
      );
    }

    const baseWagePaise = Number.isInteger(booking.baseWagePaise) ? booking.baseWagePaise : Math.round((Number(booking.baseWage) || 0) * 100);
    const welfarePaise = Number.isInteger(booking.welfarePaise) ? booking.welfarePaise : Math.round((Number(booking.welfareContribution) || 0) * 100);
    const insurancePaise = Number.isInteger(booking.insurancePaise) ? booking.insurancePaise : Math.round((Number(booking.healthInsurance) || 0) * 100);

    await dbRun(
      `INSERT OR IGNORE INTO welfare_ledger (id, workerId, bookingId, welfarePaise, insurancePaise, baseWagePaise, type, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, 'BOOKING_CREDIT', ?)`,
      [crypto.randomUUID(), booking.workerId, booking.id, welfarePaise, insurancePaise, baseWagePaise, now]
    );

    const ledgerBlock = await appendWageLedgerBlock({
      bookingId: booking.id,
      workerId: booking.workerId,
      amountPaise: baseWagePaise,
      timestamp: now
    });

    await dbRun('UPDATE workers SET jobsCompleted = jobsCompleted + 1 WHERE id = ?', [booking.workerId]);
    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [booking.id]);
    return { alreadyPaid: false, booking: updated, ledgerBlock };
  });
}

// POST /api/bookings/:id/payment-order
router.post('/bookings/:id/payment-order', authenticateToken, async (req, res, next) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: only the booking customer can pay.' });
    }
    if (booking.status !== BOOKING_STATUS.APPROVED) {
      return res.status(409).json({ success: false, error: 'Work must be approved before creating a payment order.' });
    }

    const amountPaise = Number.isInteger(booking.totalPaise)
      ? booking.totalPaise
      : Math.round((Number(booking.totalAmount) || 0) * 100);

    const order = await createPaymentOrder({ bookingId: booking.id, amountPaise });
    const now = new Date().toISOString();
    await dbRun(
      `INSERT INTO payments (id, bookingId, orderId, provider, amountPaise, currency, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, 'CREATED', ?)`,
      [crypto.randomUUID(), booking.id, order.orderId, order.provider, amountPaise, order.currency, now]
    );

    // For demo provider only, provide a deterministic server-signed demo payment token so UI can complete the server-verified flow
    const demoPaymentId = order.provider === 'demo' ? `pay_demo_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}` : undefined;
    const demoSignature = order.provider === 'demo' ? signDemoPayment(order.orderId, demoPaymentId) : undefined;

    res.json({
      success: true,
      order: {
        ...order,
        demoPaymentId,
        demoSignature
      }
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    next(err);
  }
});

// POST /api/payments/verify
router.post('/payments/verify', authenticateToken, async (req, res, next) => {
  try {
    const { orderId, paymentId, signature } = req.body || {};
    if (!orderId || !paymentId || !signature) {
      return res.status(400).json({ success: false, error: 'orderId, paymentId, and signature are required.' });
    }

    const payment = await dbGet('SELECT * FROM payments WHERE orderId = ?', [orderId]);
    if (!payment) return res.status(404).json({ success: false, error: 'Payment order not found.' });

    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [payment.bookingId]);
    if (!booking || booking.customerId !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: payment order belongs to another user.' });
    }

    const isValid = verifyPaymentSignature({
      provider: payment.provider,
      orderId,
      paymentId,
      signature
    });
    if (!isValid) {
      await dbRun("UPDATE payments SET status = 'FAILED' WHERE id = ?", [payment.id]);
      return res.status(400).json({ success: false, error: 'Invalid payment signature.' });
    }

    const result = await finalizePaidBooking({
      bookingId: booking.id,
      orderId,
      paymentId,
      signature
    });

    res.json({
      success: true,
      message: result.alreadyPaid ? 'Payment already confirmed.' : 'Payment verified and recorded.',
      booking: result.booking,
      ledgerBlock: result.ledgerBlock
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    next(err);
  }
});

// POST /api/payments/webhook — Idempotent Razorpay webhook with signature check
router.post('/payments/webhook', async (req, res, next) => {
  try {
    const signatureHeader = req.headers['x-razorpay-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body || {});
    if (!verifyWebhookSignature(rawBody, signatureHeader)) {
      return res.status(400).json({ success: false, error: 'Invalid webhook signature.' });
    }

    const eventId = req.headers['x-razorpay-event-id'] || req.body?.id;
    if (eventId) {
      const seen = await dbGet('SELECT id FROM payments WHERE webhookEventId = ?', [eventId]);
      if (seen) return res.json({ success: true, duplicate: true });
    }

    const entity = req.body?.payload?.payment?.entity;
    const orderId = entity?.order_id;
    const paymentId = entity?.id;
    if (orderId && paymentId && req.body?.event === 'payment.captured') {
      const payment = await dbGet('SELECT * FROM payments WHERE orderId = ?', [orderId]);
      if (payment) {
        await finalizePaidBooking({
          bookingId: payment.bookingId,
          orderId,
          paymentId,
          signature: String(signatureHeader),
          webhookEventId: eventId || null
        });
      }
    }

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
