import crypto from 'crypto';
import express from 'express';
import { dbAll, dbGet, dbRun } from '../db.js';
import {
  authenticateToken,
  requireRoles,
  isGlobalAdmin
} from '../middleware/auth.js';
import { validateBody, complaintCreateSchema, complaintResolveSchema } from '../validators/index.js';
import { translateText, speechToText, textToSpeech, getBhashiniCredentials } from '../bhashiniService.js';

const router = express.Router();

// --- SOCIETIES ---
router.get('/societies', async (_req, res, next) => {
  try {
    const societies = await dbAll('SELECT * FROM societies ORDER BY name ASC');
    res.json({ success: true, societies });
  } catch (err) {
    next(err);
  }
});

router.patch('/societies/:id/wage-floor', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    if (req.user.role === 'society_admin' && req.user.societyId !== req.params.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: cannot modify another society wage floor.' });
    }
    const wageFloor = Number(req.body?.wageFloor);
    if (!Number.isFinite(wageFloor) || wageFloor < 300 || wageFloor > 5000) {
      return res.status(400).json({ success: false, error: 'Wage floor must be between ₹300 and ₹5,000.' });
    }
    const result = await dbRun('UPDATE societies SET wageFloor = ? WHERE id = ?', [wageFloor, req.params.id]);
    if (!result.changes) return res.status(404).json({ success: false, error: 'Society not found.' });
    res.json({ success: true, societyId: req.params.id, wageFloor });
  } catch (err) {
    next(err);
  }
});

// --- PUBLIC PLATFORM STATS ---
router.get('/stats/platform', async (_req, res, next) => {
  try {
    const s = await dbGet('SELECT COUNT(*) as count FROM societies');
    const w = await dbGet('SELECT COUNT(*) as count FROM workers');
    const b = await dbGet('SELECT COUNT(*) as count FROM bookings');
    const p = await dbGet("SELECT COUNT(*) as count, COALESCE(SUM(totalPaise), 0) as totalPaise, COALESCE(SUM(welfarePaise), 0) as welfarePaise FROM bookings WHERE status = 'Confirmed & Paid'");
    const r = await dbGet('SELECT COALESCE(AVG(rating), 0) as avg FROM workers WHERE reviewsCount > 0');
    res.json({
      success: true,
      totalSocieties: s.count || 0,
      totalWorkers: w.count || 0,
      totalBookings: b.count || 0,
      paidBookingsCount: p.count || 0,
      totalFairWagesPaid: (p.totalPaise || 0) / 100,
      totalWelfareCollected: (p.welfarePaise || 0) / 100,
      avgWorkerRating: Number((r.avg || 0).toFixed(2))
    });
  } catch (err) {
    next(err);
  }
});

router.get('/stats/categories', async (_req, res, next) => {
  try {
    const rows = await dbAll('SELECT LOWER(category) as category, COUNT(*) as count FROM workers GROUP BY LOWER(category)');
    const counts = {};
    rows.forEach((row) => { counts[row.category] = row.count; });
    res.json({ success: true, counts });
  } catch (err) {
    next(err);
  }
});

router.get('/welfare/stats', async (_req, res, next) => {
  try {
    const w = await dbGet('SELECT COUNT(*) as count FROM workers');
    const l = await dbGet('SELECT COALESCE(SUM(welfarePaise), 0) as welfarePaise, COALESCE(SUM(insurancePaise), 0) as insurancePaise FROM welfare_ledger');
    res.json({
      success: true,
      activeWorkersInsured: w.count || 0,
      totalWelfareDisbursed: `₹ ${(((l.welfarePaise || 0) + (l.insurancePaise || 0)) / 100).toLocaleString('en-IN')}`
    });
  } catch (err) {
    next(err);
  }
});

