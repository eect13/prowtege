import { describe, it, beforeEach } from "vitest";
import assert from "node:assert/strict";
import {
  addBank,
  addSafekeepingForBank,
  bumpCheckCounter,
  createBill,
  createCashSale,
  finishRecon,
  issueCheck,
  payBill,
  postDueRecurring,
  removeReceipt,
  transferBanks,
  updateBank,
  updateBillPayment,
  updateBillRecord,
  updateCheck,
  updateJournalEntry,
  setCheckStatus,
  voidBill,
  voidReceipt,
  addExpense,
} from "../actions.ts";
import { safekeepingCash, spendableCash, totalCash, trialBalance } from "../ledger.ts";
import { POST_TABS } from "../../../components/post/post-types.ts";
import {
  backupPayload,
  COMPANY_FILE_KIND,
  parseBackupFile,
  trialBalanceRows,
  WORKSPACE_BACKUP_KIND,
} from "../export.ts";
import { normalizeBooks } from "../normalize.ts";
import { cashBook, datePresetRange } from "../register.ts";
import { adaptiveUndoLimit, UNDO_MAX } from "../store.ts";
import { readStoragePref, removeStoragePref, writeStoragePref } from "../../storage-keys.ts";
import {
  readPayeeAccount,
  rememberPayeeAccount,
  resolveInMode,
  resolveOutMode,
  tabFromCashLine,
} from "../../../components/post/post-types.ts";
import type { FinanceData } from "../types.ts";

function bankEnding(books: FinanceData, bankId: string): number {
  const res = cashBook(books, bankId);
  return res.opening + res.lines.reduce((s, l) => s + l.deposit - l.payment, 0);
}

function fixtureBooks(): FinanceData {
  return normalizeBooks({
    settings: { companyName: "Test Co", currency: "PHP", fiscalYearStart: 1 },
    banks: [
      {
        id: "bank-op",
        name: "BPI Operating",
        nickname: "Operating",
        accountNumber: "101",
        openingBalance: 0,
        accountId: "acc-op",
        archived: false,
      },
      {
        id: "bank-sav",
        name: "BDO Reserve",
        nickname: "Reserve",
        accountNumber: "202",
        openingBalance: 0,
        accountId: "acc-sav",
        archived: false,
      },
    ],
    accounts: [
      {
        id: "acc-op",
        code: "1000",
        name: "Cash — Operating",
        type: "asset",
        bankId: "bank-op",
        system: true,
      },
      {
        id: "acc-sav",
        code: "1010",
        name: "Cash — Reserve",
        type: "asset",
        bankId: "bank-sav",
        system: true,
      },
      { id: "acc-equip", code: "1500", name: "Equipment", type: "asset" },
      {
        id: "acc-equity",
        code: "3000",
        name: "Opening Balance Equity",
        type: "equity",
        system: true,
      },
      {
        id: "acc-sales",
        code: "4000",
        name: "Sales & Service Income",
        type: "income",
        system: true,
      },
      { id: "acc-exp", code: "5500", name: "Office Expense", type: "expense", system: true },
    ],
  });
}

