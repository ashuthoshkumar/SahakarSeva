import crypto from 'crypto';
import express from 'express';
import { z } from 'zod';
import { dbAll, dbGet, dbRun } from '../db.js';
import { authenticateToken, requireRoles, optionalAuth, isGlobalAdmin } from '../middleware/auth.js';
import { validateBody } from '../validators/index.js';

const router = express.Router();

const createProposalSchema = z.object({
  title: z.string().trim().min(5).max(200),
  description: z.string().trim().min(10).max(2000),
  category: z.enum(['general', 'wage_policy', 'safety', 'governance']).default('general'),
  societyId: z.string().trim().optional(),
  quorumPct: z.coerce.number().min(5).max(100).default(30),
  passThresholdPct: z.coerce.number().min(50).max(100).default(60),
  durationDays: z.coerce.number().int().min(1).max(30).default(7)
}).strict();

const voteSchema = z.object({
  proposalId: z.string().trim().optional(),
  vote: z.union([z.boolean(), z.number().int().min(0).max(1), z.enum(['yes', 'no', 'for', 'against'])])
}).strict();

// Background job helper (does NOT run inside GET mutation path)
export async function closeExpiredProposals() {
  const now = new Date().toISOString();
  const active = await dbAll("SELECT * FROM sabha_proposals WHERE status = 'ACTIVE' AND closesAt IS NOT NULL AND closesAt <= ?", [now]);
  for (const p of active) {
    const verifiedMembersRow = p.societyId
      ? await dbGet("SELECT COUNT(*) as cnt FROM workers WHERE societyId = ? AND kycStatus LIKE '%Verified%'", [p.societyId])
      : await dbGet("SELECT COUNT(*) as cnt FROM workers WHERE kycStatus LIKE '%Verified%'");
    const totalMembers = Math.max(1, verifiedMembersRow?.cnt || 1);
    const votes = await dbAll('SELECT vote FROM sabha_votes WHERE proposalId = ?', [p.id]);
    const totalVotes = votes.length;
    const yesVotes = votes.filter((v) => v.vote === 1).length;
    const participationPct = (totalVotes / totalMembers) * 100;
    const yesPct = totalVotes > 0 ? (yesVotes / totalVotes) * 100 : 0;
    const quorum = Number(p.quorumPct) || 30;
    const threshold = Number(p.passThresholdPct) || 60;
    const newStatus = participationPct >= quorum && yesPct >= threshold ? 'PASSED' : 'REJECTED';
    await dbRun('UPDATE sabha_proposals SET status = ? WHERE id = ? AND status = \'ACTIVE\'', [newStatus, p.id]);
  }
}

// GET /api/sabha/proposals (read-only — never leaks other members' votes)
router.get(['/proposals', '/resolutions'], optionalAuth, async (req, res, next) => {
  try {
    const societyFilter = req.query.societyId || (req.user?.role === 'society_admin' ? req.user.societyId : null);
    const proposals = societyFilter
      ? await dbAll('SELECT * FROM sabha_proposals WHERE societyId = ? ORDER BY createdAt DESC', [societyFilter])
      : await dbAll('SELECT * FROM sabha_proposals ORDER BY createdAt DESC');

    const enriched = [];
    for (const p of proposals) {
      const counts = await dbGet(
        'SELECT COUNT(*) as total, COALESCE(SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END), 0) as yesVotes, COALESCE(SUM(CASE WHEN vote = 0 THEN 1 ELSE 0 END), 0) as noVotes FROM sabha_votes WHERE proposalId = ?',
        [p.id]
      );
      let myVote = null;
      if (req.user?.id) {
        const mine = await dbGet('SELECT vote FROM sabha_votes WHERE proposalId = ? AND voterId = ?', [p.id, req.user.id]);
        if (mine) myVote = mine.vote === 1 ? 'yes' : 'no';
      }
      const verifiedRow = p.societyId
        ? await dbGet("SELECT COUNT(*) as cnt FROM workers WHERE societyId = ? AND kycStatus LIKE '%Verified%'", [p.societyId])
        : await dbGet("SELECT COUNT(*) as cnt FROM workers WHERE kycStatus LIKE '%Verified%'");
      const eligibleMembers = Math.max(1, verifiedRow?.cnt || 1);
      const totalVotes = counts?.total || 0;
      const yesVotes = counts?.yesVotes || 0;
      const noVotes = counts?.noVotes || 0;

      enriched.push({
        id: p.id,
        societyId: p.societyId,
        title: p.title,
        description: p.description,
        category: p.category,
        proposedByName: p.proposedByName,
        status: p.status,
        quorumPct: Number(p.quorumPct) || 30,
        passThresholdPct: Number(p.passThresholdPct) || 60,
        participationPct: Number(((totalVotes / eligibleMembers) * 100).toFixed(1)),
        eligibleMembers,
        yesVotes,
        noVotes,
        totalVotes,
        closesAt: p.closesAt,
        createdAt: p.createdAt,
        myVote
      });
    }

    res.json({ success: true, count: enriched.length, proposals: enriched });
  } catch (err) {
    next(err);
  }
});