// --- WORKER STATS (strictly derived from req.user.workerId unless admin) ---
router.get('/worker/my-stats', authenticateToken, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'society_admin' || isGlobalAdmin(req.user.role);
    const workerId = isAdmin && req.query.workerId ? String(req.query.workerId) : req.user.workerId;
    if (!workerId) {
      return res.status(403).json({ success: false, error: 'Only workers or admins can access worker stats.' });
    }
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found.' });
    if (req.user.role === 'society_admin' && worker.societyId !== req.user.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }

    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayRow = await dbGet(
      "SELECT COALESCE(SUM(baseWagePaise), 0) as paise FROM bookings WHERE workerId = ? AND status = 'Confirmed & Paid' AND paidAt LIKE ?",
      [worker.id, `${todayPrefix}%`]
    );
    const totalRow = await dbGet(
      "SELECT COALESCE(SUM(baseWagePaise), 0) as paise, COUNT(*) as cnt FROM bookings WHERE workerId = ? AND status = 'Confirmed & Paid'",
      [worker.id]
    );
    const welfareRow = await dbGet(
      'SELECT COALESCE(SUM(welfarePaise + insurancePaise), 0) as paise FROM welfare_ledger WHERE workerId = ?',
      [worker.id]
    );

    res.json({
      success: true,
      workerId: worker.id,
      name: worker.name,
      category: worker.category,
      societyId: worker.societyId,
      societyName: worker.societyName,
      ncctLevel: worker.ncctLevel,
      kycStatus: worker.kycStatus,
      photo: worker.photo,
      todayEarnings: (todayRow.paise || 0) / 100,
      monthlyEarnings: (totalRow.paise || 0) / 100,
      welfareFundBalance: (welfareRow.paise || 0) / 100,
      jobsCompleted: totalRow.cnt || 0,
      rating: worker.rating || 0,
      onDuty: Boolean(worker.onDuty)
    });
  } catch (err) {
    next(err);
  }
});

// --- SOCIETY PENDING WORKERS ---
router.get('/society/pending-workers', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const targetSocietyId = isGlobalAdmin(req.user.role)
      ? (req.query.societyId || null)
      : req.user.societyId;
    const rows = targetSocietyId
      ? await dbAll("SELECT * FROM workers WHERE kycStatus NOT LIKE '%Verified%' AND societyId = ?", [targetSocietyId])
      : await dbAll("SELECT * FROM workers WHERE kycStatus NOT LIKE '%Verified%'");
    res.json({
      success: true,
      count: rows.length,
      pendingWorkers: rows.map((w) => ({
        id: w.id,
        name: w.name,
        category: w.category,
        kycStatus: w.kycStatus,
        policeVerification: w.policeVerification,
        appliedLevel: w.ncctLevel,
        societyId: w.societyId,
        society: w.societyName
      }))
    });
  } catch (err) {
    next(err);
  }
});

