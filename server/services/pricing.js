// Single source of truth for cooperative booking pricing in integer paise.
// Model: Customer pays baseWage + 5% welfare + 2% Ayushman health + 3% platform operations fee.
// Worker receives 100% of baseWage directly (which is ~90.9% of total customer bill, zero middleman cut).
export const MIN_COOP_WAGE_PAISE = 30000; // ₹300/hr

export function computeBookingPricePaise({ hourlyRateRupees, hours, societyWageFloorRupees = 300 }) {
  const floorRupees = Math.max(300, Number(societyWageFloorRupees) || 300);
  const rateRupees = Number(hourlyRateRupees);
  if (!Number.isFinite(rateRupees) || rateRupees < floorRupees) {
    const err = new Error(`Hourly rate (₹${rateRupees}) is below the cooperative wage floor (₹${floorRupees}/hr).`);
    err.statusCode = 400;
    throw err;
  }
  const validHours = Number(hours);
  if (!Number.isFinite(validHours) || validHours <= 0 || validHours > 24) {
    const err = new Error('Booking hours must be between 1 and 24.');
    err.statusCode = 400;
    throw err;
  }

  const baseWagePaise = Math.round(rateRupees * validHours * 100);
  const welfarePaise = Math.round(baseWagePaise * 0.05);
  const insurancePaise = Math.round(baseWagePaise * 0.02);
  const platformFeePaise = Math.round(baseWagePaise * 0.03);
  const totalPaise = baseWagePaise + welfarePaise + insurancePaise + platformFeePaise;
  const workerNetPaise = baseWagePaise;

  return {
    hours: validHours,
    baseWagePaise,
    welfarePaise,
    insurancePaise,
    platformFeePaise,
    totalPaise,
    workerNetPaise,
    // Rupee fields preserved for existing UI compatibility
    baseWage: baseWagePaise / 100,
    welfareContribution: welfarePaise / 100,
    healthInsurance: insurancePaise / 100,
    platformFee: platformFeePaise / 100,
    totalAmount: totalPaise / 100,
    workerNetPayout: workerNetPaise / 100
  };
}