// POST /api/sabha/proposals — Admins scoped to their societyId
router.post(['/proposals', '/resolutions'], authenticateToken, requireRoles('society_admin', 'federation_admin', 'super_admin'), validateBody(createProposalSchema), async (req, res, next) => {
  try {
    const data = req.validatedBody;
    const societyId = isGlobalAdmin(req.user.role)
      ? (data.societyId || req.user.societyId || null)
      : req.user.societyId;
    if (!societyId) {
      return res.status(400).json({ success: false, error: 'societyId is required for a proposal.' });
    }
    const id = crypto.randomUUID();
    const now = new Date();
    const closesAt = new Date(now.getTime() + data.durationDays * 24 * 60 * 60 * 1000).toISOString();

    await dbRun(
      `INSERT INTO sabha_proposals (id, societyId, title, description, category, proposedBy, proposedByName, status, quorumPct, passThresholdPct, closesAt, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`,
      [id, societyId, data.title, data.description, data.category, req.user.id, req.user.name, data.quorumPct, data.passThresholdPct, closesAt, now.toISOString()]
    );

    res.status(201).json({ success: true, proposalId: id, closesAt });
  } catch (err) {
    next(err);
  }
});

// POST /api/sabha/vote — Only KYC-verified workers of that society and society admins
router.post(['/vote', '/resolutions/:id/vote'], authenticateToken, validateBody(voteSchema), async (req, res, next) => {
  try {
    const proposalId = req.params.id || req.validatedBody.proposalId;
    if (!proposalId) return res.status(400).json({ success: false, error: 'proposalId is required.' });

    const proposal = await dbGet('SELECT * FROM sabha_proposals WHERE id = ?', [proposalId]);
    if (!proposal) return res.status(404).json({ success: false, error: 'Proposal not found.' });
    if (proposal.status !== 'ACTIVE') {
      return res.status(409).json({ success: false, error: 'Voting is closed for this proposal.' });
    }
    if (proposal.closesAt && new Date(proposal.closesAt).getTime() <= Date.now()) {
      return res.status(409).json({ success: false, error: 'Voting window has expired.' });
    }

    const isVerifiedWorker = req.user.role === 'worker' && req.user.kycVerified;
    const isSocAdmin = req.user.role === 'society_admin' && (!proposal.societyId || req.user.societyId === proposal.societyId);
    if (!isVerifiedWorker && !isSocAdmin) {
      return res.status(403).json({ success: false, error: 'Only KYC-verified society members and society admins may vote.' });
    }
    if (isVerifiedWorker && proposal.societyId && req.user.societyId !== proposal.societyId) {
      return res.status(403).json({ success: false, error: 'Forbidden: proposal belongs to a different society.' });
    }

    const raw = req.validatedBody.vote;
    const voteVal = (raw === true || raw === 1 || raw === 'yes' || raw === 'for') ? 1 : 0;

    const existing = await dbGet('SELECT id FROM sabha_votes WHERE proposalId = ? AND voterId = ?', [proposalId, req.user.id]);
    if (existing) {
      await dbRun('UPDATE sabha_votes SET vote = ?, createdAt = ? WHERE id = ?', [voteVal, new Date().toISOString(), existing.id]);
    } else {
      await dbRun('INSERT INTO sabha_votes (id, proposalId, voterId, vote, createdAt) VALUES (?, ?, ?, ?, ?)', [
        crypto.randomUUID(), proposalId, req.user.id, voteVal, new Date().toISOString()
      ]);
    }

    res.json({ success: true, myVote: voteVal === 1 ? 'yes' : 'no', message: 'Vote recorded.' });
  } catch (err) {
    next(err);
  }
});

export default router;