// --- FEDERATION & SUPERADMIN METRICS ---
router.get('/federation/stats', authenticateToken, requireRoles('federation_admin', 'super_admin'), async (_req, res, next) => {
  try {
    const s = await dbGet('SELECT COUNT(*) as count FROM societies');
    const w = await dbGet('SELECT COUNT(*) as count FROM workers');
    const on = await dbGet('SELECT COUNT(*) as count FROM workers WHERE onDuty = 1');
    const avg = await dbGet('SELECT COALESCE(AVG(rating), 0) as avg FROM workers WHERE reviewsCount > 0');
    const rev = await dbGet('SELECT COALESCE(SUM(reviewsCount), 0) as total FROM workers');
    const paid = await dbGet("SELECT COALESCE(SUM(totalPaise), 0) as revPaise, COALESCE(SUM(welfarePaise), 0) as welPaise FROM bookings WHERE status = 'Confirmed & Paid'");
    res.json({
      success: true,
      affiliatedSocieties: s.count || 0,
      totalRegisteredWorkers: w.count || 0,
      monthlyFairWages: (paid.revPaise || 0) / 100,
      welfareFundTotal: (paid.welPaise || 0) / 100,
      workerUtilizationRate: w.count > 0 ? `${((on.count / w.count) * 100).toFixed(1)}% Active` : '0% Active',
      customerTrustScore: Number((avg.avg || 0).toFixed(2)),
      totalReviews: rev.total || 0
    });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/state-metrics', authenticateToken, requireRoles('federation_admin', 'super_admin'), async (_req, res, next) => {
  try {
    const societies = await dbAll('SELECT * FROM societies');
    const metrics = [];
    for (const s of societies) {
      const wc = await dbGet('SELECT COUNT(*) as count FROM workers WHERE societyId = ?', [s.id]);
      const pd = await dbGet(
        "SELECT COALESCE(SUM(b.totalPaise), 0) as revPaise FROM bookings b INNER JOIN workers w ON b.workerId = w.id WHERE w.societyId = ? AND b.status = 'Confirmed & Paid'",
        [s.id]
      );
      metrics.push({
        state: s.location,
        societyName: s.name,
        societyId: s.id,
        workers: wc.count || 0,
        compliance: `${s.complianceScore}%`,
        monthlyWages: `₹ ${((pd.revPaise || 0) / 100).toLocaleString('en-IN')}`,
        wageFloor: s.wageFloor,
        status: s.status
      });
    }
    res.json({ success: true, metrics });
  } catch (err) {
    next(err);
  }
});

// --- COMPLAINTS (persisted) ---
router.get('/complaints', authenticateToken, async (req, res, next) => {
  try {
    let rows = [];
    if (isGlobalAdmin(req.user.role)) {
      rows = await dbAll('SELECT * FROM complaints ORDER BY createdAt DESC');
    } else if (req.user.role === 'society_admin') {
      rows = await dbAll('SELECT * FROM complaints WHERE societyId = ? OR societyId IS NULL ORDER BY createdAt DESC', [req.user.societyId]);
    } else {
      rows = await dbAll('SELECT * FROM complaints WHERE reporterId = ? ORDER BY createdAt DESC', [req.user.id]);
    }
    res.json({ success: true, count: rows.length, complaints: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/complaints', authenticateToken, validateBody(complaintCreateSchema), async (req, res, next) => {
  try {
    const { bookingId, workerId, category, priority, summary } = req.validatedBody;
    let societyId = req.user.societyId || null;
    if (workerId) {
      const w = await dbGet('SELECT societyId FROM workers WHERE id = ?', [workerId]);
      if (w) societyId = w.societyId;
    }
    const id = `CMP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const createdAt = new Date().toISOString();
    await dbRun(
      `INSERT INTO complaints (id, bookingId, societyId, reporterId, reporterRole, reporterName, workerId, category, priority, status, summary, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?)`,
      [id, bookingId || null, societyId, req.user.id, req.user.role, req.user.name, workerId || null, category, priority, summary, createdAt]
    );
    const created = await dbGet('SELECT * FROM complaints WHERE id = ?', [id]);
    res.status(201).json({ success: true, complaint: created });
  } catch (err) {
    next(err);
  }
});

router.post('/complaints/:id/resolve', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), validateBody(complaintResolveSchema), async (req, res, next) => {
  try {
    const complaint = await dbGet('SELECT * FROM complaints WHERE id = ?', [req.params.id]);
    if (!complaint) return res.status(404).json({ success: false, error: 'Complaint not found.' });
    if (req.user.role === 'society_admin' && complaint.societyId && complaint.societyId !== req.user.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }
    const updatedAt = new Date().toISOString();
    await dbRun(
      'UPDATE complaints SET status = ?, response = ?, resolvedBy = ?, updatedAt = ? WHERE id = ?',
      [req.validatedBody.status, req.validatedBody.response, req.user.id, updatedAt, complaint.id]
    );
    const updated = await dbGet('SELECT * FROM complaints WHERE id = ?', [complaint.id]);
    res.json({ success: true, complaint: updated });
  } catch (err) {
    next(err);
  }
});

// --- WELFARE PASSBOOK & CLAIMS (no fabricated balances/IDs) ---
router.get('/welfare/passbook', authenticateToken, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'society_admin' || isGlobalAdmin(req.user.role);
    const workerId = isAdmin && req.query.workerId ? String(req.query.workerId) : req.user.workerId;
    if (!workerId) {
      return res.status(403).json({ success: false, error: 'Only workers or admins can access welfare passbook.' });
    }
    const worker = await dbGet('SELECT id, name, societyId, pfAccountNumber, ayushmanCard FROM workers WHERE id = ?', [workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found.' });
    if (req.user.role === 'society_admin' && worker.societyId !== req.user.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }

    const ledgerEntries = await dbAll('SELECT * FROM welfare_ledger WHERE workerId = ? ORDER BY createdAt DESC', [worker.id]);
    const sums = await dbGet(
      'SELECT COALESCE(SUM(welfarePaise), 0) as welPaise, COALESCE(SUM(insurancePaise), 0) as insPaise, COALESCE(SUM(baseWagePaise), 0) as wagePaise FROM welfare_ledger WHERE workerId = ?',
      [worker.id]
    );
    const claims = await dbAll('SELECT * FROM welfare_claims WHERE workerId = ? ORDER BY submittedAt DESC', [worker.id]);

    res.json({
      success: true,
      passbook: {
        workerId: worker.id,
        workerName: worker.name,
        pfAccountNumber: worker.pfAccountNumber || null,
        ayushmanCard: worker.ayushmanCard || null,
        totalWelfareAccrued: (sums.welPaise || 0) / 100,
        totalInsuranceAccrued: (sums.insPaise || 0) / 100,
        totalWagesEarned: (sums.wagePaise || 0) / 100,
        estimatedDividend: Math.round(((sums.wagePaise || 0) / 100) * 0.08),
        ledgerEntries: ledgerEntries.map((e) => ({
          id: e.bookingId || e.id,
          category: 'Service',
          baseWage: e.baseWagePaise / 100,
          welfareContribution: e.welfarePaise / 100,
          healthInsurance: e.insurancePaise / 100,
          createdAt: e.createdAt
        })),
        claims
      }
    });
  } catch (err) {
    next(err);
  }
});

router.post('/welfare/claim', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    if (!req.user.workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 50000) {
      return res.status(400).json({ success: false, error: 'Claim amount must be between ₹1 and ₹50,000.' });
    }
    const id = crypto.randomUUID();
    const submittedAt = new Date().toISOString();
    await dbRun(
      `INSERT INTO welfare_claims (id, workerId, workerName, claimType, amount, reason, status, submittedAt)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING_REVIEW', ?)`,
      [id, req.user.workerId, req.user.name, String(req.body?.claimType || 'Medical Emergency'), amount, String(req.body?.reason || ''), submittedAt]
    );
    res.status(201).json({ success: true, claim: { id, workerId: req.user.workerId, amount, status: 'PENDING_REVIEW', submittedAt } });
  } catch (err) {
    next(err);
  }
});

router.get('/welfare/claims', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const rows = isGlobalAdmin(req.user.role)
      ? await dbAll('SELECT * FROM welfare_claims ORDER BY submittedAt DESC')
      : await dbAll(
          'SELECT c.* FROM welfare_claims c INNER JOIN workers w ON c.workerId = w.id WHERE w.societyId = ? ORDER BY c.submittedAt DESC',
          [req.user.societyId]
        );
    res.json({ success: true, claims: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/welfare/claims/:id/review', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const claim = await dbGet('SELECT * FROM welfare_claims WHERE id = ?', [req.params.id]);
    if (!claim) return res.status(404).json({ success: false, error: 'Claim not found.' });
    const status = req.body?.status;
    if (!['APPROVED', 'REJECTED'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Status must be APPROVED or REJECTED.' });
    }
    if (req.user.role === 'society_admin') {
      const worker = await dbGet('SELECT societyId FROM workers WHERE id = ?', [claim.workerId]);
      if (worker && worker.societyId !== req.user.societyId) {
        return res.status(403).json({ success: false, error: 'Forbidden.' });
      }
    }
    await dbRun(
      'UPDATE welfare_claims SET status = ?, adminNote = ?, reviewedBy = ?, reviewedAt = ? WHERE id = ?',
      [status, String(req.body?.adminNote || ''), req.user.id, new Date().toISOString(), claim.id]
    );
    res.json({ success: true, claimId: claim.id, status });
  } catch (err) {
    next(err);
  }
});

// --- TENDERS & BIDS ---
router.get('/tenders', async (_req, res, next) => {
  try {
    const tenders = await dbAll('SELECT * FROM samuhik_tenders ORDER BY createdAt DESC');
    res.json({ success: true, tenders });
  } catch (err) {
    next(err);
  }
});

router.post('/tenders', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const { rwaName, title, category, description, unitsCount, workersNeeded, budgetEscrow, location, scheduledDates, societyId } = req.body || {};
    if (!rwaName || !title || !category || !Number(budgetEscrow)) {
      return res.status(400).json({ success: false, error: 'Missing required tender fields.' });
    }
    const finalSocietyId = isGlobalAdmin(req.user.role) ? (societyId || req.user.societyId || null) : req.user.societyId;
    const id = crypto.randomUUID();
    await dbRun(
      `INSERT INTO samuhik_tenders (id, rwaName, title, titleHi, category, description, unitsCount, workersNeeded, budgetEscrow, location, scheduledDates, status, societyId, bidsCount, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN_FOR_BIDS', ?, 0, ?)`,
      [id, rwaName, title, title, category, description || '', Number(unitsCount) || 1, Number(workersNeeded) || 2, Number(budgetEscrow), location || '', scheduledDates || '', finalSocietyId, new Date().toISOString()]
    );
    res.status(201).json({ success: true, tenderId: id });
  } catch (err) {
    next(err);
  }
});

router.post('/tenders/:id/bid', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    if (!req.user.workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const tender = await dbGet('SELECT * FROM samuhik_tenders WHERE id = ?', [req.params.id]);
    if (!tender) return res.status(404).json({ success: false, error: 'Tender not found.' });
    if (tender.status !== 'OPEN_FOR_BIDS') {
      return res.status(409).json({ success: false, error: 'Tender is not open for bids.' });
    }
    const squadName = String(req.body?.squadName || '').trim();
    if (!squadName) return res.status(400).json({ success: false, error: 'squadName is required.' });
    const price = Number(req.body?.price ?? tender.budgetEscrow);
    if (!Number.isFinite(price) || price <= 0) return res.status(400).json({ success: false, error: 'Valid bid price required.' });
    const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [req.user.workerId];

    const bidId = crypto.randomUUID();
    try {
      await dbRun(
        'INSERT INTO tender_bids (id, tenderId, squadName, memberIds, leadWorkerId, price, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, \'SUBMITTED\', ?)',
        [bidId, tender.id, squadName, JSON.stringify(memberIds), req.user.workerId, price, new Date().toISOString()]
      );
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        return res.status(409).json({ success: false, error: 'You have already submitted a bid for this tender.' });
      }
      throw e;
    }
    await dbRun('UPDATE samuhik_tenders SET bidsCount = bidsCount + 1 WHERE id = ?', [tender.id]);
    res.status(201).json({ success: true, bidId, tenderId: tender.id });
  } catch (err) {
    next(err);
  }
});

