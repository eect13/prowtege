import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  addBank,
  addCustomer,
  addDeposit,
  addExpense,
  addVendor,
  closeBooks,
  createBill,
  createCashSale,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  recordInvoicePayment,
  setCheckStatus,
  transferBanks,
  updateSettings,
  voidBill,
  voidInvoice,
  voidReceipt,
} from "../actions";
import { backupPayload, parseBackupFile } from "../export";
import {
  bankBookBalance,
  customerOpenBalance,
  openPayables,
  openReceivables,
  trialBalance,
  vendorOpenBalance,
} from "../ledger";
import { bookBalanceOn, reconBeginning, unclearedLines } from "../reconcile";
import { createSeed, emptyBooks } from "../seed";
import type { FinanceData } from "../types";

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertAccountingInvariants(data: FinanceData, stepLabel: string) {
  for (const j of data.journals) {
    let debit = 0;
    let credit = 0;
    for (const line of j.lines) {
      assert.ok(
        Number.isSafeInteger(line.debit) && line.debit >= 0,
        `${stepLabel}: invalid debit ${line.debit} on journal ${j.id}`,
      );
      assert.ok(
        Number.isSafeInteger(line.credit) && line.credit >= 0,
        `${stepLabel}: invalid credit ${line.credit} on journal ${j.id}`,
      );
      debit += line.debit;
      credit += line.credit;
    }
    assert.equal(debit, credit, `${stepLabel}: unbalanced journal ${j.id} (${debit} != ${credit})`);
  }

  const tb = trialBalance(data);
  const tbDebit = tb.reduce((s, r) => s + r.debit, 0);
  const tbCredit = tb.reduce((s, r) => s + r.credit, 0);
  assert.equal(tbDebit, tbCredit, `${stepLabel}: trial balance out of balance`);

  for (const bank of data.banks) {
    if (bank.archived) continue;
    assert.equal(
      bookBalanceOn(data, bank.id, "2099-12-31"),
      bankBookBalance(data, bank.id),
      `${stepLabel}: cashBook mismatch on ${bank.nickname}`,
    );
  }

  const arByCustomer = data.customers.reduce((s, c) => s + customerOpenBalance(data, c.id), 0);
  assert.equal(arByCustomer, openReceivables(data), `${stepLabel}: AR subledger mismatch`);

  const apByVendor = data.vendors.reduce((s, v) => s + vendorOpenBalance(data, v.id), 0);
  assert.equal(apByVendor, openPayables(data), `${stepLabel}: AP subledger mismatch`);
}

