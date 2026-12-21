import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { addBank, addSafekeepingForBank, issueCheck, transferBanks } from "../actions.ts";
import { bankDailyBalanceForecast } from "../forecast.ts";
import { emptyBooks } from "../seed.ts";

describe("bankDailyBalanceForecast", () => {
  it("tracks per-bank daily ending balances across configurable days, handles transfers & -SK filter, and skips voided checks", () => {
    let data = emptyBooks();
    data = addBank(data, {
      name: "BDO Unibank",
      nickname: "BDO",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-11-01",
    });
    data = addBank(data, {
      name: "UnionBank",
      nickname: "UB",
      accountNumber: "2002",
      openingBalance: 50_000,
      date: "2026-11-01",
    });
    const bdo = data.banks.find((b) => b.nickname === "BDO")!;
    const ub = data.banks.find((b) => b.nickname === "UB")!;
    const expenseAcct = data.accounts.find((a) => a.type === "expense")!;
    data = addSafekeepingForBank(data, bdo.id);
    const bdoSk = data.banks.find((b) => b.nickname === "BDO-SK")!;

    // Pending check out of BDO on day 2 (-200.00), transfer BDO -> UB on day 3 (150.00), receipt via BDO-SK ignored when includeSafekeeping=false
    data = issueCheck(data, {
      bankId: bdo.id,
      accountId: expenseAcct.id,
      payee: "Vendor A",
      issueDate: "2026-11-29",
      amount: 20_000,
    });
    data = transferBanks(data, {
      fromBankId: bdo.id,
      toBankId: ub.id,
      date: "2026-11-30",
      amount: 15_000,
    });

    const matrix = bankDailyBalanceForecast(data, 5, "2026-11-28", { includeSafekeeping: true });
    assert.equal(matrix.days, 5);
    assert.equal(matrix.rows.length, 5);
    assert.equal(matrix.banks.length, 3);
    assert.ok(matrix.banks.some((b) => b.id === bdoSk.id));

    // Day 0 (2026-11-28): no activity -> opening balances
    assert.equal(matrix.rows[0]!.balances[bdo.id], 100_000);
    assert.equal(matrix.rows[0]!.balances[ub.id], 50_000);
    assert.equal(matrix.rows[0]!.total, 150_000);

    // Day 1 (2026-11-29): -20,000 check clears BDO
    assert.equal(matrix.rows[1]!.balances[bdo.id], 80_000);
    assert.equal(matrix.rows[1]!.balances[ub.id], 50_000);
    assert.equal(matrix.rows[1]!.total, 130_000);

    // Day 2 (2026-11-30): 15,000 transfer BDO -> UB leaves Total unchanged at 130,000
    assert.equal(matrix.rows[2]!.balances[bdo.id], 65_000);
    assert.equal(matrix.rows[2]!.balances[ub.id], 65_000);
    assert.equal(matrix.rows[2]!.total, 130_000);

    // Exclude -SK accounts cleanly
    const noSk = bankDailyBalanceForecast(data, 14, "2026-11-28", { includeSafekeeping: false });
    assert.equal(noSk.days, 14);
    assert.equal(noSk.banks.length, 2);
    assert.ok(!noSk.banks.some((b) => b.isSafekeeping));
  });
});