router.post('/tenders/:id/award', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const tender = await dbGet('SELECT * FROM samuhik_tenders WHERE id = ?', [req.params.id]);
    if (!tender) return res.status(404).json({ success: false, error: 'Tender not found.' });
    if (req.user.role === 'society_admin' && tender.societyId && tender.societyId !== req.user.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }
    const bid = await dbGet('SELECT * FROM tender_bids WHERE id = ? AND tenderId = ?', [req.body?.bidId, tender.id]);
    if (!bid) return res.status(404).json({ success: false, error: 'Bid not found for this tender.' });
    await dbRun("UPDATE samuhik_tenders SET status = 'AWARDED', awardedSquadName = ? WHERE id = ?", [bid.squadName, tender.id]);
    await dbRun("UPDATE tender_bids SET status = 'AWARDED' WHERE id = ?", [bid.id]);
    res.json({ success: true, tenderId: tender.id, awardedSquadName: bid.squadName });
  } catch (err) {
    next(err);
  }
});

router.post('/tenders/:id/close', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const tender = await dbGet('SELECT * FROM samuhik_tenders WHERE id = ?', [req.params.id]);
    if (!tender) return res.status(404).json({ success: false, error: 'Tender not found.' });
    if (req.user.role === 'society_admin' && tender.societyId && tender.societyId !== req.user.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }
    await dbRun("UPDATE samuhik_tenders SET status = 'CLOSED' WHERE id = ?", [tender.id]);
    res.json({ success: true, tenderId: tender.id, status: 'CLOSED' });
  } catch (err) {
    next(err);
  }
});

