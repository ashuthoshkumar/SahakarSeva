export const name = '001_initial_schema';

export async function up({ dbRun }) {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      phoneDigits TEXT,
      email TEXT UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL,
      aadhaarNo TEXT,
      aadhaarMasked TEXT,
      aadhaarHash TEXT,
      societyId TEXT,
      workerId TEXT,
      sosPinHash TEXT,
      kycVerified INTEGER DEFAULT 0,
      createdAt TEXT NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS societies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      registrationNo TEXT NOT NULL,
      federation TEXT NOT NULL,
      location TEXT NOT NULL,
      memberWorkers INTEGER DEFAULT 0,
      wageFloor REAL DEFAULT 350,
      welfareFundBalance TEXT DEFAULT '₹ 0',
      complianceScore INTEGER DEFAULT 100,
      status TEXT DEFAULT 'Verified NCCT Partner'
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      photo TEXT,
      category TEXT NOT NULL,
      societyId TEXT NOT NULL,
      societyName TEXT NOT NULL,
      rating REAL DEFAULT 5.0,
      reviewsCount INTEGER DEFAULT 0,
      jobsCompleted INTEGER DEFAULT 0,
      experienceYears INTEGER DEFAULT 1,
      hourlyRate REAL NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      ncctLevel TEXT NOT NULL,
      kycStatus TEXT DEFAULT 'Pending Verification',
      policeVerification TEXT DEFAULT 'Pending Verification',
      ayushmanCard TEXT,
      pfAccountNumber TEXT,
      onDuty INTEGER DEFAULT 1,
      skills TEXT NOT NULL,
      phone TEXT NOT NULL,
      FOREIGN KEY (societyId) REFERENCES societies(id)
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      customerId TEXT,
      workerId TEXT,
      workerName TEXT NOT NULL,
      workerPhone TEXT NOT NULL,
      workerPhoto TEXT,
      societyName TEXT,
      category TEXT NOT NULL,
      customerName TEXT NOT NULL,
      customerPhone TEXT NOT NULL,
      address TEXT NOT NULL,
      scheduledTime TEXT NOT NULL,
      status TEXT DEFAULT 'Pending',
      isEmergency INTEGER DEFAULT 0,
      hours REAL DEFAULT 2,
      baseWage REAL NOT NULL,
      welfareContribution REAL NOT NULL,
      healthInsurance REAL NOT NULL,
      platformFee REAL NOT NULL,
      totalAmount REAL NOT NULL,
      baseWagePaise INTEGER,
      welfarePaise INTEGER,
      insurancePaise INTEGER,
      platformFeePaise INTEGER,
      totalPaise INTEGER,
      workerNetPaise INTEGER,
      customerLat REAL,
      customerLng REAL,
      workerLat REAL,
      workerLng REAL,
      completionPhoto TEXT,
      workApproved INTEGER DEFAULT 0,
      cancelReason TEXT,
      paidAt TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (workerId) REFERENCES workers(id)
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS samuhik_tenders (
      id TEXT PRIMARY KEY,
      rwaName TEXT NOT NULL,
      title TEXT NOT NULL,
      titleHi TEXT,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      unitsCount INTEGER NOT NULL,
      workersNeeded INTEGER NOT NULL,
      budgetEscrow REAL NOT NULL,
      location TEXT NOT NULL,
      scheduledDates TEXT NOT NULL,
      status TEXT DEFAULT 'OPEN_FOR_BIDS',
      awardedSquadName TEXT,
      societyId TEXT,
      bidsCount INTEGER DEFAULT 0,
      createdAt TEXT NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS sabha_proposals (
      id TEXT PRIMARY KEY,
      societyId TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      proposedBy TEXT,
      proposedByName TEXT,
      status TEXT DEFAULT 'ACTIVE',
      quorumPct REAL DEFAULT 30,
      passThresholdPct REAL DEFAULT 60,
      closesAt TEXT,
      createdAt TEXT NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS sabha_votes (
      id TEXT PRIMARY KEY,
      proposalId TEXT NOT NULL,
      voterId TEXT NOT NULL,
      vote INTEGER NOT NULL,
      createdAt TEXT NOT NULL,
      UNIQUE(proposalId, voterId),
      FOREIGN KEY (proposalId) REFERENCES sabha_proposals(id)
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS tools (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      nameHi TEXT,
      category TEXT NOT NULL,
      trade TEXT NOT NULL,
      pacsRatePerDay REAL NOT NULL,
      commercialRentPerDay REAL NOT NULL,
      specs TEXT NOT NULL,
      availableCount INTEGER NOT NULL,
      depotLocation TEXT NOT NULL,
      condition TEXT NOT NULL,
      image TEXT NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS tool_rentals (
      id TEXT PRIMARY KEY,
      toolId TEXT NOT NULL,
      toolName TEXT NOT NULL,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      depotLocation TEXT NOT NULL,
      days INTEGER NOT NULL,
      totalCost REAL NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      qrPassId TEXT NOT NULL,
      rentedAt TEXT NOT NULL,
      FOREIGN KEY (toolId) REFERENCES tools(id)
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS emergency_alerts (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      workerPhone TEXT NOT NULL,
      societyId TEXT,
      incidentType TEXT NOT NULL,
      location TEXT NOT NULL,
      lat REAL,
      lng REAL,
      status TEXT DEFAULT 'RESPONDING',
      dispatchedAt TEXT NOT NULL,
      resolvedAt TEXT,
      resolvedBy TEXT
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS material_vouchers (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      merchantName TEXT NOT NULL,
      merchantUpi TEXT NOT NULL,
      items TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      issuedBy TEXT,
      bookingId TEXT,
      issuedAt TEXT NOT NULL,
      expiresAt TEXT NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS ncct_courses (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      institute TEXT NOT NULL,
      duration TEXT NOT NULL,
      dates TEXT NOT NULL,
      wageBoost TEXT NOT NULL,
      badge TEXT NOT NULL,
      badgeColor TEXT NOT NULL,
      desc TEXT NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS ncct_enrollments (
      id TEXT PRIMARY KEY,
      courseId TEXT NOT NULL,
      courseTitle TEXT NOT NULL,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      status TEXT DEFAULT 'CONFIRMED',
      enrolledAt TEXT NOT NULL,
      FOREIGN KEY (courseId) REFERENCES ncct_courses(id)
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS welfare_claims (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      claimType TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT,
      status TEXT DEFAULT 'PENDING_REVIEW',
      adminNote TEXT,
      reviewedBy TEXT,
      reviewedAt TEXT,
      submittedAt TEXT NOT NULL
    );
  `);
}
