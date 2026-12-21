import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sahakar-test-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.JWT_SECRET = 'test_secret_at_least_32_characters_long_123456';
process.env.SEED_DEMO_DATA = 'true';
process.env.SMS_PROVIDER = 'none';

const { initDB, dbRun, dbGet } = await import('../server/db.js');
const { createApp } = await import('../server/app.js');

const app = createApp();

let custToken, cust2Token, wrkToken, wrk2Token, socToken, fedToken, supToken;
let wrk1Id, wrk2Id;
let bookingId;

beforeAll(async () => {
  await initDB();

  const login = async (email, password) => {
    const res = await request(app).post('/api/auth/login').send({ loginInput: email, password });
    expect(res.status).toBe(200);
    return res.body;
  };

  const c1 = await login('customer@sahakar.in', 'password123');
  custToken = c1.token;

  const w1 = await login('worker@sahakar.in', 'password123');
  wrkToken = w1.token;
  wrk1Id = w1.user.workerId;

  const soc = await login('society@sahakar.in', 'admin123');
  socToken = soc.token;

  const fed = await login('federation@sahakar.in', 'admin123');
  fedToken = fed.token;

  const sup = await login('superadmin@sahakar.in', 'admin123');
  supToken = sup.token;

  // Register a second customer & second worker for IDOR tests
  const c2Res = await request(app).post('/api/auth/register').send({
    name: 'Second Customer',
    phone: '9876500002',
    email: 'customer2@example.com',
    password: 'Password@123',
    role: 'customer'
  });
  expect(c2Res.status).toBe(201);
  cust2Token = c2Res.body.token;

  const w2Res = await request(app).post('/api/auth/register').send({
    name: 'Second Worker',
    phone: '9876500003',
    email: 'worker2@example.com',
    password: 'Password@123',
    role: 'worker',
    aadhaarNo: '234567890123',
    societyId: 'soc_delhi_1',
    category: 'plumber',
    hourlyRate: 360,
    sosPin: '5678'
  });
  expect(w2Res.status).toBe(201);
  wrk2Token = w2Res.body.token;
  wrk2Id = w2Res.body.user.workerId;

  // Verify newly registered worker ALWAYS starts as Pending Verification (client KYC ignored)
  const w2Public = await request(app).get(`/api/workers/${wrk2Id}`);
  expect(w2Public.status).toBe(200);
  expect(w2Public.body.worker.kycStatus).toBe('Pending Verification');
  // Public endpoint must NEVER leak phone or Aadhaar
  expect(w2Public.body.worker.phone).toBeUndefined();
  expect(w2Public.body.worker.aadhaarNo).toBeUndefined();
  expect(w2Public.body.worker.ayushmanCard).toBeUndefined();
});

afterAll(() => {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // ignore Windows open handle cleanup errors
  }
});

describe('Authentication & Public Registration', () => {
  it('blocks admin self-registration', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'Evil Admin',
      phone: '9876500099',
      email: 'evil@example.com',
      password: 'Password@123',
      role: 'super_admin'
    });
    expect(res.status).toBe(400);
  });

  it('returns 501 for OTP endpoints when SMS provider is none', async () => {
    const res = await request(app).post('/api/auth/verify-otp').send({ phone: '9876500001', otp: '123456' });
    expect(res.status).toBe(501);
  });

  it('supports refresh token rotation & logout revoke', async () => {
    const loginRes = await request(app).post('/api/auth/login').send({ loginInput: 'customer@sahakar.in', password: 'password123' });
    expect(loginRes.status).toBe(200);
    const { refreshToken } = loginRes.body;

    const refRes = await request(app).post('/api/auth/refresh').send({ refreshToken });
    expect(refRes.status).toBe(200);
    expect(refRes.body.token).toBeTruthy();

    await request(app).post('/api/auth/logout').send({ refreshToken });
    const afterLogout = await request(app).post('/api/auth/refresh').send({ refreshToken });
    expect(afterLogout.status).toBe(401);
  });
});

