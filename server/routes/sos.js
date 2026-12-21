import crypto from 'crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import { dbAll, dbGet, dbRun } from '../db.js';
import { authenticateToken, requireRoles, isGlobalAdmin } from '../middleware/auth.js';
import { addSosClient, broadcastSosEvent } from '../services/sosStream.js';
import { validateBody, sosCreateSchema, sosResolveSchema } from '../validators/index.js';
import { calculateDistanceKm } from '../aiEngine.js';

const router = express.Router();

// GET /api/sos/stream — Authenticated Server-Sent Events stream
router.get('/stream', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(': connected\n\n');

  const remove = addSosClient(res, req.user);
  const keepAlive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    remove();
  });
});

// GET /api/sos/active — Scoped to society admin / global admin / owning worker
router.get('/active', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    let alerts = [];
    if (isGlobalAdmin(req.user.role)) {
      alerts = await dbAll("SELECT * FROM emergency_alerts WHERE status IN ('ACTIVE', 'RESPONDING') ORDER BY dispatchedAt DESC");
    } else if (req.user.role === 'society_admin') {
      alerts = await dbAll(
        "SELECT * FROM emergency_alerts WHERE status IN ('ACTIVE', 'RESPONDING') AND (societyId = ? OR societyId IS NULL) ORDER BY dispatchedAt DESC",
        [req.user.societyId]
      );
    } else {
      alerts = req.user.workerId
        ? await dbAll(
            "SELECT * FROM emergency_alerts WHERE status IN ('ACTIVE', 'RESPONDING') AND workerId = ? ORDER BY dispatchedAt DESC",
            [req.user.workerId]
          )
        : [];
    }

    const withTrail = [];
    for (const a of alerts) {
      const trail = await dbAll('SELECT lat, lng, recordedAt FROM sos_events WHERE alertId = ? ORDER BY recordedAt ASC', [a.id]);
      withTrail.push({ ...a, active: true, alertId: a.id, trail });
    }

    res.json({ success: true, sos: withTrail[0] || null, alerts: withTrail });
  } catch (err) {
    next(err);
  }
});

// POST /api/sos — Worker raises a new SOS alert (UUID id, derives identity from req.user)
router.post('/', authenticateToken, requireRoles('worker'), validateBody(sosCreateSchema), async (req, res, next) => {
  try {
    if (!req.user.workerId) {
      return res.status(403).json({ success: false, error: 'Linked worker profile required.' });
    }
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [req.user.workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker profile not found.' });

    const { incidentType, reason, location, customerAddress, lat, lng } = req.validatedBody;
    const alertId = crypto.randomUUID();
    const dispatchedAt = new Date().toISOString();
    const finalLat = Number.isFinite(lat) ? lat : worker.lat;
    const finalLng = Number.isFinite(lng) ? lng : worker.lng;
    const finalIncident = incidentType || reason || 'Worker Emergency SOS';
    const finalLocation = location || customerAddress || 'Live GPS Location';

    await dbRun(
      `INSERT INTO emergency_alerts (id, workerId, workerName, workerPhone, societyId, incidentType, location, lat, lng, status, dispatchedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RESPONDING', ?)`,
      [alertId, worker.id, worker.name, worker.phone, worker.societyId, finalIncident, finalLocation, finalLat, finalLng, dispatchedAt]
    );
    await dbRun(
      'INSERT INTO sos_events (id, alertId, lat, lng, recordedAt) VALUES (?, ?, ?, ?, ?)',
      [crypto.randomUUID(), alertId, finalLat, finalLng, dispatchedAt]
    );

    const peersRaw = await dbAll('SELECT id, name, category, lat, lng, ncctLevel FROM workers WHERE onDuty = 1 AND id != ?', [worker.id]);
    const peers = peersRaw
      .map((w) => ({
        id: w.id,
        name: w.name,
        category: w.category,
        ncctLevel: w.ncctLevel,
        distanceKm: Number(calculateDistanceKm(finalLat, finalLng, w.lat, w.lng).toFixed(2))
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 3);

    const sos = {
      active: true,
      alertId,
      id: alertId,
      workerId: worker.id,
      workerName: worker.name,
      workerPhone: worker.phone,
      societyId: worker.societyId,
      incidentType: finalIncident,
      location: finalLocation,
      lat: finalLat,
      lng: finalLng,
      status: 'RESPONDING',
      dispatchedAt,
      trail: [{ lat: finalLat, lng: finalLng, recordedAt: dispatchedAt }],
      peers
    };

    broadcastSosEvent('sos_triggered', sos, worker.societyId);
    res.status(201).json({ success: true, alertId, sos, peers });
  } catch (err) {
    next(err);
  }
});

// POST /api/sos/:id/location — Append location trail breadcrumb
router.post('/:id/location', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    const alert = await dbGet('SELECT * FROM emergency_alerts WHERE id = ?', [req.params.id]);
    if (!alert) return res.status(404).json({ success: false, error: 'SOS alert not found.' });
    if (alert.workerId !== req.user.workerId) return res.status(403).json({ success: false, error: 'Forbidden.' });

    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ success: false, error: 'Valid lat and lng required.' });
    }
    const recordedAt = new Date().toISOString();
    await dbRun('INSERT INTO sos_events (id, alertId, lat, lng, recordedAt) VALUES (?, ?, ?, ?, ?)', [
      crypto.randomUUID(), alert.id, lat, lng, recordedAt
    ]);
    broadcastSosEvent('sos_location', { alertId: alert.id, workerId: alert.workerId, lat, lng, recordedAt }, alert.societyId);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/sos/:id/resolve — Owner worker (with their hashed PIN) or society/global admin
router.post('/:id/resolve', authenticateToken, requireRoles('worker', 'society_admin', 'federation_admin', 'super_admin'), validateBody(sosResolveSchema), async (req, res, next) => {
  try {
    const alert = await dbGet('SELECT * FROM emergency_alerts WHERE id = ?', [req.params.id]);
    if (!alert) return res.status(404).json({ success: false, error: 'SOS alert not found.' });

    const isOwner = req.user.role === 'worker' && req.user.workerId === alert.workerId;
    const isSocAdmin = req.user.role === 'society_admin' && (!alert.societyId || req.user.societyId === alert.societyId);
    if (!isOwner && !isSocAdmin && !isGlobalAdmin(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Forbidden: cannot resolve another society or worker SOS.' });
    }

    if (isOwner) {
      const userRow = await dbGet('SELECT sosPinHash FROM users WHERE id = ?', [req.user.id]);
      if (!userRow?.sosPinHash) {
        return res.status(400).json({ success: false, error: 'No personal SOS PIN configured. Ask your society admin to resolve or set your PIN in Account.' });
      }
      if (!req.validatedBody.pin) {
        return res.status(400).json({ success: false, error: 'Personal SOS stand-down PIN is required.' });
      }
      const ok = await bcrypt.compare(req.validatedBody.pin, userRow.sosPinHash);
      if (!ok) {
        return res.status(403).json({ success: false, error: 'Incorrect personal SOS PIN.' });
      }
    }

    const resolvedAt = new Date().toISOString();
    await dbRun(
      "UPDATE emergency_alerts SET status = 'RESOLVED', resolvedAt = ?, resolvedBy = ? WHERE id = ?",
      [resolvedAt, req.user.id, alert.id]
    );
    broadcastSosEvent('sos_resolved', { alertId: alert.id, workerId: alert.workerId, resolvedAt }, alert.societyId);
    res.json({ success: true, message: 'SOS alert resolved.', alertId: alert.id });
  } catch (err) {
    next(err);
  }
});

export default router;
