import crypto from 'crypto';
import express from 'express';
import { dbAll, dbGet, dbRun, withTransaction } from '../db.js';
import {
  authenticateToken,
  requireRoles,
  isAdminRole,
  isGlobalAdmin
} from '../middleware/auth.js';
import {
  BOOKING_STATUS,
  validateTransition
} from '../services/bookingState.js';
import { computeBookingPricePaise } from '../services/pricing.js';
import { calculateDistanceKm } from '../aiEngine.js';
import {
  validateBody,
  createBookingSchema,
  photoSchema,
  cancelBookingSchema,
  ratingSchema
} from '../validators/index.js';

const router = express.Router();

// Mask workerPhone from customers until Accepted, and customerPhone/address from open pool
function formatBookingForActor(b, user) {
  const showWorkerPhone = isAdminRole(user.role) || user.role === 'worker' || (b.status !== BOOKING_STATUS.PENDING && b.status !== BOOKING_STATUS.CANCELLED);
  return {
    ...b,
    workApproved: Boolean(b.workApproved),
    isEmergency: Boolean(b.isEmergency),
    workerPhone: showWorkerPhone ? b.workerPhone : undefined
  };
}

// GET /api/bookings/open — Pending bookings in worker's category within radius (masked address, no phone)
router.get('/open', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    if (!req.user.workerId) {
      return res.status(403).json({ success: false, error: 'No worker profile linked to this account.' });
    }
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.user.workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker profile not found.' });

    const maxRadius = Number(req.query.radiusKm) || 50;
    const rows = await dbAll(
      "SELECT id, category, address, scheduledTime, isEmergency, hours, baseWage, totalAmount, customerLat, customerLng, createdAt, status FROM bookings WHERE status = 'Pending' AND LOWER(category) = LOWER(?) AND (workerId IS NULL OR workerId = ?)",
      [worker.category, worker.id]
    );

    const open = rows
      .map((b) => {
        const dist = (Number.isFinite(b.customerLat) && Number.isFinite(b.customerLng))
          ? calculateDistanceKm(worker.lat, worker.lng, b.customerLat, b.customerLng)
          : 0;
        const maskedAddress = String(b.address || '').split(',').slice(-2).join(',').trim() || 'Nearby area';
        return {
          id: b.id,
          category: b.category,
          area: maskedAddress,
          distanceKm: Number(dist.toFixed(1)),
          scheduledTime: b.scheduledTime,
          isEmergency: Boolean(b.isEmergency),
          hours: b.hours,
          baseWage: b.baseWage,
          status: b.status,
          createdAt: b.createdAt
        };
      })
      .filter((b) => maxRadius >= 1000 || b.distanceKm <= maxRadius);

    res.json({ success: true, count: open.length, bookings: open });
  } catch (err) {
    next(err);
  }
});