describe('Authorization Matrix, IDOR & Booking State Machine', () => {
  it('creates booking with server-derived pricing and enforces workflow', async () => {
    const res = await request(app)
      .post('/api/bookings')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        workerId: wrk1Id,
        address: 'Block A, Connaught Place, New Delhi',
        hours: 2
      });
    expect(res.status).toBe(201);
    bookingId = res.body.booking.id;
    expect(res.body.booking.baseWagePaise).toBe(70000);
    expect(res.body.booking.totalPaise).toBe(77000);
  });

  it('blocks wrong worker from accepting another worker booking (403)', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/accept`)
      .set('Authorization', `Bearer ${wrk2Token}`);
    expect(res.status).toBe(403);
  });

  it('allows assigned worker to accept', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/accept`)
      .set('Authorization', `Bearer ${wrkToken}`);
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe('Accepted');
  });

  it('blocks customer from approving before photo upload (409)', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/approve`)
      .set('Authorization', `Bearer ${custToken}`);
    expect(res.status).toBe(409);
  });

  it('allows assigned worker to upload completion photo', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/photo`)
      .set('Authorization', `Bearer ${wrkToken}`)
      .send({ photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' });
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe('Work Completed - Awaiting Approval');
  });

  it('blocks worker from approving own work (403)', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/approve`)
      .set('Authorization', `Bearer ${wrkToken}`);
    expect(res.status).toBe(403);
  });

  it('blocks customer from jumping straight to Paid via PATCH (403)', async () => {
    const res = await request(app)
      .patch(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ status: 'Confirmed & Paid' });
    expect(res.status).toBe(403);
  });

  it('allows booking customer to approve work', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/approve`)
      .set('Authorization', `Bearer ${custToken}`);
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe('Approved - Ready for Payment');
  });

  it('blocks another customer from creating payment order (403)', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/payment-order`)
      .set('Authorization', `Bearer ${cust2Token}`);
    expect(res.status).toBe(403);
  });

  it('blocks worker from toggling another worker duty status (403)', async () => {
    const res = await request(app)
      .patch(`/api/workers/${wrk1Id}/duty`)
      .set('Authorization', `Bearer ${wrk2Token}`)
      .send({ onDuty: false });
    expect(res.status).toBe(403);
  });

  it('ignores userId query param on /api/worker/my-stats for non-admins', async () => {
    const res = await request(app)
      .get(`/api/worker/my-stats?workerId=${wrk1Id}`)
      .set('Authorization', `Bearer ${wrk2Token}`);
    expect(res.status).toBe(200);
    expect(res.body.workerId).toBe(wrk2Id);
  });

  it('blocks legacy direct POST /api/bookings/:id/pay (410)', async () => {
    const res = await request(app)
      .post(`/api/bookings/${bookingId}/pay`)
      .set('Authorization', `Bearer ${custToken}`);
    expect(res.status).toBe(410);
  });
});

describe('Payment Verification, Rating, Welfare & Tamper-Evident Ledger', () => {
  it('rejects invalid payment signature and succeeds with valid signature', async () => {
    const orderRes = await request(app)
      .post(`/api/bookings/${bookingId}/payment-order`)
      .set('Authorization', `Bearer ${custToken}`);
    expect(orderRes.status).toBe(200);
    const { orderId, demoPaymentId, demoSignature } = orderRes.body.order;

    const bad = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId, paymentId: demoPaymentId, signature: 'bad_sig' });
    expect(bad.status).toBe(400);

    const good = await request(app)
      .post('/api/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId, paymentId: demoPaymentId, signature: demoSignature });
    expect(good.status).toBe(200);
    expect(good.body.booking.status).toBe('Confirmed & Paid');
    expect(good.body.ledgerBlock.blockIndex).toBe(1);
  });

  it('allows customer to rate once and blocks duplicate rating', async () => {
    const r1 = await request(app)
      .post(`/api/bookings/${bookingId}/rating`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ rating: 5, comment: 'Clean and punctual!' });
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post(`/api/bookings/${bookingId}/rating`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ rating: 4 });
    expect(r2.status).toBe(409);
  });

  it('computes welfare passbook from real ledger (zero for new worker)', async () => {
    const res = await request(app)
      .get('/api/welfare/passbook')
      .set('Authorization', `Bearer ${wrk2Token}`);
    expect(res.status).toBe(200);
    expect(res.body.passbook.totalWelfareAccrued).toBe(0);
    expect(res.body.passbook.totalWagesEarned).toBe(0);
  });

  it('verifies Nyaya Pramaan chain and forbids UPDATE/DELETE via SQLite trigger', async () => {
    const chainRes = await request(app).get('/api/nyaya/chain');
    expect(chainRes.status).toBe(200);
    expect(chainRes.body.valid).toBe(true);
    expect(chainRes.body.chainLength).toBe(2);

    const verifyRes = await request(app).get(`/api/nyaya/verify/${bookingId}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);
    expect(verifyRes.body.proof.previousHash).toBeTruthy();

    await expect(dbRun('UPDATE wage_ledger SET amountPaise = 1 WHERE blockIndex = 1')).rejects.toThrow(/append-only/);
    await expect(dbRun('DELETE FROM wage_ledger WHERE blockIndex = 1')).rejects.toThrow(/append-only/);
  });
});

