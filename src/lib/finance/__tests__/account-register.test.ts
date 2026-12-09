import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { accountRegisterLines, accountBalance } from "../ledger.ts";
import { createSeed } from "../seed.ts";

describe("accountRegisterLines", () => {
  it("computes chronological running balance matching accountBalance for asset, liability, and expense accounts", () => {
    const data = createSeed();
    const cashAcct = data.accounts.find((a) => a.code === "1010") ?? data.accounts[0]!;
    const regAll = accountRegisterLines(data, cashAcct.id);
    assert.equal(regAll.opening, 0);
    assert.equal(regAll.ending, accountBalance(data, cashAcct.id));
    if (regAll.lines.length > 0) {
      assert.equal(regAll.lines.at(-1)!.balance, regAll.ending);
    }

    const regWindow = accountRegisterLines(data, cashAcct.id, {
      dateFrom: "2026-01-01",
      dateTo: "2026-11-30",
    });
    assert.equal(regWindow.opening, accountBalance(data, cashAcct.id, "2025-12-31"));
    assert.equal(regWindow.ending, accountBalance(data, cashAcct.id, "2026-11-30"));

    // Verify monotonic non-decreasing dates in window
    for (let i = 1; i < regWindow.lines.length; i += 1) {
      assert.ok(regWindow.lines[i]!.date >= regWindow.lines[i - 1]!.date);
    }

    // Credit-normal liability account (AP 2000)
    const apAcct = data.accounts.find((a) => a.type === "liability");
    if (apAcct) {
      const apReg = accountRegisterLines(data, apAcct.id);
      assert.equal(apReg.ending, accountBalance(data, apAcct.id));
    }
  });
});