// GET /api/bookings — Role-scoped listing
router.get('/', authenticateToken, async (req, res, next) => {
  try {
    let rows = [];
    if (isGlobalAdmin(req.user.role)) {
      rows = await dbAll('SELECT * FROM bookings ORDER BY createdAt DESC');
    } else if (req.user.role === 'society_admin') {
      rows = await dbAll(
        `SELECT b.* FROM bookings b
         LEFT JOIN workers w ON b.workerId = w.id
         WHERE w.societyId = ?
         ORDER BY b.createdAt DESC`,
        [req.user.societyId]
      );
    } else if (req.user.role === 'worker') {
      rows = req.user.workerId
        ? await dbAll('SELECT * FROM bookings WHERE workerId = ? ORDER BY createdAt DESC', [req.user.workerId])
        : [];
    } else {
      rows = await dbAll('SELECT * FROM bookings WHERE customerId = ? ORDER BY createdAt DESC', [req.user.id]);
    }

    res.json({
      success: true,
      count: rows.length,
      bookings: rows.map((b) => formatBookingForActor(b, req.user))
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings — Derives customer & worker identity and pricing strictly from DB
router.post('/', authenticateToken, requireRoles('customer', 'society_admin', 'federation_admin', 'super_admin'), validateBody(createBookingSchema), async (req, res, next) => {
  try {
    const { workerId, category, address, scheduledTime, isEmergency, hours, customerLat, customerLng } = req.validatedBody;
    const customer = await dbGet('SELECT id, name, phone FROM users WHERE id = ?', [req.user.id]);
    if (!customer) return res.status(401).json({ success: false, error: 'Customer not found.' });

    if (!workerId) {
      return res.status(400).json({ success: false, error: 'workerId is required.' });
    }
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Selected worker not found.' });

    const society = await dbGet('SELECT wageFloor FROM societies WHERE id = ?', [worker.societyId]);
    const pricing = computeBookingPricePaise({
      hourlyRateRupees: worker.hourlyRate,
      hours,
      societyWageFloorRupees: society?.wageFloor ?? 300
    });

    const id = `BK-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const createdAt = new Date().toISOString();

    await dbRun(
      `INSERT INTO bookings (
        id, customerId, workerId, workerName, workerPhone, workerPhoto, societyName,
        category, customerName, customerPhone, address, scheduledTime, status, isEmergency,
        hours, baseWage, welfareContribution, healthInsurance, platformFee, totalAmount,
        baseWagePaise, welfarePaise, insurancePaise, platformFeePaise, totalPaise, workerNetPaise,
        customerLat, customerLng, workerLat, workerLng, workApproved, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        id, customer.id, worker.id, worker.name, worker.phone, worker.photo || null, worker.societyName,
        category || worker.category, customer.name, customer.phone, address,
        scheduledTime || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        BOOKING_STATUS.PENDING, isEmergency ? 1 : 0,
        pricing.hours, pricing.baseWage, pricing.welfareContribution, pricing.healthInsurance, pricing.platformFee, pricing.totalAmount,
        pricing.baseWagePaise, pricing.welfarePaise, pricing.insurancePaise, pricing.platformFeePaise, pricing.totalPaise, pricing.workerNetPaise,
        customerLat ?? null, customerLng ?? null, worker.lat, worker.lng, createdAt
      ]
    );

    const created = await dbGet('SELECT * FROM bookings WHERE id = ?', [id]);
    res.status(201).json({
      success: true,
      message: 'Booking created successfully.',
      booking: formatBookingForActor(created, req.user)
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, error: err.message });
    }
    next(err);
  }
});

// POST /api/bookings/:id/accept — Assigned worker or same-category claim atomically
router.post('/:id/accept', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    if (!req.user.workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });

    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.user.workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker profile not found.' });

    const isAssigned = booking.workerId === worker.id;
    const canClaim = !booking.workerId && booking.category?.toLowerCase() === worker.category?.toLowerCase();
    if (!isAssigned && !canClaim) {
      return res.status(403).json({ success: false, error: 'Forbidden: booking is assigned to another worker.' });
    }

    const check = validateTransition(booking.status, BOOKING_STATUS.ACCEPTED, isAssigned ? 'worker' : 'claim_worker');
    if (!check.ok) return res.status(check.status).json({ success: false, error: check.error });

    const result = await dbRun(
      `UPDATE bookings SET status = ?, workerId = ?, workerName = ?, workerPhone = ?, workerPhoto = ?, societyName = ?, workerLat = ?, workerLng = ?
       WHERE id = ? AND status = 'Pending'`,
      [BOOKING_STATUS.ACCEPTED, worker.id, worker.name, worker.phone, worker.photo || null, worker.societyName, worker.lat, worker.lng, booking.id]
    );
    if (!result.changes) {
      return res.status(409).json({ success: false, error: 'Booking was already accepted or modified.' });
    }
    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [booking.id]);
    res.json({ success: true, booking: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/photo — Assigned worker only (8 MB cap)
router.post('/:id/photo', express.json({ limit: '8mb' }), authenticateToken, requireRoles('worker'), validateBody(photoSchema), async (req, res, next) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });
    if (booking.workerId !== req.user.workerId) {
      return res.status(403).json({ success: false, error: 'Forbidden: only the assigned worker can upload proof.' });
    }

    const check = validateTransition(booking.status, BOOKING_STATUS.AWAITING_APPROVAL, 'worker');
    if (!check.ok) return res.status(check.status).json({ success: false, error: check.error });

    await dbRun(
      'UPDATE bookings SET completionPhoto = ?, status = ? WHERE id = ?',
      [req.validatedBody.photo, BOOKING_STATUS.AWAITING_APPROVAL, booking.id]
    );
    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [booking.id]);
    res.json({ success: true, booking: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/approve — Booking customer only
router.post('/:id/approve', authenticateToken, async (req, res, next) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: only the booking customer can approve work.' });
    }

    const check = validateTransition(booking.status, BOOKING_STATUS.APPROVED, 'customer');
    if (!check.ok) return res.status(check.status).json({ success: false, error: check.error });

    await dbRun(
      'UPDATE bookings SET status = ?, workApproved = 1 WHERE id = ?',
      [BOOKING_STATUS.APPROVED, booking.id]
    );
    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [booking.id]);
    res.json({ success: true, booking: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/redo — Booking customer only
router.post('/:id/redo', authenticateToken, async (req, res, next) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: only the booking customer can request rework.' });
    }

    const check = validateTransition(booking.status, BOOKING_STATUS.REDO, 'customer');
    if (!check.ok) return res.status(check.status).json({ success: false, error: check.error });

    await dbRun(
      'UPDATE bookings SET status = ?, completionPhoto = NULL, workApproved = 0 WHERE id = ?',
      [BOOKING_STATUS.REDO, booking.id]
    );
    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [booking.id]);
    res.json({ success: true, booking: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/cancel — Customer, assigned worker, or admin
router.post('/:id/cancel', authenticateToken, validateBody(cancelBookingSchema), async (req, res, next) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });

    let actorRole = null;
    if (isAdminRole(req.user.role)) actorRole = 'admin';
    else if (booking.customerId === req.user.id) actorRole = 'customer';
    else if (req.user.workerId && booking.workerId === req.user.workerId) actorRole = 'worker';
    if (!actorRole) return res.status(403).json({ success: false, error: 'Forbidden.' });

    const check = validateTransition(booking.status, BOOKING_STATUS.CANCELLED, actorRole);
    if (!check.ok) return res.status(check.status).json({ success: false, error: check.error });

    await dbRun(
      'UPDATE bookings SET status = ?, cancelReason = ? WHERE id = ?',
      [BOOKING_STATUS.CANCELLED, req.validatedBody.reason, booking.id]
    );
    const updated = await dbGet('SELECT * FROM bookings WHERE id = ?', [booking.id]);
    res.json({ success: true, booking: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/rating — Customer of a Paid booking, once only
router.post('/:id/rating', authenticateToken, validateBody(ratingSchema), async (req, res, next) => {
  try {
    const booking = await dbGet('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    if (!booking) return res.status(404).json({ success: false, error: 'Booking not found.' });
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: only the booking customer can rate.' });
    }
    if (booking.status !== BOOKING_STATUS.PAID) {
      return res.status(409).json({ success: false, error: 'Only paid bookings can be rated.' });
    }
    const existing = await dbGet('SELECT id FROM ratings WHERE bookingId = ?', [booking.id]);
    if (existing) {
      return res.status(409).json({ success: false, error: 'This booking has already been rated.' });
    }

    const ratingId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await withTransaction(async () => {
      await dbRun(
        'INSERT INTO ratings (id, bookingId, workerId, customerId, rating, comment, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [ratingId, booking.id, booking.workerId, req.user.id, req.validatedBody.rating, req.validatedBody.comment, createdAt]
      );
      const agg = await dbGet('SELECT AVG(rating) as avgRating, COUNT(*) as cnt FROM ratings WHERE workerId = ?', [booking.workerId]);
      await dbRun(
        'UPDATE workers SET rating = ?, reviewsCount = ? WHERE id = ?',
        [Number((agg.avgRating || 0).toFixed(2)), agg.cnt || 0, booking.workerId]
      );
    });

    res.status(201).json({ success: true, ratingId, message: 'Thank you for rating this service!' });
  } catch (err) {
    next(err);
  }
});

// Direct PATCH /api/bookings/:id/status is restricted — clients cannot jump to Paid
router.patch(['/:id', '/:id/status'], authenticateToken, requireRoles('federation_admin', 'super_admin'), async (req, res) => {
  return res.status(403).json({
    success: false,
    error: 'Direct status overrides are disabled. Use booking action endpoints and verified payment flow.'
  });
});

// Direct /api/bookings/:id/pay is removed in favor of payment-order + verify
router.post('/:id/pay', authenticateToken, (_req, res) => {
  return res.status(410).json({
    success: false,
    error: 'Direct /pay is disabled. Use POST /api/bookings/:id/payment-order followed by POST /api/payments/verify.'
  });
});

export default router;