// --- TOOLS & RENTALS (derived workerId) ---
router.get('/tools', async (_req, res, next) => {
  try {
    const tools = await dbAll('SELECT * FROM tools');
    res.json({ success: true, tools });
  } catch (err) {
    next(err);
  }
});

router.post('/tools/rent', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    if (!req.user.workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const { toolId, days = 1, depotLocation } = req.body || {};
    const validDays = Number(days);
    if (!Number.isFinite(validDays) || validDays <= 0 || validDays > 30) {
      return res.status(400).json({ success: false, error: 'Days must be between 1 and 30.' });
    }
    const tool = await dbGet('SELECT * FROM tools WHERE id = ?', [toolId]);
    if (!tool) return res.status(404).json({ success: false, error: 'Tool not found.' });

    const upd = await dbRun('UPDATE tools SET availableCount = availableCount - 1 WHERE id = ? AND availableCount > 0', [toolId]);
    if (!upd.changes) return res.status(409).json({ success: false, error: 'Tool out of stock.' });

    const rentalId = crypto.randomUUID();
    const qrPassId = `PACS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const totalCost = tool.pacsRatePerDay * validDays;
    const rentedAt = new Date().toISOString();
    await dbRun(
      'INSERT INTO tool_rentals (id, toolId, toolName, workerId, workerName, depotLocation, days, totalCost, status, qrPassId, rentedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, \'ACTIVE\', ?, ?)',
      [rentalId, tool.id, tool.name, req.user.workerId, req.user.name, depotLocation || tool.depotLocation, validDays, totalCost, qrPassId, rentedAt]
    );
    res.status(201).json({ success: true, rental: { id: rentalId, toolId: tool.id, toolName: tool.name, days: validDays, totalCost, qrPassId, rentedAt, depotLocation: depotLocation || tool.depotLocation } });
  } catch (err) {
    next(err);
  }
});

router.post('/tools/rentals/:id/return', authenticateToken, async (req, res, next) => {
  try {
    const rental = await dbGet('SELECT * FROM tool_rentals WHERE id = ? OR qrPassId = ?', [req.params.id, req.params.id]);
    if (!rental) return res.status(404).json({ success: false, error: 'Rental not found.' });
    const isAdmin = req.user.role === 'society_admin' || isGlobalAdmin(req.user.role);
    if (!isAdmin && rental.workerId !== req.user.workerId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }
    if (rental.status === 'RETURNED') return res.json({ success: true, message: 'Already returned.' });
    await dbRun("UPDATE tool_rentals SET status = 'RETURNED' WHERE id = ?", [rental.id]);
    await dbRun('UPDATE tools SET availableCount = availableCount + 1 WHERE id = ?', [rental.toolId]);
    res.json({ success: true, rentalId: rental.id });
  } catch (err) {
    next(err);
  }
});

router.get('/tools/my-rentals', authenticateToken, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'society_admin' || isGlobalAdmin(req.user.role);
    const workerId = isAdmin && req.query.workerId ? String(req.query.workerId) : req.user.workerId;
    if (!workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const rentals = await dbAll('SELECT * FROM tool_rentals WHERE workerId = ? ORDER BY rentedAt DESC', [workerId]);
    res.json({ success: true, rentals });
  } catch (err) {
    next(err);
  }
});

// --- VOUCHERS (only society_admin / global admin may issue) ---
router.get('/vouchers', authenticateToken, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'society_admin' || isGlobalAdmin(req.user.role);
    const workerId = isAdmin && req.query.workerId ? String(req.query.workerId) : req.user.workerId;
    if (!workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const vouchers = await dbAll('SELECT * FROM material_vouchers WHERE workerId = ? ORDER BY issuedAt DESC', [workerId]);
    res.json({
      success: true,
      vouchers: vouchers.map((v) => ({ ...v, items: JSON.parse(v.items || '[]') }))
    });
  } catch (err) {
    next(err);
  }
});

router.post('/vouchers/issue', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const { workerId, merchantName, merchantUpi, items = [], bookingId } = req.body || {};
    const worker = await dbGet('SELECT * FROM workers WHERE id = ?', [workerId]);
    if (!worker) return res.status(404).json({ success: false, error: 'Worker not found.' });
    if (req.user.role === 'society_admin' && worker.societyId !== req.user.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden.' });
    }
    const itemList = Array.isArray(items) ? items : [];
    const amount = itemList.reduce((s, i) => s + Math.max(0, Number(i?.price) || 0), 0);
    if (amount <= 0) {
      return res.status(400).json({ success: false, error: 'Voucher items must sum to a positive amount.' });
    }
    const voucherId = `ERUPI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await dbRun(
      'INSERT INTO material_vouchers (id, workerId, workerName, merchantName, merchantUpi, items, amount, status, issuedBy, bookingId, issuedAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?, ?, \'ACTIVE\', ?, ?, ?, ?)',
      [voucherId, worker.id, worker.name, merchantName || 'Partner Merchant', merchantUpi || 'pacs@upi', JSON.stringify(itemList), amount, req.user.id, bookingId || null, issuedAt, expiresAt]
    );
    res.status(201).json({ success: true, voucher: { id: voucherId, voucherId, workerId: worker.id, amount, status: 'ACTIVE', issuedAt, expiresAt } });
  } catch (err) {
    next(err);
  }
});

