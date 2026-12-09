import { describe, expect, it } from "vitest";
import { computeCompanyDelta } from "../company-delta";
import { bankDailyBalanceForecast } from "../forecast";
import { daysOutstanding, reconcileSnapshot } from "../reconcile";
import { cashBook } from "../register";
import { createSeed } from "../seed";
import { issueCheck } from "../actions";

describe("v5.3.0 hardening: delta IPC, single-pass forecast, and reconcile snapshot", () => {
  it("computeCompanyDelta returns null when reference is unchanged and emits minimal entity/journal delta on edit", () => {
    const base = createSeed();
    expect(computeCompanyDelta(base, base)).toBeNull();

    const bank = base.banks.find((b) => !b.archived && !b.isSafekeeping)!;
    const exp = base.accounts.find((a) => !a.bankId && a.type === "expense")!;
    const after = issueCheck(base, {
      bankId: bank.id,
      checkNumber: "9901A",
      payee: "Delta Test Utility",
      issueDate: "2026-12-04",
      amount: 12_500,
      accountId: exp.id,
      memo: "Minimal delta test",
    });

    const delta = computeCompanyDelta(base, after);
    expect(delta).not.toBeNull();
    expect(delta?.entityUpserts?.checks?.length).toBe(1);
    expect(delta?.journalUpserts?.length).toBe(1);
    // Untouched collections must not be serialized in the delta.
    expect(delta?.entityUpserts?.customers).toBeUndefined();
    expect(delta?.entityUpserts?.vendors).toBeUndefined();
    expect(delta?.entityUpserts?.invoices).toBeUndefined();
    expect(delta?.entityUpserts?.bills).toBeUndefined();
  });

  it("single-pass bankDailyBalanceForecast matches per-bank cashBook opening and ending balances", () => {
    const data = createSeed();
    const start = "2026-11-01";
    const matrix = bankDailyBalanceForecast(data, 30, start, { includeSafekeeping: true });
    expect(matrix.rows).toHaveLength(30);
    expect(matrix.banks.length).toBeGreaterThan(0);

    for (const col of matrix.banks) {
      const book = cashBook(data, col.id, { dateFrom: start, dateTo: matrix.endDate });
      expect(col.startingBalance).toBe(book.opening);
      const expectedEnd =
        book.opening +
        book.lines
          .filter((l) => l.counts && l.kind !== "opening")
          .reduce((sum, l) => sum + (l.deposit - l.payment), 0);
      expect(col.endingBalance).toBe(expectedEnd);
    }
  });

  it("single-pass reconcileSnapshot and fast integer daysOutstanding are exact", () => {
    const data = createSeed();
    const bank = data.banks.find((b) => !b.archived && !b.isSafekeeping)!;
    const asOf = "2026-11-30";
    const snap = reconcileSnapshot(data, bank.id, asOf);
    const book = cashBook(data, bank.id, { dateTo: asOf });
    const expectedBook =
      book.opening +
      book.lines
        .filter((l) => l.counts)
        .reduce((sum, l) => sum + (l.deposit - l.payment), 0);

    expect(snap.book).toBe(expectedBook);
    expect(snap.uncleared.every((l) => l.recon !== "reconciled" && l.counts)).toBe(true);

    // Calendar day math including leap year (2024 is leap, 2026 is not).
    expect(daysOutstanding("2026-11-20", "2026-11-30")).toBe(10);
    expect(daysOutstanding("2024-02-28", "2024-03-01")).toBe(2);
    expect(daysOutstanding("2026-02-28", "2026-03-01")).toBe(1);
    expect(daysOutstanding("2026-12-05", "2026-11-30")).toBe(0);
  });
});