describe("Phase 5 property-based accounting invariants", () => {
  it("preserves double-entry, cash-book, subledger & backup round-trip invariants across 150 randomized operations", () => {
    const rand = mulberry32(20261126);
    const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
    const cents = (minDollars = 10, maxDollars = 2500) =>
      (minDollars + Math.floor(rand() * (maxDollars - minDollars + 1))) * 100;
    const futureDate = (dayOffset: number) => {
      const mOffset = Math.floor(dayOffset / 28);
      const year = 2026 + (mOffset >= 1 ? 1 : 0);
      const month = mOffset === 0 ? 12 : mOffset;
      const day = 1 + (dayOffset % 28);
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    };

    let data = createSeed();
    const closedThrough = data.settings.closedThrough;
    assert.ok(!closedThrough || closedThrough < "2026-12-01");

    const liveBanks = data.banks.filter((b) => !b.archived);
    const expenseAccounts = data.accounts.filter((a) => a.type === "expense");
    assert.ok(liveBanks.length >= 2);
    assert.ok(expenseAccounts.length >= 1);

    let applied = 0;
    for (let step = 0; step < 150; step += 1) {
      const date = futureDate(step % 56);
      const dueDate = futureDate((step % 56) + 14);
      const bank = pick(liveBanks);
      const customer = pick(data.customers);
      const vendor = pick(data.vendors);
      const expenseAcct = pick(expenseAccounts);
      const op = step % 12;

      if (op === 0 || op === 1) {
        data = createInvoice(data, {
          customerId: customer.id,
          date,
          dueDate,
          status: step % 5 === 0 ? "draft" : "sent",
          lines: [
            {
              id: `l-${step}`,
              description: `Item ${step}`,
              quantity: 1 + (step % 3),
              unitPrice: cents(50, 800),
            },
          ],
        });
        applied += 1;
      } else if (op === 2) {
        const openInv = data.invoices.find(
          (i) => i.date >= "2026-12-01" && (i.status === "sent" || i.status === "partial"),
        );
        if (openInv) {
          data = recordInvoicePayment(data, {
            invoiceId: openInv.id,
            bankId: bank.id,
            date: date < openInv.date ? openInv.date : date,
            amount: cents(25, 1000),
            method: "cash",
          });
          applied += 1;
        }
      } else if (op === 3) {
        const voidableInv = data.invoices.find(
          (i) => i.date >= "2026-12-01" && i.status !== "void" && i.payments.length === 0,
        );
        if (voidableInv) {
          data = voidInvoice(data, voidableInv.id, date);
          applied += 1;
        }
      } else if (op === 4) {
        data = createBill(data, {
          vendorId: vendor.id,
          accountId: expenseAcct.id,
          date,
          dueDate,
          amount: cents(40, 1200),
          memo: `Bill ${step}`,
        });
        applied += 1;
      } else if (op === 5) {
        const openBill = data.bills.find(
          (b) => b.date >= "2026-12-01" && (b.status === "open" || b.status === "partial"),
        );
        if (openBill) {
          data = payBill(data, {
            billId: openBill.id,
            bankId: bank.id,
            date: date < openBill.date ? openBill.date : date,
            amount: cents(25, 900),
          });
          applied += 1;
        }
      } else if (op === 6) {
        const voidableBill = data.bills.find(
          (b) => b.date >= "2026-12-01" && b.status !== "void" && b.payments.length === 0,
        );
        if (voidableBill) {
          data = voidBill(data, voidableBill.id, date);
          applied += 1;
        }
      } else if (op === 7) {
        data = createCashSale(data, {
          bankId: bank.id,
          customerId: customer.id,
          date,
          method: "cash",
          lines: [
            {
              id: `cs-${step}`,
              description: `Cash sale ${step}`,
              quantity: 1,
              unitPrice: cents(30, 500),
            },
          ],
        });
        applied += 1;
      } else if (op === 8) {
        const voidableRcp = data.receipts.find(
          (r) => r.date >= "2026-12-01" && r.status !== "void" && r.recon !== "reconciled",
        );
        if (voidableRcp) {
          data = voidReceipt(data, voidableRcp.id, date);
          applied += 1;
        }
      } else if (op === 9) {
        data = issueCheck(data, {
          bankId: bank.id,
          vendorId: vendor.id,
          accountId: expenseAcct.id,
          issueDate: date,
          postDate: date,
          amount: cents(30, 900),
          memo: `Check ${step}`,
        });
        applied += 1;
      } else if (op === 10) {
        const chk = data.checks.find(
          (c) => c.issueDate >= "2026-12-01" && c.status === "pending" && c.recon !== "reconciled",
        );
        if (chk) {
          data = setCheckStatus(data, chk.id, step % 2 === 0 ? "cleared" : "voided", date);
          applied += 1;
        } else {
          data = addDeposit(data, {
            bankId: bank.id,
            date,
            amount: cents(50, 600),
            memo: `Dep ${step}`,
          });
          applied += 1;
        }
      } else {
        const otherBank = liveBanks.find((b) => b.id !== bank.id)!;
        if (step % 2 === 0) {
          data = addExpense(data, {
            bankId: bank.id,
            accountId: expenseAcct.id,
            date,
            amount: cents(15, 400),
            memo: `Exp ${step}`,
          });
        } else {
          data = transferBanks(data, {
            fromId: bank.id,
            toId: otherBank.id,
            date,
            amount: cents(20, 500),
            memo: `Xfer ${step}`,
          });
        }
        applied += 1;
      }

      assertAccountingInvariants(data, `step-${step}`);
    }

    assert.ok(applied >= 100);

    // Backup payload round-trip preserves exact accounting totals
    const parsed = parseBackupFile(backupPayload(data));
    assert.equal(parsed.type, "company");
    const restored = parsed.data;
    assertAccountingInvariants(restored, "backup-roundtrip");

    const tbOrig = trialBalance(data).reduce((s, r) => s + r.debit, 0);
    const tbRestored = trialBalance(restored).reduce((s, r) => s + r.debit, 0);
    assert.equal(tbRestored, tbOrig);
    assert.equal(openReceivables(restored), openReceivables(data));
    assert.equal(openPayables(restored), openPayables(data));
    for (const bank of liveBanks) {
      assert.equal(bankBookBalance(restored, bank.id), bankBookBalance(data, bank.id));
    }
  });

  it("enforces closed-period lock vs audited override while keeping reconciled statements immutable", () => {
    let data = emptyBooks();
    data = addBank(data, {
      name: "Operating Checking",
      nickname: "Operating",
      accountNumber: "1001",
      openingBalance: 100_000,
    });
    data = addCustomer(data, {
      name: "Cust One",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 30",
      notes: "",
      sortOrder: 0,
    });
    data = addVendor(data, {
      name: "Vend One",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 30",
      notes: "",
      accountNumber: "",
      sortOrder: 0,
    });

    const bank = data.banks[0];
    const customer = data.customers[0];
    const vendor = data.vendors[0];
    const expenseAcct = data.accounts.find((a) => a.type === "expense")!;

    // Post activity and finish statement reconciliation through 2026-01-31
    data = issueCheck(data, {
      bankId: bank.id,
      vendorId: vendor.id,
      accountId: expenseAcct.id,
      issueDate: "2026-01-15",
      postDate: "2026-01-15",
      amount: 25_000,
      memo: "Jan vendor check",
    });
    const recCheck = data.checks[0];
    const unc = unclearedLines(data, bank.id, "2026-01-31");
    const begin = reconBeginning(data, bank.id, "2026-01-31");
    const tickedNet = unc.reduce((s, l) => s + l.deposit - l.payment, 0);
    data = finishRecon(data, {
      bankId: bank.id,
      statementDate: "2026-01-31",
      statementEnding: begin + tickedNet,
      lines: unc.map((l) => ({ kind: l.kind, sourceId: l.sourceId })),
    });

    // Simulate closed period through 2026-02-28
    data = updateSettings(data, { closedThrough: "2026-02-28", allowEditClosedPeriods: false });

    assert.throws(
      () =>
        createCashSale(data, {
          bankId: bank.id,
          customerId: customer.id,
          date: "2026-02-10",
          method: "cash",
          lines: [{ id: "cs1", description: "Blocked backdate", quantity: 1, unitPrice: 10_000 }],
        }),
      /closed/i,
    );

    // Enable override -> backdated post succeeds and emits closed-override audit event
    data = updateSettings(data, { allowEditClosedPeriods: true });
    data = createCashSale(data, {
      bankId: bank.id,
      customerId: customer.id,
      date: "2026-02-10",
      method: "cash",
      lines: [{ id: "cs2", description: "Allowed override", quantity: 1, unitPrice: 10_000 }],
    });
    assert.ok(data.audit.some((ev) => ev.action === "closed-override"));
    assertAccountingInvariants(data, "after-closed-override");

    // Reconciled bank check stays strictly locked even while allowEditClosedPeriods is true
    assert.throws(
      () => setCheckStatus(data, recCheck.id, "voided", "2026-02-10"),
      /reconciled|unlock/i,
    );

    // closeBooks still refuses closing an already-closed earlier date
    assert.throws(() => closeBooks(data, "2026-01-31", true), /Already closed/i);
  });
});
