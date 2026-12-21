export const name = '002_security_integrity_tables';

async function ensureColumn(dbAll, dbRun, table, column, definition) {
  const cols = await dbAll(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) {
    await dbRun(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function up({ dbAll, dbRun }) {
  // Upgrade existing tables created by older releases (checked cleanly via PRAGMA table_info)
  await ensureColumn(dbAll, dbRun, 'users', 'phoneDigits', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'users', 'aadhaarMasked', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'users', 'aadhaarHash', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'users', 'workerId', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'users', 'sosPinHash', 'TEXT');

  await ensureColumn(dbAll, dbRun, 'bookings', 'customerId', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'bookings', 'workerPhoto', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'bookings', 'societyName', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'bookings', 'hours', 'REAL DEFAULT 2');
  await ensureColumn(dbAll, dbRun, 'bookings', 'workApproved', 'INTEGER DEFAULT 0');
  await ensureColumn(dbAll, dbRun, 'bookings', 'baseWagePaise', 'INTEGER');
  await ensureColumn(dbAll, dbRun, 'bookings', 'welfarePaise', 'INTEGER');
  await ensureColumn(dbAll, dbRun, 'bookings', 'insurancePaise', 'INTEGER');
  await ensureColumn(dbAll, dbRun, 'bookings', 'platformFeePaise', 'INTEGER');
  await ensureColumn(dbAll, dbRun, 'bookings', 'totalPaise', 'INTEGER');
  await ensureColumn(dbAll, dbRun, 'bookings', 'workerNetPaise', 'INTEGER');
  await ensureColumn(dbAll, dbRun, 'bookings', 'cancelReason', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'bookings', 'paidAt', 'TEXT');

  await ensureColumn(dbAll, dbRun, 'samuhik_tenders', 'societyId', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'sabha_proposals', 'societyId', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'sabha_proposals', 'quorumPct', 'REAL DEFAULT 30');
  await ensureColumn(dbAll, dbRun, 'sabha_proposals', 'passThresholdPct', 'REAL DEFAULT 60');
  await ensureColumn(dbAll, dbRun, 'sabha_proposals', 'closesAt', 'TEXT');

  await ensureColumn(dbAll, dbRun, 'emergency_alerts', 'societyId', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'emergency_alerts', 'lat', 'REAL');
  await ensureColumn(dbAll, dbRun, 'emergency_alerts', 'lng', 'REAL');
  await ensureColumn(dbAll, dbRun, 'emergency_alerts', 'resolvedBy', 'TEXT');

  await ensureColumn(dbAll, dbRun, 'material_vouchers', 'issuedBy', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'material_vouchers', 'bookingId', 'TEXT');

  await ensureColumn(dbAll, dbRun, 'welfare_claims', 'adminNote', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'welfare_claims', 'reviewedBy', 'TEXT');
  await ensureColumn(dbAll, dbRun, 'welfare_claims', 'reviewedAt', 'TEXT');

  // Unique index on normalized phoneDigits
  await dbRun('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phoneDigits ON users(phoneDigits) WHERE phoneDigits IS NOT NULL');

  // Sessions (refresh tokens stored hashed)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      refreshTokenHash TEXT UNIQUE NOT NULL,
      expiresAt TEXT NOT NULL,
      revokedAt TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(id)
    );
  `);

  // OTP challenges (hashed with expiry and attempt count)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      phoneDigits TEXT NOT NULL,
      codeHash TEXT NOT NULL,
      attempts INTEGER DEFAULT 0,
      maxAttempts INTEGER DEFAULT 5,
      verified INTEGER DEFAULT 0,
      expiresAt TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
  `);

  // Payments (Razorpay / Demo provider records + idempotent webhook tracking)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      bookingId TEXT NOT NULL,
      orderId TEXT UNIQUE NOT NULL,
      paymentId TEXT UNIQUE,
      provider TEXT NOT NULL,
      amountPaise INTEGER NOT NULL,
      currency TEXT DEFAULT 'INR',
      status TEXT NOT NULL,
      signature TEXT,
      webhookEventId TEXT UNIQUE,
      createdAt TEXT NOT NULL,
      verifiedAt TEXT,
      FOREIGN KEY (bookingId) REFERENCES bookings(id)
    );
  `);

  // SOS location trail
  await dbRun(`
    CREATE TABLE IF NOT EXISTS sos_events (
      id TEXT PRIMARY KEY,
      alertId TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      recordedAt TEXT NOT NULL,
      FOREIGN KEY (alertId) REFERENCES emergency_alerts(id)
    );
  `);

  // Persisted Ratings (one per booking)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY,
      bookingId TEXT UNIQUE NOT NULL,
      workerId TEXT NOT NULL,
      customerId TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      comment TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (bookingId) REFERENCES bookings(id),
      FOREIGN KEY (workerId) REFERENCES workers(id),
      FOREIGN KEY (customerId) REFERENCES users(id)
    );
  `);

  // Persisted Complaints
  await dbRun(`
    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      bookingId TEXT,
      societyId TEXT,
      reporterId TEXT NOT NULL,
      reporterRole TEXT NOT NULL,
      reporterName TEXT NOT NULL,
      workerId TEXT,
      category TEXT NOT NULL,
      priority TEXT DEFAULT 'Medium',
      status TEXT DEFAULT 'Open',
      summary TEXT NOT NULL,
      response TEXT,
      resolvedBy TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT
    );
  `);

  // Welfare Ledger (credited per paid booking)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS welfare_ledger (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      bookingId TEXT UNIQUE,
      welfarePaise INTEGER NOT NULL,
      insurancePaise INTEGER NOT NULL,
      baseWagePaise INTEGER NOT NULL,
      type TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (workerId) REFERENCES workers(id)
    );
  `);

  // Tender Bids (UNIQUE per tender + lead worker)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS tender_bids (
      id TEXT PRIMARY KEY,
      tenderId TEXT NOT NULL,
      squadName TEXT NOT NULL,
      memberIds TEXT NOT NULL,
      leadWorkerId TEXT NOT NULL,
      price REAL NOT NULL,
      status TEXT DEFAULT 'SUBMITTED',
      createdAt TEXT NOT NULL,
      UNIQUE(tenderId, leadWorkerId),
      FOREIGN KEY (tenderId) REFERENCES samuhik_tenders(id)
    );
  `);

  // NCCT Certificates (admin-populated)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS ncct_certificates (
      id TEXT PRIMARY KEY,
      certificateNo TEXT UNIQUE NOT NULL,
      workerId TEXT NOT NULL,
      level TEXT NOT NULL,
      issuedAt TEXT NOT NULL,
      validUntil TEXT NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      issuedBy TEXT,
      FOREIGN KEY (workerId) REFERENCES workers(id)
    );
  `);

  // Immutable Wage Ledger (Nyaya Pramaan)
  await dbRun(`
    CREATE TABLE IF NOT EXISTS wage_ledger (
      blockIndex INTEGER PRIMARY KEY,
      bookingId TEXT UNIQUE NOT NULL,
      workerId TEXT NOT NULL,
      amountPaise INTEGER NOT NULL,
      timestamp TEXT NOT NULL,
      prevHash TEXT NOT NULL,
      hash TEXT NOT NULL
    );
  `);

  // Database triggers forbidding UPDATE and DELETE on wage_ledger
  await dbRun(`
    CREATE TRIGGER IF NOT EXISTS trg_wage_ledger_no_update
    BEFORE UPDATE ON wage_ledger
    BEGIN
      SELECT RAISE(ABORT, 'wage_ledger is append-only: UPDATE forbidden');
    END;
  `);

  await dbRun(`
    CREATE TRIGGER IF NOT EXISTS trg_wage_ledger_no_delete
    BEFORE DELETE ON wage_ledger
    BEGIN
      SELECT RAISE(ABORT, 'wage_ledger is append-only: DELETE forbidden');
    END;
  `);
}
