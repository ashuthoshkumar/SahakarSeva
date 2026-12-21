import express from 'express';
import { dbAll, dbGet, dbRun } from '../db.js';
import { calculateDistanceKm } from '../aiEngine.js';
import {
  authenticateToken,
  requireRoles,
  isGlobalAdmin,
  serializePublicWorker
} from '../middleware/auth.js';

const router = express.Router();

// GET /api/workers — Public allowlist (no phone, Aadhaar, or internal IDs)
router.get('/', async (req, res, next) => {
  try {
    const { lat, lng, radiusKm, category, search } = req.query;
    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);
    const userLat = Number.isFinite(parsedLat) ? parsedLat : 28.6139;
    const userLng = Number.isFinite(parsedLng) ? parsedLng : 77.2090;
    const maxRadius = radiusKm !== undefined && !isNaN(parseFloat(radiusKm)) ? parseFloat(radiusKm) : 50;

    const rows = await dbAll('SELECT * FROM workers ORDER BY rowid DESC');
    let workers = rows.map((w) => {
      const distanceKm = (Number.isFinite(w.lat) && Number.isFinite(w.lng))
        ? calculateDistanceKm(userLat, userLng, w.lat, w.lng)
        : 0.5;
      return serializePublicWorker({ ...w, distanceKm: parseFloat(distanceKm.toFixed(1)) });
    });

    if (maxRadius < 1000) {
      workers = workers.filter((w) => w.distanceKm <= maxRadius);
    }
    if (category && category !== 'all') {
      workers = workers.filter((w) => (w.category || '').toLowerCase() === String(category).toLowerCase());
    }
    if (search) {
      const q = String(search).toLowerCase();
      workers = workers.filter(
        (w) =>
          (w.name || '').toLowerCase().includes(q) ||
          (w.category || '').toLowerCase().includes(q) ||
          (w.societyName || '').toLowerCase().includes(q) ||
          (w.skills || []).some((s) => String(s).toLowerCase().includes(q))
      );
    }

    workers.sort((a, b) => {
      if (a.onDuty !== b.onDuty) return a.onDuty ? -1 : 1;
      return a.distanceKm - b.distanceKm;
    });

    res.json({ success: true, count: workers.length, workers });
  } catch (err) {
    next(err);
  }
});

// GET /api/workers/:id — Public allowlist
router.get('/:id', async (req, res, next) => {
  try {
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.params.id]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found' });
    res.json({ success: true, worker: serializePublicWorker(worker) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/workers/:id/duty — Only owning worker (users.workerId) or society/global admin
router.patch('/:id/duty', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.params.id]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found' });

    const isOwner = req.user.role === 'worker' && req.user.workerId === worker.id;
    const isSocietyAdmin = req.user.role === 'society_admin' && req.user.societyId === worker.societyId;
    if (!isOwner && !isSocietyAdmin && !isGlobalAdmin(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Forbidden: cannot modify another worker duty status.' });
    }

    const onDuty = req.body?.onDuty ? 1 : 0;
    await dbRun('UPDATE workers SET onDuty = ? WHERE id = ?', [onDuty, worker.id]);
    res.json({ success: true, workerId: worker.id, onDuty: Boolean(onDuty) });
  } catch (err) {
    next(err);
  }
});

// POST /api/workers/:id/approve — Society admin scoped to societyId, or global admin
router.post('/:id/approve', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.params.id]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found' });

    if (req.user.role === 'society_admin' && req.user.societyId !== worker.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden: worker belongs to another society.' });
    }

    await dbRun("UPDATE workers SET kycStatus = 'Aadhaar & NCCT Verified', onDuty = 1 WHERE id = ?", [worker.id]);
    await dbRun('UPDATE users SET kycVerified = 1 WHERE workerId = ?', [worker.id]);
    res.json({ success: true, message: 'Worker KYC approved.', workerId: worker.id });
  } catch (err) {
    next(err);
  }
});

export default router;