describe('SOS, Sabha Voting, Complaints & Vouchers', () => {
  it('allows worker to raise SOS, rejects wrong PIN, resolves with own PIN', async () => {
    const sosRes = await request(app)
      .post('/api/sos')
      .set('Authorization', `Bearer ${wrk2Token}`)
      .send({ incidentType: 'Safety', location: 'Site B', lat: 28.61, lng: 77.21 });
    expect(sosRes.status).toBe(201);
    const alertId = sosRes.body.alertId;

    const badPin = await request(app)
      .post(`/api/sos/${alertId}/resolve`)
      .set('Authorization', `Bearer ${wrk2Token}`)
      .send({ pin: '0000' });
    expect(badPin.status).toBe(403);

    const okPin = await request(app)
      .post(`/api/sos/${alertId}/resolve`)
      .set('Authorization', `Bearer ${wrk2Token}`)
      .send({ pin: '5678' });
    expect(okPin.status).toBe(200);
  });

  it('blocks unverified worker from voting in Sahakari Sabha', async () => {
    const res = await request(app)
      .post('/api/sabha/vote')
      .set('Authorization', `Bearer ${wrk2Token}`)
      .send({ proposalId: 'proposal_seed_1', vote: 'yes' });
    expect(res.status).toBe(403);
  });

  it('allows verified worker to vote and blocks workers from issuing vouchers', async () => {
    const voteRes = await request(app)
      .post('/api/sabha/vote')
      .set('Authorization', `Bearer ${wrkToken}`)
      .send({ proposalId: 'proposal_seed_1', vote: 'yes' });
    expect(voteRes.status).toBe(200);
    expect(voteRes.body.myVote).toBe('yes');

    const badVoucher = await request(app)
      .post('/api/vouchers/issue')
      .set('Authorization', `Bearer ${wrkToken}`)
      .send({ workerId: wrk1Id, items: [{ name: 'Pipe', price: 200 }] });
    expect(badVoucher.status).toBe(403);

    const okVoucher = await request(app)
      .post('/api/vouchers/issue')
      .set('Authorization', `Bearer ${socToken}`)
      .send({ workerId: wrk1Id, items: [{ name: 'Pipe', price: 200 }] });
    expect(okVoucher.status).toBe(201);
    expect(okVoucher.body.voucher.amount).toBe(200);
  });

  it('persists complaints and allows society admin to resolve', async () => {
    const cRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ bookingId, workerId: wrk1Id, category: 'Work Quality', priority: 'Medium', summary: 'Follow-up check requested.' });
    expect(cRes.status).toBe(201);
    const cmpId = cRes.body.complaint.id;

    const rRes = await request(app)
      .post(`/api/complaints/${cmpId}/resolve`)
      .set('Authorization', `Bearer ${socToken}`)
      .send({ status: 'Resolved', response: 'Inspected and verified.' });
    expect(rRes.status).toBe(200);
    expect(rRes.body.complaint.status).toBe('Resolved');
  });

  it('confirms dbRow count sanity for federation & superadmin metrics', async () => {
    const f = await request(app).get('/api/federation/stats').set('Authorization', `Bearer ${fedToken}`);
    expect(f.status).toBe(200);
    const s = await request(app).get('/api/admin/state-metrics').set('Authorization', `Bearer ${supToken}`);
    expect(s.status).toBe(200);
    const forecast = await request(app).get('/api/ai/forecast');
    expect(forecast.status).toBe(200);
    expect(forecast.body.modelName).toBe('Heuristic demand estimate (demo)');
    const wRow = await dbGet('SELECT rating, reviewsCount FROM workers WHERE id = ?', [wrk1Id]);
    expect(wRow.reviewsCount).toBe(1);
    expect(wRow.rating).toBe(5);
  });
});
