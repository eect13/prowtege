import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  birAnnualCents,
  birMonthlyCents,
  computePhPayroll,
  monthlyFromPeriod,
  periodPayAmount,
  periodShare,
  rosterStatutoryEstimate,
  sssMscCents,
  staffPayrollLumpCovers,
} from "../tax/ph-payroll.ts";
import { payEmployees } from "../actions.ts";
import { createSeed } from "../seed.ts";

describe("PH statutory 2026", () => {
  it("maps MSC brackets (floor 5k, ceiling 35k)", () => {
    assert.equal(sssMscCents(400_000), 500_000);
    assert.equal(sssMscCents(524_900), 500_000);
    assert.equal(sssMscCents(525_000), 550_000);
    assert.equal(sssMscCents(1_000_000), 1_000_000);
    assert.equal(sssMscCents(4_500_000), 3_500_000);
  });

  it("TRAIN exact annualized & monthly withholding including ₱1,000,000 benchmarks", () => {
    assert.equal(birMonthlyCents(2_000_000), 0);
    assert.equal(birMonthlyCents(2_083_333), 0);
    assert.equal(birMonthlyCents(3_333_333), 187_500);
    // Exact ₱1,000,000 annual taxable -> ₱152,500 tax due
    assert.equal(birAnnualCents(100_000_000), 15_250_000);

    // ₱1,000,000 annual gross salary (₱83,333.33/mo)
    const annual1M = computePhPayroll({ gross: 8_333_333, period: "monthly", statutory: true });
    assert.equal(annual1M.sssEe, 175_000);
    assert.equal(annual1M.philEe, 208_333);
    assert.equal(annual1M.pagEe, 20_000);
    assert.equal(annual1M.bir, 1_170_000); // ₱11,700.00/mo = ₱140,400.00/yr exact

    // ₱1,000,000 monthly gross salary (₱12,000,000/yr)
    const monthly1M = computePhPayroll({ gross: 100_000_000, period: "monthly", statutory: true });
    assert.equal(monthly1M.sssEe, 175_000);
    assert.equal(monthly1M.philEe, 250_000);
    assert.equal(monthly1M.pagEe, 20_000);
    assert.equal(monthly1M.bir, 29_865_083); // ₱298,650.83/mo = ₱3,583,810/yr exact
  });

  it("monthly ₱45,000 salary: SSS ceiling, PhilHealth 5%, Pag-IBIG cap, TRAIN", () => {
    const p = computePhPayroll({ gross: 4_500_000, period: "monthly", statutory: true });
    assert.equal(p.sssEe, 175_000);
    assert.equal(p.sssEr, 350_000);
    assert.equal(p.sssEc, 3_000);
    assert.equal(p.philEe, 112_500);
    assert.equal(p.philEr, 112_500);
    assert.equal(p.pagEe, 20_000);
    assert.equal(p.pagEr, 20_000);
    const taxable = 4_500_000 - 175_000 - 112_500 - 20_000;
    assert.equal(p.bir, birMonthlyCents(taxable));
    assert.equal(p.net, 4_500_000 - p.employeeDeduct);
    assert.ok(p.net > 0);
  });

  it("semimonthly is half of monthly (period share)", () => {
    const month = computePhPayroll({ gross: 4_500_000, period: "monthly", statutory: true });
    const halfGross = periodShare(4_500_000, "semimonthly");
    const semi = computePhPayroll({ gross: halfGross, period: "semimonthly", statutory: true });
    assert.equal(semi.sssEe, periodShare(month.sssEe, "semimonthly"));
    assert.equal(monthlyFromPeriod(halfGross, "semimonthly"), 4_500_000);
  });

  it("off statutory is gross minus extra only", () => {
    const p = computePhPayroll({
      gross: 100_000,
      period: "monthly",
      statutory: false,
      extra: 10_000,
    });
    assert.equal(p.sssEe, 0);
    assert.equal(p.bir, 0);
    assert.equal(p.net, 90_000);
  });

  it("period pay for salary slices the monthly rate", () => {
    assert.equal(periodPayAmount(4_500_000, "monthly", "salary"), 4_500_000);
    assert.equal(periodPayAmount(4_500_000, "semimonthly", "salary"), 2_250_000);
    assert.equal(periodPayAmount(35_000, "weekly", "hourly"), 0);
  });

  it("roster estimate fills statutory when the sample remittance accounts are empty", () => {
    const data = createSeed();
    const est = rosterStatutoryEstimate(data);
    assert.ok(est.rows.length >= 8, `salaried rows ${est.rows.length}`);
    assert.ok(est.skippedHourly >= 3);
    assert.ok(est.monthly.sssEe > 0);
    assert.ok(est.monthly.philEe > 0);
    assert.ok(est.monthly.pagEe > 0);
    assert.ok(est.monthly.employerCost > 0);
    assert.equal(
      est.period.sssEe,
      est.rows.reduce((s, r) => s + r.parts.sssEe, 0),
    );
    const semi = est.rows.find((r) => r.period === "semimonthly");
    assert.ok(semi);
    assert.equal(semi.periodGross, Math.round(semi.monthlyGross / 2));
    assert.ok(est.period.sssEe > 0);
    assert.ok(est.period.sssEe < est.monthly.sssEe);
    assert.equal(staffPayrollLumpCovers(data, "2027-02-13"), false);
    assert.throws(() => payEmployees(data, { date: "2026-11-25" }), /already has paychecks/);
  });
});