// --- NCCT COURSES & CERTIFICATES ---
router.get('/ncct/courses', async (_req, res, next) => {
  try {
    const courses = await dbAll('SELECT * FROM ncct_courses');
    res.json({ success: true, courses });
  } catch (err) {
    next(err);
  }
});

router.post('/ncct/enroll', authenticateToken, requireRoles('worker'), async (req, res, next) => {
  try {
    if (!req.user.workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const course = await dbGet('SELECT * FROM ncct_courses WHERE id = ?', [req.body?.courseId]);
    if (!course) return res.status(404).json({ success: false, error: 'Course not found.' });
    const id = crypto.randomUUID();
    const enrolledAt = new Date().toISOString();
    await dbRun(
      "INSERT INTO ncct_enrollments (id, courseId, courseTitle, workerId, workerName, status, enrolledAt) VALUES (?, ?, ?, ?, ?, 'CONFIRMED', ?)",
      [id, course.id, course.title, req.user.workerId, req.user.name, enrolledAt]
    );
    res.status(201).json({ success: true, enrollment: { id, courseId: course.id, courseTitle: course.title, status: 'CONFIRMED', enrolledAt } });
  } catch (err) {
    next(err);
  }
});

router.get('/ncct/my-enrollments', authenticateToken, async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'society_admin' || isGlobalAdmin(req.user.role);
    const workerId = isAdmin && req.query.workerId ? String(req.query.workerId) : req.user.workerId;
    if (!workerId) return res.status(403).json({ success: false, error: 'Worker profile required.' });
    const enrollments = await dbAll('SELECT * FROM ncct_enrollments WHERE workerId = ? ORDER BY enrolledAt DESC', [workerId]);
    res.json({ success: true, enrollments });
  } catch (err) {
    next(err);
  }
});

