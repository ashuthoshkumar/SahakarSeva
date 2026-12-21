import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import sqlite3 from 'sqlite3';
import bcrypt from 'bcryptjs';
import { DB_PATH, SEED_DEMO_DATA } from './config.js';
import { runMigrations } from './migrator.js';

// Ensure parent directory exists
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

let db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error('Error connecting to SQLite database:', err.message);
  } else {
    db.serialize(() => {
      db.run('PRAGMA foreign_keys = ON;');
      db.run('PRAGMA journal_mode = WAL;');
      db.run('PRAGMA busy_timeout = 5000;');
      db.run('PRAGMA synchronous = NORMAL;');
    });
  }
});

export const getDbPath = () => DB_PATH;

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

export const withTransaction = async (fn) => {
  await dbRun('BEGIN IMMEDIATE TRANSACTION');
  try {
    const result = await fn();
    await dbRun('COMMIT');
    return result;
  } catch (err) {
    await dbRun('ROLLBACK').catch(() => {});
    throw err;
  }
};

export const hashAadhaar = (digits) => {
  const salt = process.env.AADHAAR_SALT || 'sahakar_aadhaar_salt_v1';
  return crypto.createHmac('sha256', salt).update(digits).digest('hex');
};

export const maskAadhaar = (digits) => {
  const clean = String(digits || '').replace(/\D/g, '');
  if (clean.length < 4) return null;
  return `XXXX-XXXX-${clean.slice(-4)}`;
};

export const normalizePhoneDigits = (phone) => {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.length === 10 ? digits : '';
};

export const formatIndianPhone = (digits) => {
  if (!digits || digits.length !== 10) return '';
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
};