describe("audit & workflow fixes", () => {
  beforeEach(() => {
    if (typeof window !== "undefined") {
      window.localStorage.clear();
    }
  });

  it("supports per-bank -SK safekeeping accounts linked to a parent bank and transfers to deposit", () => {
    let books = fixtureBooks();
    books = addSafekeepingForBank(books, "bank-op");
    const sk = books.banks.find((b) => b.isSafekeeping && b.parentBankId === "bank-op");
    assert.ok(sk, "-SK bank created");
    assert.equal(sk.nickname, "Operating-SK");
    assert.throws(() => addSafekeepingForBank(books, "bank-op"), /already has/i);

    books = createCashSale(books, {
      date: "2026-06-01",
      bankId: sk.id,
      receivedFrom: "Northwind Client",
      method: "check",
      checkNumber: "CHK-8801",
      lines: [{ description: "PDC held in Operating-SK", quantity: 1, unitPrice: 250000 }],
    });
    assert.equal(spendableCash(books), 0);
    assert.equal(safekeepingCash(books), 250000);
    assert.equal(totalCash(books), 250000);

    books = transferBanks(books, {
      fromId: sk.id,
      toId: "bank-op",
      date: "2026-06-15",
      amount: 250000,
      memo: "Deposit Operating-SK → Operating",
    });
    assert.equal(safekeepingCash(books), 0);
    assert.equal(spendableCash(books), 250000);
    assert.equal(bankEnding(books, "bank-op"), 250000);
  });

  it("supports adding custom safekeeping bank toggles and voiding/removing receipts", () => {
    let books = fixtureBooks();
    books = addBank(books, {
      name: "BPI — Safekeeping",
      nickname: "Reserve-SK",
      accountNumber: "Safekeeping",
      openingBalance: 0,
      isSafekeeping: true,
      parentBankId: "bank-sav",
    });
    const sk = books.banks.find((b) => b.nickname === "Reserve-SK")!;
    assert.equal(sk.isSafekeeping, true);
    books = createCashSale(books, {
      date: "2026-06-01",
      bankId: sk.id,
      receivedFrom: "Walk-in Payer",
      method: "check",
      checkNumber: "CHK-11",
      lines: [{ description: "Counter check", quantity: 1, unitPrice: 10000 }],
    });
    const id = books.receipts[0].id;
    books = voidReceipt(books, id);
    assert.equal(books.receipts[0].status, "void");
    books = removeReceipt(books, id);
    assert.equal(books.receipts.length, 0);
  });

  it("issues standalone checks without a vendor and supports alphanumeric check numbers", () => {
    let books = fixtureBooks();
    books = issueCheck(books, {
      bankId: "bank-op",
      payee: "City Treasurer",
      checkNumber: "CHK-2026A",
      issueDate: "2026-06-02",
      postDate: "2026-06-02",
      amount: 75000,
      memo: "Permit & Asset",
      accountId: "acc-equip",
    });
    assert.equal(books.checks.length, 1);
    assert.equal(books.checks[0].payee, "City Treasurer");
    assert.equal(books.checks[0].checkNumber, "CHK-2026A");
    assert.equal(books.checks[0].vendorId, undefined);
    assert.equal(books.checks[0].accountId, "acc-equip");
    assert.equal(books.nextNumbers.check["bank-op"], 1);
    assert.equal(bankEnding(books, "bank-op"), -75000);

    assert.equal(bumpCheckCounter(10, ""), 11);
    assert.equal(bumpCheckCounter(10, "BPI/2026-05"), 10);
    assert.equal(bumpCheckCounter(10, "0025"), 26);
  });

  it("records standalone cash sales with card or echeck reference without customerId", () => {
    let books = fixtureBooks();
    books = createCashSale(books, {
      date: "2026-06-03",
      bankId: "bank-op",
      receivedFrom: "Counter Sale",
      method: "card",
      checkNumber: "AUTH-991",
      lines: [{ description: "Walk-in service", quantity: 1, unitPrice: 120000 }],
      notes: "Paid at desk",
    });
    assert.equal(books.receipts.length, 1);
    assert.equal(books.receipts[0].receivedFrom, "Counter Sale");
    assert.equal(books.receipts[0].method, "card");
    assert.equal(bankEnding(books, "bank-op"), 120000);
  });

  it("syncs linked cash account name on bank rename and resets recon when moving check banks", () => {
    let books = fixtureBooks();
    books = updateBank(books, "bank-op", { nickname: "Main Checking" });
    const cashAcct = books.accounts.find((a) => a.id === "acc-op");
    assert.equal(cashAcct?.name, "Cash — Main Checking");

    books = issueCheck(books, {
      bankId: "bank-op",
      payee: "Utility Co",
      issueDate: "2026-06-04",
      postDate: "2026-06-04",
      amount: 50000,
      accountId: "acc-exp",
      memo: "Power",
    });
    const chkId = books.checks[0].id;
    books = setCheckStatus(books, chkId, "cleared");
    assert.equal(books.checks[0].status, "cleared");
    books = updateCheck(books, chkId, { bankId: "bank-sav" });
    assert.equal(books.checks[0].bankId, "bank-sav");
    assert.equal(books.checks[0].recon, "pending");
    assert.equal(books.checks[0].status, "pending");
  });

  it("caches cashBook per immutable snapshot, scales undo limits cleanly, and preserves backup & key migration compatibility", () => {
    const books = fixtureBooks();
    const first = cashBook(books, "bank-op");
    const second = cashBook(books, "bank-op");
    assert.equal(first, second);

    const mutated = addExpenseSimple(books);
    assert.notEqual(cashBook(mutated, "bank-op"), first);

    assert.equal(adaptiveUndoLimit({ journals: [] }), UNDO_MAX);
    assert.equal(adaptiveUndoLimit({ journals: new Array(6000) }), 40);
    assert.equal(adaptiveUndoLimit({ journals: new Array(25000) }), 20);

    assert.equal(WORKSPACE_BACKUP_KIND, "prowtege-backup");
    assert.equal(COMPANY_FILE_KIND, "prowtege-company");
    const json = backupPayload(books);
    assert.equal(parseBackupFile(json).type, "company");
    const legacyJson = json.replace(`"${COMPANY_FILE_KIND}"`, '"finance-manager-company"');
    assert.equal(parseBackupFile(legacyJson).type, "company");

    if (typeof window !== "undefined") {
      window.localStorage.setItem("finance-manager-demo-pref", "list");
      assert.equal(readStoragePref("prowtege-demo-pref"), "list");
      writeStoragePref("prowtege-demo-pref", "grid");
      assert.equal(window.localStorage.getItem("prowtege-demo-pref"), "grid");
      assert.equal(window.localStorage.getItem("finance-manager-demo-pref"), null);
      removeStoragePref("prowtege-demo-pref");
      assert.equal(readStoragePref("prowtege-demo-pref"), null);
    }
  });

  it("resolves minimal Post Out/In modes and caps payee account memory", () => {
    assert.equal(resolveOutMode({ billId: "b1", checkNumber: "100" }), "bill-pay");
    assert.equal(resolveOutMode({ checkNumber: "CHK-9" }), "check");
    assert.equal(resolveOutMode({ checkNumber: "" }), "expense");

    assert.equal(resolveInMode({ receivedFrom: "", method: "cash" }), "deposit");
    assert.equal(resolveInMode({ receivedFrom: "Walk-in", method: "cash" }), "cash-sale");
    assert.equal(resolveInMode({ receivedFrom: "", method: "card" }), "cash-sale");

    assert.equal(
      tabFromCashLine({ kind: "transfer" } as Parameters<typeof tabFromCashLine>[0]),
      "transfer",
    );
    assert.equal(
      tabFromCashLine({ kind: "deposit" } as Parameters<typeof tabFromCashLine>[0]),
      "in",
    );
    assert.equal(
      tabFromCashLine({ kind: "receipt" } as Parameters<typeof tabFromCashLine>[0]),
      "in",
    );
    assert.equal(
      tabFromCashLine({ kind: "payment" } as Parameters<typeof tabFromCashLine>[0]),
      "in",
    );
    assert.equal(
      tabFromCashLine({ kind: "check" } as Parameters<typeof tabFromCashLine>[0]),
      "out",
    );
    assert.equal(
      tabFromCashLine({ kind: "expense" } as Parameters<typeof tabFromCashLine>[0]),
      "out",
    );

    if (typeof window !== "undefined") {
      for (let i = 0; i < 310; i += 1) {
        rememberPayeeAccount(`Vendor ${i}`, `acc-${i}`);
      }
      assert.equal(readPayeeAccount("vendor 309"), "acc-309");
      const raw = JSON.parse(
        window.localStorage.getItem("prowtege-payee-accounts") ?? "{}",
      ) as Record<string, unknown>;
      assert.equal(Object.keys(raw).length, 300);
    }
  });

  it("keeps datePresetRange('all') unbounded, postDueRecurring a no-op when 0 due, and filters trialBalanceRows asOf", () => {
    assert.deepEqual(datePresetRange("all"), { from: "", to: "" });

    let books = fixtureBooks();
    const res = postDueRecurring(books, "2026-06-30");
    assert.equal(res.posted.length, 0);
    assert.equal(res.data, books);

    books = issueCheck(books, {
      bankId: "bank-op",
      payee: "Later Vendor",
      issueDate: "2026-07-10",
      postDate: "2026-07-10",
      amount: 10000,
      accountId: "acc-exp",
      memo: "July expense",
    });
    const juneRows = trialBalanceRows(books, "2026-06-30");
    assert.ok(juneRows.length > 0);
    assert.ok(juneRows.every((r) => r.Debit === 0 && r.Credit === 0));
    const julyRows = trialBalanceRows(books, "2026-07-15");
    assert.ok(julyRows.some((r) => r.Debit === 100 || r.Credit === 100));
  });

  it("supports unlocked edits (reconciled reset, transfer legs, bill payment, voided restore) with balanced journals and v5 quarter/Post presets", () => {
    assert.deepEqual(
      POST_TABS.map((t) => t.id),
      ["out", "in", "transfer"],
    );
    assert.deepEqual(datePresetRange("quarter", "2026-11-15"), {
      from: "2026-10-01",
      to: "2026-12-31",
    });

    let books = fixtureBooks();
    // 1) Expense account + bank edit & reconciled reset on allowReconciled
    books = addExpense(books, {
      bankId: "bank-op",
      date: "2026-06-10",
      amount: 12000,
      accountId: "acc-exp",
      memo: "Office power",
    });
    const expId = books.journals.at(-1)!.id;
    books = finishRecon(books, {
      bankId: "bank-op",
      statementDate: "2026-06-30",
      statementEnding: bankEnding(books, "bank-op"),
      lines: [{ kind: "expense", sourceId: expId }],
    });
    assert.throws(() => updateJournalEntry(books, expId, { amount: 15000 }), /reconciled/i);
    books = updateJournalEntry(books, expId, {
      amount: 15000,
      bankId: "bank-sav",
      allowReconciled: true,
    });
    const editedExp = books.journals.find((j) => j.id === expId)!;
    assert.equal(editedExp.recon, "pending");
    assert.equal(
      editedExp.lines.reduce((s, l) => s + l.debit, 0),
      15000,
    );
    assert.equal(
      editedExp.lines.reduce((s, l) => s + l.credit, 0),
      15000,
    );

    // 2) Transfer From/To bank edit + third bank target
    books = normalizeBooks({
      ...books,
      vendors: [
        ...books.vendors,
        { id: "v-1", name: "Vendor 1", email: "", phone: "", address: "", notes: "" },
      ],
      banks: [
        ...books.banks,
        {
          id: "bank-3",
          name: "Petty",
          nickname: "Petty",
          accountNumber: "103",
          openingBalance: 0,
          accountId: "acc-petty",
          archived: false,
        },
      ],
      accounts: [
        ...books.accounts,
        { id: "acc-petty", code: "1030", name: "Petty", type: "asset", bankId: "bank-3" },
        { id: "acc-ap", code: "2000", name: "Accounts Payable", type: "liability", system: true },
      ],
    });
    books = transferBanks(books, {
      fromId: "bank-op",
      toId: "bank-sav",
      date: "2026-06-11",
      amount: 5000,
      memo: "Xfer",
    });
    const xferId = books.journals.at(-1)!.id;
    books = updateJournalEntry(books, xferId, {
      fromBankId: "bank-sav",
      toBankId: "bank-3",
      amount: 7500,
      allowReconciled: true,
    });
    const xfer = books.journals.find((j) => j.id === xferId)!;
    assert.ok(xfer.lines.some((l) => l.accountId === "acc-sav" && l.credit === 7500));
    assert.ok(xfer.lines.some((l) => l.accountId === "acc-petty" && l.debit === 7500));

    // 3) Bill payment edit + voided bill keep-void sync vs restore
    books = createBill(books, {
      vendorId: "v-1",
      date: "2026-06-12",
      dueDate: "2026-06-30",
      amount: 40000,
      accountId: "acc-exp",
      memo: "Vendor bill",
    });
    const billId = books.bills.at(-1)!.id;
    books = payBill(books, { billId, date: "2026-06-13", amount: 20000, bankId: "bank-op" });
    const payId = books.bills.at(-1)!.payments[0].id;
    books = updateBillPayment(books, billId, payId, {
      amount: 40000,
      bankId: "bank-sav",
      allowReconciled: true,
    });
    assert.equal(books.bills.find((b) => b.id === billId)!.status, "paid");

    // 4) Voided bill edit (keep void keeps net zero; restore removes reversal)
    books = createBill(books, {
      vendorId: "v-1",
      date: "2026-06-14",
      dueDate: "2026-06-30",
      amount: 30000,
      accountId: "acc-exp",
      memo: "Void test",
    });
    const voidBillId = books.bills.at(-1)!.id;
    books = voidBill(books, voidBillId, "2026-06-14");
    books = updateBillRecord(books, voidBillId, { amount: 35000, memo: "Updated while void" });
    assert.equal(books.bills.find((b) => b.id === voidBillId)!.status, "void");
    const tbWhileVoid = trialBalance(books);
    assert.equal(
      tbWhileVoid.reduce((s, r) => s + r.debit, 0),
      tbWhileVoid.reduce((s, r) => s + r.credit, 0),
    );
    books = updateBillRecord(books, voidBillId, { amount: 35000, restore: true });
    assert.equal(books.bills.find((b) => b.id === voidBillId)!.status, "open");
    const tbRestored = trialBalance(books);
    assert.equal(
      tbRestored.reduce((s, r) => s + r.debit, 0),
      tbRestored.reduce((s, r) => s + r.credit, 0),
    );
  });
});

function addExpenseSimple(books: FinanceData): FinanceData {
  return issueCheck(books, {
    bankId: "bank-op",
    payee: "Supplies",
    issueDate: "2026-06-05",
    postDate: "2026-06-05",
    amount: 5000,
    accountId: "acc-exp",
    memo: "Paper",
  });
}