router.get('/ncct/verify-worker', async (req, res, next) => {
  try {
    const { workerId, certificateNo } = req.query;
    const cert = certificateNo
      ? await dbGet('SELECT * FROM ncct_certificates WHERE certificateNo = ?', [String(certificateNo)])
      : await dbGet('SELECT * FROM ncct_certificates WHERE workerId = ? ORDER BY issuedAt DESC LIMIT 1', [String(workerId || '')]);
    if (!cert) {
      return res.json({ success: true, verified: false, message: 'No NCCT certificate found on record.' });
    }
    const worker = await dbGet('SELECT name, category, societyName FROM workers WHERE id = ?', [cert.workerId]);
    res.json({
      success: true,
      verified: cert.status === 'ACTIVE',
      certificate: {
        certificateNo: cert.certificateNo,
        workerName: worker?.name || 'Worker',
        category: worker?.category,
        societyName: worker?.societyName,
        level: cert.level,
        issuedAt: cert.issuedAt,
        validUntil: cert.validUntil,
        status: cert.status
      }
    });
  } catch (err) {
    next(err);
  }
});

router.post('/ncct/certificates', authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), async (req, res, next) => {
  try {
    const { workerId, certificateNo, level, issuedAt, validUntil } = req.body || {};
    if (!workerId || !certificateNo || !level || !issuedAt || !validUntil) {
      return res.status(400).json({ success: false, error: 'Missing required certificate fields.' });
    }
    const id = crypto.randomUUID();
    await dbRun(
      "INSERT INTO ncct_certificates (id, certificateNo, workerId, level, issuedAt, validUntil, status, issuedBy) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)",
      [id, certificateNo, workerId, level, issuedAt, validUntil, req.user.id]
    );
    res.status(201).json({ success: true, id, certificateNo });
  } catch (err) {
    next(err);
  }
});