// Always-required base reference data (societies, tools, courses)
async function seedReferenceData() {
  const societyCount = await dbGet('SELECT COUNT(*) as count FROM societies');
  if (societyCount.count === 0) {
    await dbRun(`
      INSERT INTO societies (id, name, registrationNo, federation, location, memberWorkers, wageFloor, welfareFundBalance, complianceScore, status)
      VALUES
      ('soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 'MSCS/CR/2018/842', 'Northern India Labour Cooperative Federation', 'New Delhi', 420, 350, '₹ 0', 98, 'Verified NCCT Partner'),
      ('soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 'MAH/BOM/COOP/9921', 'Western Zone Cooperative Federation', 'Mumbai / Thane', 680, 380, '₹ 0', 99, 'Verified NCCT Partner'),
      ('soc_ka_1', 'Karnataka Rural & Urban Labour Coop Union', 'KAR/BLR/2020/551', 'Southern Cooperative Guild', 'Bengaluru', 510, 360, '₹ 0', 96, 'Verified NCCT Partner')
    `);
  }

  const toolCount = await dbGet('SELECT COUNT(*) as count FROM tools');
  if (toolCount.count === 0) {
    const seedTools = [
      ['tool_core_drill', 'Bosch GBH 8-45 Professional SDS-Max Core Drill', 'बॉश हैवी कंक्रीट कोर ड्रिल और डस्ट एक्सट्रैक्टर', 'plumbing', 'Plumbing & Construction', 60, 600, '1500W motor, 12.5 Joules impact, up to 125mm core drill capacity with vacuum attachment', 4, 'Central Connaught Place PACS Tool Depot', 'Grade A+ (Certified & Inspected)', '/sahakarseva_logo_square.jpg'],
      ['tool_hydro_jet', 'Rigid K-400 High-Pressure Sewer Jetter & Drain Snake', 'हाई-प्रेशर सीवर जेट्टर और ड्रेन क्लीनर', 'plumbing', 'Plumbing & Sanitation', 75, 800, '180 Bar pressure pump, 75ft autofeed inner-core cable, root cutter & grease blade set', 3, 'Delhi NCR Shramik Sahakari Depot HQ', 'Grade A+ (Sterilized & Pressure Tested)', '/sahakarseva_logo_square.jpg'],
      ['tool_thermal_cam', 'Fluke TiS20+ Thermal Imaging Camera (Leak & Short-Circuit)', 'फ्लूक थर्मल इमेजिंग कैमरा (शॉर्ट सर्किट और लीकेज डिटेक्टर)', 'electrician', 'Electrical & Plumbing', 90, 1200, '120x90 infrared resolution, -20°C to 150°C range, instant wall moisture & hotspot detection', 2, 'Central Connaught Place PACS Tool Depot', 'Calibrated NABL Certified', '/sahakarseva_logo_square.jpg'],
      ['tool_hvac_pump', 'Robinair Dual-Stage HVAC Vacuum Pump & Digital Manifold', 'रॉबिनएयर एसी वैक्यूम पंप और डिजिटल मैनिफोल्ड किट', 'appliances', 'AC & Refrigeration', 80, 750, '5 CFM dual-stage, 15-micron deep vacuum, R-32, R-410A, R-134a compatible digital gauges', 5, 'Central Connaught Place PACS Tool Depot', 'Grade A (Vacuum Seal Tested)', '/sahakarseva_logo_square.jpg'],
      ['tool_fiber_ladder', '16ft Telescopic Non-Conductive Heavy Fiberglass Ladder', '16 फीट गैर-प्रवाहकीय भारी फाइबरग्लास सीढ़ी', 'electrician', 'Electrical & Maintenance', 50, 400, 'Heavy duty ANSI Type 1AA 170kg capacity, 100% electrical safe up to 33,000 Volts', 6, 'Delhi NCR Shramik Sahakari Depot HQ', 'Safety Load Certified', '/sahakarseva_logo_square.jpg'],
      ['tool_wall_scanner', 'Bosch D-tect 120 Professional Wall & Wire Scanner', 'बॉश दीवार के अंदर छिपे तार और पाइप डिटेक्टर', 'carpentry', 'Carpentry & Electrical', 45, 350, 'Detects live wires, water-filled plastic pipes, metal studs up to 12cm wall depth', 7, 'South Delhi Urban Cooperative Depot', 'Grade A+ (Calibrated)', '/sahakarseva_logo_square.jpg']
    ];
    for (const t of seedTools) {
      await dbRun(`
        INSERT INTO tools (id, name, nameHi, category, trade, pacsRatePerDay, commercialRentPerDay, specs, availableCount, depotLocation, condition, image)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, t);
    }
  }

  const ncctCount = await dbGet('SELECT COUNT(*) as count FROM ncct_courses');
  if (ncctCount.count === 0) {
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
}

// Demo seeds — ONLY run when SEED_DEMO_DATA is true (never in production by default)
async function seedDemoData() {
  // Hourly rates are strictly >= their society's wageFloor (Delhi 350, MH 380, KA 360)
  const workerCount = await dbGet('SELECT COUNT(*) as count FROM workers');
  if (workerCount.count === 0) {
    const seedWorkers = [
      ['wrk_101', 'Ramesh Sharma', null, 'electrician', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.9, 142, 310, 8, 350, 28.6139, 77.2090, 'Level 3 Master Craftsman', 'Aadhaar & NCCT Verified', 'Clear (Verified by Delhi Police)', 'AB-8829-1029-4411', 'DL/CPM/88219/101', 1, JSON.stringify(['MCB Wiring', 'Inverter Repair', 'Smart Switches', 'Industrial Solar Panels']), '+91 98765 43210'],
      ['wrk_102', 'Sunita Devi', null, 'caregiver', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.95, 98, 215, 6, 350, 28.6250, 77.2180, 'Level 2 Certified Nursing Assistant', 'Aadhaar & NCCT Verified', 'Clear', 'AB-4410-9921-1029', 'DL/CPM/88219/102', 1, JSON.stringify(['Elderly Care', 'Blood Pressure & Sugar Monitor', 'Physiotherapy Assist', 'Post-Op Care']), '+91 98111 22334'],
      ['wrk_103', 'Vikram Singh', null, 'plumber', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.8, 110, 190, 7, 360, 28.6080, 77.2300, 'Level 2 Hydro Technician', 'Aadhaar & NCCT Verified', 'Clear', 'AB-7711-3092-8812', 'DL/CPM/88219/103', 1, JSON.stringify(['High Pressure Leak Fix', 'CPVC Fitting', 'Geyser Installation', 'Motor Pump Overhaul']), '+91 97123 45678'],
      ['wrk_104', 'Mohammed Mansoor', null, 'carpenter', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.85, 76, 145, 9, 380, 28.6300, 77.2000, 'Level 3 Wood Craftsman', 'Aadhaar & NCCT Verified', 'Clear', 'AB-5590-1120-7733', 'DL/CPM/88219/104', 1, JSON.stringify(['Modular Kitchen Repair', 'Custom Shelving', 'Door Frame Realignment', 'Furniture Polishing']), '+91 99887 76655'],
      ['wrk_105', 'Pooja Patil', null, 'domestic_helper', 'soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 4.9, 160, 340, 5, 380, 19.0760, 72.8777, 'Level 2 Sanitation Specialist', 'Aadhaar & NCCT Verified', 'Clear (Mumbai Police)', 'AB-3392-8819-0012', 'MH/BOM/55120/105', 1, JSON.stringify(['Nutritious Meal Prep', 'Utensil Washing Machine', 'Floor Sanitization', 'Laundry Care']), '+91 98222 33445'],
      ['wrk_106', 'Ganesh Shinde', null, 'technician', 'soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 4.75, 88, 175, 6, 400, 19.0820, 72.8900, 'Level 2 HVAC & Electronics', 'Aadhaar & NCCT Verified', 'Clear', 'AB-9921-4412-5501', 'MH/BOM/55120/106', 1, JSON.stringify(['Inverter AC Gas Refill', 'PCB Washing Machine Fix', 'Double Door Fridge Repair']), '+91 97654 32109'],
      ['wrk_107', 'Rajesh Kumar', null, 'painter', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.88, 115, 240, 7, 360, 28.6180, 77.2150, 'Level 2 Surface Finisher', 'Aadhaar & NCCT Verified', 'Clear (Verified by Delhi Police)', 'AB-6619-3382-7711', 'DL/CPM/88219/107', 1, JSON.stringify(['Interior Emulsion', 'Waterproofing & Damp Proof', 'Wall Putty Finishing', 'Exterior Weathercoat']), '+91 98451 23456'],
      ['wrk_108', 'Gurpreet Singh', null, 'driver', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.92, 130, 410, 10, 350, 28.6220, 77.2250, 'Level 3 Heavy & Light Chauffeur', 'Aadhaar & NCCT Verified', 'Clear', 'AB-8822-4411-9900', 'DL/CPM/88219/108', 1, JSON.stringify(['Commercial Heavy Vehicle', 'Automatic & Manual Sedan', 'Night Highway Transit', 'VIP Chauffeur']), '+91 98712 34567'],
      ['wrk_109', 'Mahesh Verma', null, 'gardener', 'soc_delhi_1', 'Delhi NCR Shramik Sahakari Samiti Ltd.', 4.84, 65, 130, 6, 350, 28.6100, 77.2050, 'Level 2 Horticultural Technician', 'Aadhaar & NCCT Verified', 'Clear', 'AB-1102-7744-8833', 'DL/CPM/88219/109', 1, JSON.stringify(['Lawn Turf Maintenance', 'Bonsai & Balcony Pruning', 'Organic Vermicompost', 'Drip Irrigation Setup']), '+91 98123 78901'],
      ['wrk_110', 'Anita Deshmukh', null, 'cleaner', 'soc_mh_1', 'Maharashtra Household & Skilled Workers Coop Society', 4.91, 145, 310, 5, 380, 19.0790, 72.8850, 'Level 2 Deep Sanitization Specialist', 'Aadhaar & NCCT Verified', 'Clear (Mumbai Police)', 'AB-4455-6677-8899', 'MH/BOM/55120/110', 1, JSON.stringify(['Deep Kitchen Sanitization', 'Sofa Fabric Steam Cleaning', 'Bathroom Acid-Free Scaling', 'Post-Construction Wash']), '+91 98210 98765']
    ];
    for (const w of seedWorkers) {
      await dbRun(`
        INSERT OR IGNORE INTO workers (id, name, photo, category, societyId, societyName, rating, reviewsCount, jobsCompleted, experienceYears, hourlyRate, lat, lng, ncctLevel, kycStatus, policeVerification, ayushmanCard, pfAccountNumber, onDuty, skills, phone)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, w);
    }
  }

  // Seed Demo Users (only when SEED_DEMO_DATA=true)
  const demoUsers = [
    ['usr_cust_1', 'Priya Sharma (Demo Customer)', '+91 98765 00001', '9876500001', 'customer@sahakar.in', 'password123', 'customer', '998877665544', null, null, 1, '2026-08-01 10:00'],
    ['usr_wrk_1', 'Ramesh Sharma', '+91 98765 43210', '9876543210', 'worker@sahakar.in', 'password123', 'worker', '887766554433', 'soc_delhi_1', 'wrk_101', 1, '2026-08-01 10:00'],
    ['usr_soc_1', 'Delhi Coop Admin', '+91 98000 11122', '9800011122', 'society@sahakar.in', 'admin123', 'society_admin', null, 'soc_delhi_1', null, 1, '2026-08-01 10:00'],
    ['usr_fed_1', 'Northern Federation Officer', '+91 98000 33344', '9800033344', 'federation@sahakar.in', 'admin123', 'federation_admin', null, null, null, 1, '2026-08-01 10:00'],
    ['usr_sup_1', 'NCCT National Director', '+91 98000 55566', '9800055566', 'superadmin@sahakar.in', 'admin123', 'super_admin', null, null, null, 1, '2026-08-01 10:00']
  ];

  for (const u of demoUsers) {
    const exists = await dbGet('SELECT id, password FROM users WHERE email = ?', [u[4]]);
    if (!exists) {
      const hashedPass = bcrypt.hashSync(u[5], 10);
      const masked = u[7] ? maskAadhaar(u[7]) : null;
      const hash = u[7] ? hashAadhaar(u[7]) : null;
      await dbRun(`
        INSERT INTO users (id, name, phone, phoneDigits, email, password, role, aadhaarNo, aadhaarMasked, aadhaarHash, societyId, workerId, kycVerified, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
      `, [u[0], u[1], u[2], u[3], u[4], hashedPass, u[6], masked, hash, u[8], u[9], u[10], u[11]]);
    } else if (exists.password && !exists.password.startsWith('$2')) {
      const hashedPass = bcrypt.hashSync(exists.password, 10);
      await dbRun('UPDATE users SET password = ? WHERE id = ?', [hashedPass, exists.id]);
    }
  }

  // Seed Demo Tenders
  const tenderCount = await dbGet('SELECT COUNT(*) as count FROM samuhik_tenders');
  if (tenderCount.count === 0) {
    const initialTenders = [
      ['tender_rwa_1', 'Royal Palms RWA (Reg: RWA/DL/2019/402)', 'Society Pre-Summer AC Deep-Clean, Gas Check & Coil Treatment (48 Units)', 'सोसाइटी प्री-समर 48 एसी डीप-क्लीन और गैस चेक सामूहिक टेंडर', 'appliances', 'Bulk service package for 3 residential towers.', 48, 4, 28800, 'Sector 14, Dwarka, New Delhi', '10 Oct - 14 Oct 2026', 'OPEN_FOR_BIDS', null, 'soc_delhi_1', 0, '2026-09-25 11:30'],
      ['tender_rwa_2', 'Apex Heights Cooperative Housing Society', 'Overhead & Underground Water Reservoir Desilting & UV Sterilisation (6 Tanks)', 'ओवरहेड और अंडरग्राउंड पानी की टंकी विसंक्रमण सामूहिक टेंडर (6 टंकियां)', 'plumbing', 'High-pressure hydro-jet desilting and UV sterilisation.', 6, 3, 18000, 'Mayur Vihar Phase 1, Delhi', '05 Oct - 07 Oct 2026', 'OPEN_FOR_BIDS', null, 'soc_delhi_1', 0, '2026-09-25 14:00'],
      ['tender_rwa_3', 'Vasant Kunj Sector C RWA', 'Common Area Solar Inverter Phase Balancing & 120 LED Rewiring (12 Blocks)', 'कॉमन एरिया सोलर इन्वर्टर फेज़ बैलेंसिंग और 120 स्ट्रीटलाइट रीवायरिंग', 'electrician', 'Inspection and rewiring of solar hybrid inverters.', 12, 5, 34500, 'Vasant Kunj, New Delhi', '12 Oct - 16 Oct 2026', 'OPEN_FOR_BIDS', null, 'soc_delhi_1', 0, '2026-09-26 09:15']
    ];
    for (const t of initialTenders) {
      await dbRun(`
        INSERT INTO samuhik_tenders (id, rwaName, title, titleHi, category, description, unitsCount, workersNeeded, budgetEscrow, location, scheduledDates, status, awardedSquadName, societyId, bidsCount, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, t);
    }
  }

  // Seed Demo Sahakari Sabha Proposals
  const proposalCount = await dbGet('SELECT COUNT(*) as count FROM sabha_proposals');
  if (proposalCount.count === 0) {
    const closesIn7Days = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const seedProposals = [
      ['proposal_seed_1', 'soc_delhi_1', 'Raise Minimum Cooperative Wage Floor from ₹350/hr to ₹380/hr', 'Aligned with the revised 2026 minimum wage notification, raising base hourly pay while preserving the 5% welfare contribution.', 'wage_policy', 'usr_wrk_1', 'Ramesh Sharma (Worker Representative)', 'ACTIVE', 30, 60, closesIn7Days, new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()],
      ['proposal_seed_2', 'soc_delhi_1', 'Mandate Safety Helmets for All Electrical & Height Work Above 3m', 'Requires ISI-certified safety helmets (IS 2925:2020) procured from the PACS Equipment Depot.', 'safety', 'usr_soc_1', 'Delhi Coop Admin', 'ACTIVE', 30, 60, closesIn7Days, new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString()],
      ['proposal_seed_3', 'soc_delhi_1', "Add Women's Night Shift Safety Protocol with Mandatory GPS Check-ins", 'Mandatory GPS sharing with vigilance desk, auto-SOS check-in reminders, and peer escort dispatch.', 'safety', 'usr_wrk_1', 'Sunita Devi (Worker Representative)', 'ACTIVE', 30, 60, closesIn7Days, new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString()]
    ];
    for (const p of seedProposals) {
      await dbRun(`
        INSERT INTO sabha_proposals (id, societyId, title, description, category, proposedBy, proposedByName, status, quorumPct, passThresholdPct, closesAt, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, p);
    }
  }

  // Seed sample NCCT certificate for demo worker
  const certCount = await dbGet('SELECT COUNT(*) as count FROM ncct_certificates');
  if (certCount.count === 0) {
    await dbRun(`
      INSERT OR IGNORE INTO ncct_certificates (id, certificateNo, workerId, level, issuedAt, validUntil, status, issuedBy)
      VALUES ('cert_demo_101', 'NCCT-2026-DL-0101', 'wrk_101', 'Level 3 Master Craftsman', '2026-01-15', '2029-01-14', 'ACTIVE', 'usr_soc_1')
    `);
  }
}

export const initDB = async () => {
  await runMigrations({ dbRun, dbAll, dbGet });
  await seedReferenceData();
  if (SEED_DEMO_DATA) {
    await seedDemoData();
  }
};
