import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { ghostSuffixFor, rankComboMatches } from "./combo-match.ts";

describe("QuickBooks-style combo ranking & ghost autofill", () => {
  const accounts = [
    { id: "1", name: "5100 · Repairs & Maintenance" },
    { id: "2", name: "5200 · Rent" },
    { id: "3", name: "5400 · Utilities" },
    { id: "4", name: "5900 · Office Rent Reimbursement" },
  ];

  it("ranks exact and prefix matches before mid-string substrings", () => {
    const res = rankComboMatches(accounts, "rent");
    assert.equal(res[0]?.id, "2");
    assert.equal(res[1]?.id, "4");
  });

  it("matches numeric account code prefixes immediately", () => {
    const res = rankComboMatches(accounts, "520");
    assert.equal(res[0]?.id, "2");
    assert.equal(ghostSuffixFor("520", res[0]!.name), "0 · Rent");
  });

  it("computes ghost suffix only for leading prefix matches", () => {
    assert.equal(ghostSuffixFor("bdo", "BDO Checking"), " Checking");
    assert.equal(ghostSuffixFor("rent", "5200 · Rent"), "");
    assert.equal(ghostSuffixFor("", "BDO"), "");
  });
});