// --- HEURISTIC DEMAND FORECAST (honestly labelled) ---
router.get('/ai/forecast', async (req, res, next) => {
  try {
    const locality = String(req.query.locality || 'All');
    const rows = await dbAll("SELECT category, createdAt FROM bookings WHERE status != 'Cancelled'");
    const countsByHour = new Array(24).fill(0);
    for (const r of rows) {
      const h = new Date(r.createdAt).getHours();
      if (Number.isInteger(h) && h >= 0 && h < 24) countsByHour[h] += 1;
    }
    const forecast = countsByHour.map((cnt, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      predictedDemand: Math.max(1, Math.round(cnt * 1.15 + (h >= 9 && h <= 18 ? 2 : 0))),
      baselineBookings: cnt
    }));
    res.json({
      success: true,
      locality,
      modelName: 'Heuristic demand estimate (demo)',
      accuracyLabel: 'Demo baseline — not a trained ML model',
      forecast
    });
  } catch (err) {
    next(err);
  }
});

// --- BHASHINI PROXY ---
router.get('/bhashini/status', (_req, res) => {
  const { isConfigured } = getBhashiniCredentials();
  res.json({ success: true, configured: isConfigured });
});

router.post('/bhashini/translate', authenticateToken, async (req, res, next) => {
  try {
    const result = await translateText(req.body || {});
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/bhashini/asr', authenticateToken, async (req, res, next) => {
  try {
    const result = await speechToText(req.body || {});
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/bhashini/tts', authenticateToken, async (req, res, next) => {
  try {
    const result = await textToSpeech(req.body || {});
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

export default router;
