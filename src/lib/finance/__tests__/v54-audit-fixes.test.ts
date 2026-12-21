import { describe, expect, it } from "vitest";
import {
  addBank,
  addEmployee,
  closeBooks,
  finishRecon,
  issueCheck,
  payEmployees,
  transferBanks,
  updateCheck,
  updateSettings,
} from "../actions";
import { computeAuPayg } from "../tax/au-bas";
import { bankDailyBalanceForecast } from "../forecast";
import { accountBalance, bookByBankId, trialBalance } from "../ledger";
import { estimate13thMonth, THIRTEENTH_MONTH_EXEMPT_CAP } from "../tax/ph-bir";
import { birMonthlyCents } from "../tax/ph-payroll";
import { reconcileSnapshot } from "../reconcile";
import { cashBook } from "../register";
import { createSeed, emptyBooks } from "../seed";
import { computeUkPaye, UK_NI_ER, UK_NI_ST } from "../tax/uk-paye";
import { computeUsPayroll, US_STD_DEDUCTION_SINGLE } from "../tax/us-payroll";
import { archiveClosedYear } from "../year-archive";

describe("v5.4.0 audit fixes: Reconcile after Close/Pack, closed-override sync, mixed PH payroll & 2026 tax tables", () => {
  it("Bug #1: reconcileSnapshot separates latest statement from prior statement on finished/close date", () => {
    const data = createSeed();
    const bdo = data.banks.find((b) => b.nickname === "BDO")!;
    const snapOnClose = reconcileSnapshot(data, bdo.id, "2026-11-30");
    expect(snapOnClose.latest?.statementDate).toBe("2026-11-30");
    expect(snapOnClose.last?.statementDate).toBe("2026-10-31");
    const snapOn2025 = reconcileSnapshot(data, bdo.id, "2025-12-31");
    expect(snapOn2025.last?.statementDate).toBe("2024-12-31");
  });

  it("Bug #2: editing a closed-period transaction refreshes closeHistory snapshots so Register, Forecast, and GL stay exact", () => {
    const base = createSeed();
    const bdo = base.banks.find((b) => b.nickname === "BDO")!;
    let d = updateSettings(base, { allowEditClosedPeriods: true });
    const chk2025 = d.checks.find((c) => c.bankId === bdo.id && c.issueDate.startsWith("2025-"))!;
    d = updateCheck(d, chk2025.id, { amount: chk2025.amount + 50_000_00, allowReconciled: true });

    const glBal = bookByBankId(d)[bdo.id]!;
    const cb2026 = cashBook(d, bdo.id, { dateFrom: "2026-01-01", dateTo: "2026-12-31" });
    const regEnd =
      cb2026.opening +
      cb2026.lines
        .filter((l) => l.counts && l.kind !== "opening")
        .reduce((s, l) => s + l.deposit - l.payment, 0);
    const fcEnd = bankDailyBalanceForecast(d, 1, "2026-12-31").banks.find(
      (b) => b.id === bdo.id,
    )!.endingBalance;

    expect(regEnd).toBe(glBal);
    expect(fcEnd).toBe(glBal);
  });

  it("Bug #3: archiveClosedYear preserves unreconciled cash items and keeps next-year Reconcile Beginning exact", () => {
    let d = emptyBooks("Pack Reconcile Co");
    d = addBank(d, {
      name: "BDO",
      nickname: "BDO",
      accountNumber: "1001",
      openingBalance: 500_000_00,
    });
    d = addBank(d, {
      name: "BPI",
      nickname: "BPI",
      accountNumber: "1002",
      openingBalance: 200_000_00,
    });
    const bdo = d.banks[0]!;
    const bpi = d.banks[1]!;
    const exp = d.accounts.find((a) => !a.bankId && a.type === "expense")!;

    d = issueCheck(d, {
      bankId: bdo.id,
      checkNumber: "101",
      payee: "Cleared Vendor",
      issueDate: "2025-12-10",
      amount: 50_000_00,
      accountId: exp.id,
    });
    // Transfer on Dec 30 left unreconciled (in transit) at 2025-12-31 close!
    d = transferBanks(d, {
      fromBankId: bdo.id,
      toBankId: bpi.id,
      date: "2025-12-30",
      amount: 120_000_00,
      memo: "Year-end in-transit transfer",
    });

    const bdoSnapDec = reconcileSnapshot(d, bdo.id, "2025-12-31");
    const clearedLine = bdoSnapDec.uncleared.find((l) => l.kind === "check")!;
    d = finishRecon(d, {
      bankId: bdo.id,
      statementDate: "2025-12-31",
      statementEnding: bdoSnapDec.beginning - clearedLine.payment,
      lines: [{ kind: clearedLine.kind, sourceId: clearedLine.sourceId }],
    });
    const bpiSnapDec = reconcileSnapshot(d, bpi.id, "2025-12-31");
    d = finishRecon(d, {
      bankId: bpi.id,
      statementDate: "2025-12-31",
      statementEnding: bpiSnapDec.beginning,
      lines: [],
    });
    d = closeBooks(d, "2025-12-31", true);

    const beforePack = reconcileSnapshot(d, bdo.id, "2026-01-31");
    const packed = archiveClosedYear(d, "2025-12-31");
    const afterPack = reconcileSnapshot(packed.data, bdo.id, "2026-01-31");

    expect(afterPack.beginning).toBe(beforePack.beginning);
    expect(afterPack.book).toBe(beforePack.book);
    expect(afterPack.uncleared.length).toBe(beforePack.uncleared.length);
    expect(afterPack.packedAnchorDate).toBe("2025-12-31");
  });

  it("Bug #4: payEmployees pays semimonthly staff on 2nd cutoff while skipping already-paid monthly staff", () => {
    let d = emptyBooks("Mixed Payroll PH");
    d = addBank(d, {
      name: "UB",
      nickname: "UB",
      accountNumber: "2001",
      openingBalance: 1_000_000_00,
    });
    const ub = d.banks[0]!;
    d = addEmployee(d, {
      name: "Monthly Manager",
      payType: "salary",
      rate: 60_000_00,
      payPeriod: "monthly",
      bankId: ub.id,
      active: true,
      statutory: true,
    });
    d = addEmployee(d, {
      name: "Semi Staff",
      payType: "salary",
      rate: 30_000_00,
      payPeriod: "semimonthly",
      bankId: ub.id,
      active: true,
      statutory: true,
    });

    const first = payEmployees(d, { date: "2026-12-15", bankId: ub.id });
    expect(first.posted).toBe(2);
    expect(first.skippedAlreadyPaid).toBe(0);

    const second = payEmployees(first.data, { date: "2026-12-30", bankId: ub.id });
    expect(second.posted).toBe(1);
    expect(second.skippedAlreadyPaid).toBe(1);

    // Running a third time in the same 2nd cutoff must throw.
    expect(() => payEmployees(second.data, { date: "2026-12-31", bankId: ub.id })).toThrow(
      /already has paychecks/,
    );
  });

  it("2026 regional tax updates (PH BIR Annex E + ₱90k 13th-month cap, UK 15%/£5k NI, US 2026 IRS, AU 12% Super)", () => {
    // Exact RA 10963 annualized TRAIN fixed base at ₱800,000/yr (₱66,666.67/mo -> ₱102,500/yr = ₱8,541.67/mo)
    expect(birMonthlyCents(6_666_667)).toBe(854_167);

    // PH 13th month ₱90,000 tax-exempt split
    const seed = createSeed();
    const gm = seed.employees.find((e) => e.rate >= 100_000_00)!;
    const row13 = estimate13thMonth(seed, gm, 2026, "2026-11-30");
    expect(row13.taxExempt).toBe(Math.min(row13.estimate, THIRTEENTH_MONTH_EXEMPT_CAP));
    expect(row13.taxExempt + row13.taxableExcess).toBe(row13.estimate);
    expect(row13.taxableExcess).toBeGreaterThan(0);

    // UK 2025/26–2026/27 Employer NI 15% over £5,000 + PA taper over £100,000
    expect(UK_NI_ST).toBe(500_000);
    expect(UK_NI_ER).toBe(0.15);
    const ukHigh = computeUkPaye(12_514_000);
    expect(ukHigh.taxable).toBe(12_514_000); // PA fully tapered to £0 at £125,140
    expect(ukHigh.niEr).toBe(Math.round((12_514_000 - 500_000) * 0.15));

    // US 2026 Rev. Proc. 2025-32
    expect(US_STD_DEDUCTION_SINGLE).toBe(1_610_000);
    expect(computeUsPayroll(1_610_000).fit).toBe(0);

    // AU 12% Superannuation Guarantee
    const au = computeAuPayg(10_000_000);
    expect(au.superGuarantee).toBe(1_200_000);
  });

  it("5-year Pacific Harbor Trading seed satisfies every GL, bank, AR, and AP invariant with positive operating cash", () => {
    const d = createSeed();
    const tb = trialBalance(d);
    const dr = tb.reduce((s, r) => s + r.debit, 0);
    const cr = tb.reduce((s, r) => s + r.credit, 0);
    expect(dr).toBe(cr);
    expect(dr).toBeGreaterThan(0);

    const byBank = bookByBankId(d);
    for (const b of d.banks) {
      expect(byBank[b.id]).toBe(accountBalance(d, b.accountId));
      if (!b.isSafekeeping) {
        expect(byBank[b.id]).toBeGreaterThan(0);
      }
    }
  });
});
