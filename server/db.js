import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, 'sahakar_seva.db');

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error connecting to SQLite database:', err.message);
  } else {
    console.log('Connected to persistent SQLite database at:', dbPath);
    db.serialize(() => {
      db.run('PRAGMA foreign_keys = ON;');
      db.run('PRAGMA journal_mode = WAL;');
      db.run('PRAGMA busy_timeout = 5000;');
      db.run('PRAGMA synchronous = NORMAL;');
    });
  }
});

// Helper wrapper for async database queries
export const dbRun = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
};

export const dbAll = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

export const dbGet = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

// Database Schema Initialization & Seeding
export const initDB = async () => {
  // Users Authentication Table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE,
      password TEXT NOT NULL,
      role TEXT NOT NULL,
      aadhaarNo TEXT,
      societyId TEXT,
      kycVerified INTEGER DEFAULT 0,
      createdAt TEXT NOT NULL
    );
  `);

  // Societies Table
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

  // Workers Table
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
      policeVerification TEXT DEFAULT 'Clear',
      ayushmanCard TEXT,
      pfAccountNumber TEXT,
      onDuty INTEGER DEFAULT 1,
      skills TEXT NOT NULL,
      phone TEXT NOT NULL,
      FOREIGN KEY (societyId) REFERENCES societies(id)
    );
  `);

  // Bookings Table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      workerPhone TEXT NOT NULL,
      category TEXT NOT NULL,
      customerName TEXT NOT NULL,
      customerPhone TEXT NOT NULL,
      address TEXT NOT NULL,
      scheduledTime TEXT NOT NULL,
      status TEXT DEFAULT 'Pending Payment',
      isEmergency INTEGER DEFAULT 0,
      baseWage REAL NOT NULL,
      welfareContribution REAL NOT NULL,
      healthInsurance REAL NOT NULL,
      platformFee REAL NOT NULL,
      totalAmount REAL NOT NULL,
      customerLat REAL,
      customerLng REAL,
      workerLat REAL,
      workerLng REAL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (workerId) REFERENCES workers(id)
    );
  `);

  // Safe migrations for coordinates in case existing table was created earlier
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN customerLat REAL');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN customerLng REAL');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN workerLat REAL');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN workerLng REAL');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN completionPhoto TEXT');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN workerPhoto TEXT');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN societyName TEXT');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN hours REAL DEFAULT 2');
  } catch (e) {}
  try {
    await dbRun('ALTER TABLE bookings ADD COLUMN workApproved INTEGER DEFAULT 0');
  } catch (e) {}

  // Seed Demo Users (Customer, Worker, Society Admin, Federation Admin, Super Admin)
  const demoUsers = [
    ['usr_cust_1', 'Priya Sharma (Demo Customer)', '+91 98765 00001', 'customer@sahakar.in', 'password123', 'customer', '998877665544', null, 1, '2026-08-01 10:00'],
    ['usr_wrk_1', 'Ramesh Sharma (Demo Worker)', '+91 98765 43210', 'worker@sahakar.in', 'password123', 'worker', '887766554433', 'soc_delhi_1', 1, '2026-08-01 10:00'],
    ['usr_soc_1', 'Delhi Coop Admin', '+91 98000 11122', 'society@sahakar.in', 'admin123', 'society_admin', null, 'soc_delhi_1', 1, '2026-08-01 10:00'],
    ['usr_fed_1', 'Northern Federation Officer', '+91 98000 33344', 'federation@sahakar.in', 'admin123', 'federation_admin', null, null, 1, '2026-08-01 10:00'],
    ['usr_sup_1', 'NCCT National Director', '+91 98000 55566', 'superadmin@sahakar.in', 'admin123', 'super_admin', null, null, 1, '2026-08-01 10:00']
  ];

  for (const u of demoUsers) {
    const exists = await dbGet('SELECT id, password FROM users WHERE email = ?', [u[3]]);
    if (!exists) {
      const hashedPass = bcrypt.hashSync(u[4], 10);
      const row = [...u];
      row[4] = hashedPass;
      await dbRun(`
        INSERT INTO users (id, name, phone, email, password, role, aadhaarNo, societyId, kycVerified, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, row);
    } else if (exists.password && !exists.password.startsWith('$2')) {
      // Upgrade legacy plaintext seeded passwords to bcrypt hashes
      const hashedPass = bcrypt.hashSync(exists.password, 10);
      await dbRun('UPDATE users SET password = ? WHERE id = ?', [hashedPass, exists.id]);
    }
  }

  // Seed Initial Verified NCCT Cooperative Workers if workers table is empty
  const workerCount = await dbGet('SELECT COUNT(*) as count FROM workers');
  if (workerCount.count === 0) {
    console.log('Seeding NCCT certified cooperative workers into SQLite...');
    const seedWorkers = [
      ['wrk_101', 'Ramesh Sharma', 'https://images.unsplash.com/photo-1540569014015-19a7be504e3a?auto=format&fit=crop&q=80&w=250', 'electrician', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.9, 142, 310, 8, 350, 28.6139, 77.2090, 'Level 3 Master Craftsman', 'Aadhaar Verified', 'Clear (Verified by Delhi Police)', 'AB-8829-1029-4411', 'DL/CPM/88219/101', 1, JSON.stringify(['MCB Wiring', 'Inverter Repair', 'Smart Switches', 'Industrial Solar Panels']), '+91 98765 43210'],
      ['wrk_102', 'Sunita Devi', 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=250', 'caregiver', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.95, 98, 215, 6, 320, 28.6250, 77.2180, 'Level 2 Certified Nursing Assistant', 'Aadhaar Verified', 'Clear', 'AB-4410-9921-1029', 'DL/CPM/88219/102', 1, JSON.stringify(['Elderly Care', 'Blood Pressure & Sugar Monitor', 'Physiotherapy Assist', 'Post-Op Care']), '+91 98111 22334'],
      ['wrk_103', 'Vikram Singh', 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&q=80&w=250', 'plumber', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.8, 110, 190, 7, 350, 28.6080, 77.2300, 'Level 2 Hydro Technician', 'Aadhaar Verified', 'Clear', 'AB-7711-3092-8812', 'DL/CPM/88219/103', 1, JSON.stringify(['High Pressure Leak Fix', 'CPVC Fitting', 'Geyser Installation', 'Motor Pump Overhaul']), '+91 97123 45678'],
      ['wrk_104', 'Mohammed Mansoor', 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&q=80&w=250', 'carpenter', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.85, 76, 145, 9, 380, 28.6300, 77.2000, 'Level 3 Wood Craftsman', 'Aadhaar Verified', 'Clear', 'AB-5590-1120-7733', 'DL/CPM/88219/104', 1, JSON.stringify(['Modular Kitchen Repair', 'Custom Shelving', 'Door Frame Realignment', 'Furniture Polishing']), '+91 99887 76655'],
      ['wrk_105', 'Pooja Patil', 'https://images.unsplash.com/photo-1580489944761-15a19d654956?auto=format&fit=crop&q=80&w=250', 'domestic_helper', 'soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 4.9, 160, 340, 5, 300, 19.0760, 72.8777, 'Level 2 Sanitation Specialist', 'Aadhaar Verified', 'Clear (Mumbai Police)', 'AB-3392-8819-0012', 'MH/BOM/55120/105', 1, JSON.stringify(['Nutritious Meal Prep', 'Utensil Washing Machine', 'Floor Sanitization', 'Laundry Care']), '+91 98222 33445'],
      ['wrk_106', 'Ganesh Shinde', 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&q=80&w=250', 'technician', 'soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 4.75, 88, 175, 6, 400, 19.0820, 72.8900, 'Level 2 HVAC & Electronics', 'Aadhaar Verified', 'Clear', 'AB-9921-4412-5501', 'MH/BOM/55120/106', 1, JSON.stringify(['Inverter AC Gas Refill', 'PCB Washing Machine Fix', 'Double Door Fridge Repair']), '+91 97654 32109'],
      ['wrk_107', 'Rajesh Kumar', 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&q=80&w=250', 'painter', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.88, 115, 240, 7, 360, 28.6180, 77.2150, 'Level 2 Surface Finisher', 'Aadhaar Verified', 'Clear (Verified by Delhi Police)', 'AB-6619-3382-7711', 'DL/CPM/88219/107', 1, JSON.stringify(['Interior Emulsion', 'Waterproofing & Damp Proof', 'Wall Putty Finishing', 'Exterior Weathercoat']), '+91 98451 23456'],
      ['wrk_108', 'Gurpreet Singh', 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&q=80&w=250', 'driver', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.92, 130, 410, 10, 320, 28.6220, 77.2250, 'Level 3 Heavy & Light Chauffeur', 'Aadhaar Verified', 'Clear', 'AB-8822-4411-9900', 'DL/CPM/88219/108', 1, JSON.stringify(['Commercial Heavy Vehicle', 'Automatic & Manual Sedan', 'Night Highway Transit', 'VIP Chauffeur']), '+91 98712 34567'],
      ['wrk_109', 'Mahesh Verma', 'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?auto=format&fit=crop&q=80&w=250', 'gardener', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.84, 65, 130, 6, 280, 28.6100, 77.2050, 'Level 2 Horticultural Technician', 'Aadhaar Verified', 'Clear', 'AB-1102-7744-8833', 'DL/CPM/88219/109', 1, JSON.stringify(['Lawn Turf Maintenance', 'Bonsai & Balcony Pruning', 'Organic Vermicompost', 'Drip Irrigation Setup']), '+91 98123 78901'],
      ['wrk_110', 'Anita Deshmukh', 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=250', 'cleaner', 'soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 4.91, 145, 310, 5, 320, 19.0790, 72.8850, 'Level 2 Deep Sanitization Specialist', 'Aadhaar Verified', 'Clear (Mumbai Police)', 'AB-4455-6677-8899', 'MH/BOM/55120/110', 1, JSON.stringify(['Deep Kitchen Sanitization', 'Sofa Fabric Steam Cleaning', 'Bathroom Acid-Free Scaling', 'Post-Construction Wash']), '+91 98210 98765']
    ];

    for (const w of seedWorkers) {
      await dbRun(`
        INSERT OR IGNORE INTO workers (id, name, photo, category, societyId, societyName, rating, reviewsCount, jobsCompleted, experienceYears, hourlyRate, lat, lng, ncctLevel, kycStatus, policeVerification, ayushmanCard, pfAccountNumber, onDuty, skills, phone)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, w);
    }
  }

  // Seed Initial Societies if empty
  const societyCount = await dbGet('SELECT COUNT(*) as count FROM societies');
  if (societyCount.count === 0) {
    await dbRun(`
      INSERT INTO societies (id, name, registrationNo, federation, location, memberWorkers, wageFloor, welfareFundBalance, complianceScore, status)
      VALUES 
      ('soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 'MSCS/CR/2018/842', 'Northern India Labour Cooperative Federation', 'New Delhi', 420, 350, '₹ 18,45,000', 98, 'Verified NCCT Partner'),
      ('soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 'MAH/BOM/COOP/9921', 'Western Zone Cooperative Federation', 'Mumbai / Thane', 680, 380, '₹ 32,10,000', 99, 'Verified NCCT Partner'),
      ('soc_ka_1', 'Karnataka Rural & Urban Labour Coop Union', 'KAR/BLR/2020/551', 'Southern Cooperative Guild', 'Bengaluru', 510, 360, '₹ 22,80,000', 96, 'Verified NCCT Partner')
    `);
  }

  // Samuhik Seva Tenders (Community Bulk Contracting & RWA Work Orders)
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
      bidsCount INTEGER DEFAULT 0,
      createdAt TEXT NOT NULL
    );
  `);

  const tenderCount = await dbGet('SELECT COUNT(*) as count FROM samuhik_tenders');
  if (tenderCount.count === 0) {
    console.log('Seeding initial Samuhik Seva Community Tenders...');
    const initialTenders = [
      [
        'tender_rwa_1',
        'Royal Palms RWA (Society Reg: RWA/DL/2019/402)',
        'Society Pre-Summer AC Deep-Clean, Gas Check & Coil Treatment (48 Units)',
        'सोसाइटी प्री-समर 48 एसी डीप-क्लीन और गैस चेक सामूहिक टेंडर',
        'appliances',
        'Bulk service package for 3 residential residential towers. Includes chemical outdoor jet wash, indoor coil sterilisation, and electrical amperage diagnostics for 48 split air conditioners.',
        48,
        4,
        28800,
        'Royal Palms Residential Complex, Sector 14, Dwarka, New Delhi',
        '10 Oct - 14 Oct 2026',
        'OPEN_FOR_BIDS',
        null,
        1,
        '2026-09-25 11:30'
      ],
      [
        'tender_rwa_2',
        'Apex Heights Cooperative Housing Society',
        'Overhead & Underground Water Reservoir Desilting & UV Sterilisation (6 Tanks)',
        'ओवरहेड और अंडरग्राउंड पानी की टंकी विसंक्रमण सामूहिक टेंडर (6 टंकियां)',
        'plumbing',
        'High-pressure hydro-jet desilting, anti-bacterial sludge removal, and water pump non-return valve inspection for 4 overhead and 2 underground reservoirs.',
        6,
        3,
        18000,
        'Apex Heights Society, Pocket 7, Mayur Vihar Phase 1, Delhi',
        '05 Oct - 07 Oct 2026',
        'OPEN_FOR_BIDS',
        null,
        2,
        '2026-09-25 14:00'
      ],
      [
        'tender_rwa_3',
        'Vasant Kunj Sector C Residents Welfare Association',
        'Common Area Solar Inverter Phase Balancing & 120 LED Rewiring (12 Blocks)',
        'कॉमन एरिया सोलर इन्वर्टर फेज़ बैलेंसिंग और 120 स्ट्रीटलाइट रीवायरिंग',
        'electrician',
        'Inspection and rewiring of common area solar hybrid inverters, MCB distribution busbars, and replacement of 120 floodlight drivers across 12 residential blocks.',
        12,
        5,
        34500,
        'Sector C, Pocket 2, Vasant Kunj, New Delhi',
        '12 Oct - 16 Oct 2026',
        'OPEN_FOR_BIDS',
        null,
        1,
        '2026-09-26 09:15'
      ]
    ];

    for (const t of initialTenders) {
      await dbRun(`
        INSERT INTO samuhik_tenders (
          id, rwaName, title, titleHi, category, description,
          unitsCount, workersNeeded, budgetEscrow, location,
          scheduledDates, status, awardedSquadName, bidsCount, createdAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, t);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SAHAKARI SABHA — Democratic Cooperative Voting System (ICA Principle #2)
  // ═══════════════════════════════════════════════════════════════════════

  // Proposals Table
  await dbRun(`
    CREATE TABLE IF NOT EXISTS sabha_proposals (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      proposedBy TEXT,
      proposedByName TEXT,
      status TEXT DEFAULT 'ACTIVE',
      createdAt TEXT NOT NULL
    );
  `);

  // Votes Table (One-member-one-vote enforced)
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

  // Seed initial demo proposals if empty
  const proposalCount = await dbGet('SELECT COUNT(*) as count FROM sabha_proposals');
  if (proposalCount.count === 0) {
    console.log('Seeding Sahakari Sabha democratic proposals...');
    const seedProposals = [
      [
        'proposal_seed_1',
        'Raise Minimum Cooperative Wage Floor from ₹300/hr to ₹380/hr',
        'As per the rising cost of living index and the government\'s revised minimum wage notification (2026), this resolution proposes increasing the cooperative minimum hourly wage from ₹300 to ₹380 for all NCCT-certified workers. This ensures that every artisan earns a livable wage while maintaining competitive pricing for customers. The 5% welfare contribution will be maintained at the new rate.',
        'wage_policy',
        'usr_wrk_1',
        'Ramesh Sharma (Worker Representative)',
        'ACTIVE',
        new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
      ],
      [
        'proposal_seed_2',
        'Mandate Safety Helmets for All Electrical & Height Work Above 3m',
        'This safety resolution mandates that all cooperative electricians and painters working above 3 meters must wear ISI-certified safety helmets (IS 2925:2020). The cooperative society will procure 200 helmets from the PACS Equipment Depot at ₹450 each. Workers without helmets will not be dispatched to height-based jobs. This protects our workers and reduces accident claims.',
        'safety',
        'usr_soc_1',
        'Delhi Coop Admin (Society Admin)',
        'ACTIVE',
        new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString()
      ],
      [
        'proposal_seed_3',
        'Add Women\'s Night Shift Safety Protocol with Mandatory GPS Tracking',
        'To protect women cooperative workers (caregivers, domestic helpers) during night shifts (7 PM - 7 AM), this resolution proposes: (a) mandatory real-time GPS sharing with the society vigilance desk, (b) auto-trigger Suraksha Bandhu SOS if worker doesn\'t check-in every 45 minutes, (c) priority dispatch of nearby male cooperative peer escorts when requested.',
        'safety',
        'usr_wrk_1',
        'Sunita Devi (Women Worker Representative)',
        'ACTIVE',
        new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString()
      ]
    ];

    for (const p of seedProposals) {
      await dbRun(`
        INSERT INTO sabha_proposals (id, title, description, category, proposedBy, proposedByName, status, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, p);
    }

    // Seed initial votes from other cooperative members for realism
    const demoVotes = [
      ['vote_seed_1', 'proposal_seed_1', 'wrk_102', 1, new Date(Date.now() - 1.5 * 24 * 60 * 60 * 1000).toISOString()],
      ['vote_seed_2', 'proposal_seed_1', 'wrk_103', 1, new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString()],
      ['vote_seed_3', 'proposal_seed_2', 'wrk_102', 1, new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()],
      ['vote_seed_4', 'proposal_seed_3', 'wrk_102', 1, new Date(Date.now() - 0.5 * 24 * 60 * 60 * 1000).toISOString()],
      ['vote_seed_5', 'proposal_seed_3', 'usr_soc_1', 1, new Date(Date.now() - 0.3 * 24 * 60 * 60 * 1000).toISOString()],
    ];
    for (const v of demoVotes) {
      try {
        await dbRun('INSERT INTO sabha_votes (id, proposalId, voterId, vote, createdAt) VALUES (?, ?, ?, ?, ?)', v);
      } catch (e) {} // ignore duplicates
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // PACS TOOL DEPOT (EQUIPMENT BANK) TABLES
  // ═══════════════════════════════════════════════════════════════════════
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

  const toolCount = await dbGet('SELECT COUNT(*) as count FROM tools');
  if (toolCount.count === 0) {
    console.log('Seeding PACS Tool Depot inventory...');
    const seedTools = [
      ['tool_core_drill', 'Bosch GBH 8-45 Professional SDS-Max Core Drill', 'बॉश हैवी कंक्रीट कोर ड्रिल और डस्ट एक्सट्रैक्टर', 'plumbing', 'Plumbing & Construction', 60, 600, '1500W motor, 12.5 Joules impact, up to 125mm core drill capacity with vacuum attachment', 4, 'Central Connaught Place PACS Tool Depot', 'Grade A+ (Certified & Inspected)', 'https://images.unsplash.com/photo-1504148455328-c376907d081c?auto=format&fit=crop&q=80&w=400'],
      ['tool_hydro_jet', 'Rigid K-400 High-Pressure Sewer Jetter & Drain Snake', 'हाई-प्रेशर सीवर जेट्टर और ड्रेन क्लीनर', 'plumbing', 'Plumbing & Sanitation', 75, 800, '180 Bar pressure pump, 75ft autofeed inner-core cable, root cutter & grease blade set', 3, 'Delhi NCR Shramik Sahakari Depot HQ', 'Grade A+ (Sterilized & Pressure Tested)', 'https://images.unsplash.com/photo-1581244277943-fe4a9c777189?auto=format&fit=crop&q=80&w=400'],
      ['tool_thermal_cam', 'Fluke TiS20+ Thermal Imaging Camera (Leak & Short-Circuit)', 'फ्लूक थर्मल इमेजिंग कैमरा (शॉर्ट सर्किट और लीकेज डिटेक्टर)', 'electrician', 'Electrical & Plumbing', 90, 1200, '120x90 infrared resolution, -20°C to 150°C range, instant wall moisture & hotspot detection', 2, 'Central Connaught Place PACS Tool Depot', 'Calibrated NABL Certified', 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?auto=format&fit=crop&q=80&w=400'],
      ['tool_hvac_pump', 'Robinair Dual-Stage HVAC Vacuum Pump & Digital Manifold', 'रॉबिनएयर एसी वैक्यूम पंप और डिजिटल मैनिफोल्ड किट', 'appliances', 'AC & Refrigeration', 80, 750, '5 CFM dual-stage, 15-micron deep vacuum, R-32, R-410A, R-134a compatible digital gauges', 5, 'Central Connaught Place PACS Tool Depot', 'Grade A (Vacuum Seal Tested)', 'https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&q=80&w=400'],
      ['tool_fiber_ladder', '16ft Telescopic Non-Conductive Heavy Fiberglass Ladder', '16 फीट गैर-प्रवाहकीय भारी फाइबरग्लास सीढ़ी', 'electrician', 'Electrical & Maintenance', 50, 400, 'Heavy duty ANSI Type 1AA 170kg capacity, 100% electrical safe up to 33,000 Volts', 6, 'Delhi NCR Shramik Sahakari Depot HQ', 'Safety Load Certified', 'https://images.unsplash.com/photo-1589939705384-5185137a7f0f?auto=format&fit=crop&q=80&w=600'],
      ['tool_wall_scanner', 'Bosch D-tect 120 Professional Wall & Wire Scanner', 'बॉश दीवार के अंदर छिपे तार और पाइप डिटेक्टर', 'carpentry', 'Carpentry & Electrical', 45, 350, 'Detects live wires, water-filled plastic pipes, metal studs up to 12cm wall depth', 7, 'South Delhi Urban Cooperative Depot', 'Grade A+ (Calibrated)', 'https://images.unsplash.com/photo-1572981779307-38b8cabb2407?auto=format&fit=crop&q=80&w=400']
    ];
    for (const t of seedTools) {
      await dbRun(`
        INSERT INTO tools (id, name, nameHi, category, trade, pacsRatePerDay, commercialRentPerDay, specs, availableCount, depotLocation, condition, image)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, t);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // EMERGENCY SOS ALERTS (SURAKSHA BANDHU)
  // ═══════════════════════════════════════════════════════════════════════
  await dbRun(`
    CREATE TABLE IF NOT EXISTS emergency_alerts (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      workerPhone TEXT NOT NULL,
      incidentType TEXT NOT NULL,
      location TEXT NOT NULL,
      status TEXT DEFAULT 'RESPONDING',
      dispatchedAt TEXT NOT NULL,
      resolvedAt TEXT
    );
  `);

  // ═══════════════════════════════════════════════════════════════════════
  // MATERIAL CREDIT VAULT (e-RUPI VOUCHERS)
  // ═══════════════════════════════════════════════════════════════════════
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
      issuedAt TEXT NOT NULL,
      expiresAt TEXT NOT NULL
    );
  `);

  // ═══════════════════════════════════════════════════════════════════════
  // NCCT SKILL ACADEMY COURSES & ENROLLMENTS
  // ═══════════════════════════════════════════════════════════════════════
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

  const ncctCount = await dbGet('SELECT COUNT(*) as count FROM ncct_courses');
  if (ncctCount.count === 0) {
    console.log('Seeding NCCT Skill Academy courses...');
    const seedCourses = [
      ['solar_pv_3', 'Solar Rooftop & Grid-Tied Inverter Technician (Level 3)', 'Institute of Cooperative Management (ICM Delhi)', '3 Days (Weekend Hybrid)', '28 Sep - 30 Sep 2026', '+₹170/hr', 'High Market Demand', 'bg-emerald-50 text-emerald-800 border-emerald-200', 'Grid-tied solar inverters, bi-directional net metering, array tilt optimization & lightning surge arrestors.'],
      ['ev_charger_3', 'Commercial EV Fast-Charger Setup & High-Voltage Safety', 'RICM Regional Cooperative Training Institute', '2 Days (In-Person Workshop)', '05 Oct - 06 Oct 2026', '+₹200/hr', 'Govt. Subsidized', 'bg-indigo-50 text-indigo-800 border-indigo-200', 'AC/DC commercial EV fast charger commissioning, dedicated earthing standards, and emergency isolation interlocks.'],
      ['iot_home_3', 'IoT Smart Automation & Wi-Fi Micro-Circuit Panels', 'VAMNICOM National Cooperative Academy', '1 Day Intensive Lab', '12 Oct 2026', '+₹150/hr', 'Popular', 'bg-purple-50 text-purple-800 border-purple-200', 'Smart relay switches, Wi-Fi MCBs, mobile app scene programming & Google Home/Alexa hub integration.']
    ];
    for (const c of seedCourses) {
      await dbRun(`
        INSERT INTO ncct_courses (id, title, institute, duration, dates, wageBoost, badge, badgeColor, desc)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, c);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // WELFARE CLAIMS & LEDGER
  // ═══════════════════════════════════════════════════════════════════════
  await dbRun(`
    CREATE TABLE IF NOT EXISTS welfare_claims (
      id TEXT PRIMARY KEY,
      workerId TEXT NOT NULL,
      workerName TEXT NOT NULL,
      claimType TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT,
      status TEXT DEFAULT 'UNDER_REVIEW',
      submittedAt TEXT NOT NULL
    );
  `);
};
