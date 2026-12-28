import { describe, expect, it } from "vitest";
import {
  addAccount,
  addBank,
  addManualJournal,
  addVendor,
  createBill,
  reassignCashBank,
  removeManualJournal,
  rescheduleCashLine,
  reverseManualJournal,
  setCashRecon,
  updateSettings,
} from "../actions";
import { BACKUP_STALE_DAYS, backupFreshness } from "../backup-freshness";
import { cpaHealthCheck } from "../cpa-check";
import { emptyBooks, SAMPLE_COMPANY_ID } from "../empty-books";
import { trialBalance } from "../ledger";
import { normalizeBooks } from "../normalize";
import { cashBook } from "../register";
import { EMPTY_VENDOR } from "../types";

describe("bookkeeper upgrades (v5.10)", () => {
  it("posts a balanced multi-line manual journal and tracks bank leg recon", () => {
    let data = emptyBooks("Test Co");
    data = addBank(data, {
      id: "bank-1",
      name: "BDO",
      nickname: "BDO",
      accountNumber: "0012-3456",
      openingBalance: 1_000_000,
      date: "2026-01-01",
    });
    const cashAcct = data.accounts.find((a) => a.bankId === "bank-1")!;
    const outVat = data.accounts.find((a) => a.code === "2200")!;
    const inVat = data.accounts.find((a) => a.code === "1300")!;

    data = addManualJournal(data, {
      date: "2026-04-20",
      description: "BIR 2550Q Q1 VAT remittance",
      lines: [
        { accountId: outVat.id, debit: 50_000, credit: 0, memo: "Output VAT" },
        { accountId: inVat.id, debit: 0, credit: 15_000, memo: "Input VAT offset" },
        { accountId: cashAcct.id, debit: 0, credit: 35_000, memo: "BDO eFPS payment" },
      ],
    });

    const manual = data.journals.find((j) => j.sourceType === "manual");
    expect(manual).toBeDefined();
    expect(manual?.lines).toHaveLength(3);
    expect(manual?.reconByBank).toEqual({ "bank-1": "pending" });
    expect(data.audit.some((a) => a.action === "manual-journal")).toBe(true);

    const tb = trialBalance(data);
    const totalDebit = tb.reduce((s, r) => s + r.debit, 0);
    const totalCredit = tb.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(totalCredit);
  });

  it("rejects unbalanced manual journals, AR/AP direct posting, and closed periods", () => {
    let data = emptyBooks("Test Co");
    const opex = data.accounts.find((a) => a.code === "5000")!;
    const equity = data.accounts.find((a) => a.code === "3000")!;
    const ar = data.accounts.find((a) => a.code === "1200")!;
    const ap = data.accounts.find((a) => a.code === "2000")!;

    expect(() =>
      addManualJournal(data, {
        date: "2026-04-20",
        description: "Unbalanced",
        lines: [
          { accountId: opex.id, debit: 10_000, credit: 0 },
          { accountId: equity.id, debit: 0, credit: 9_000 },
        ],
      }),
    ).toThrow(/balance/i);

    expect(() =>
      addManualJournal(data, {
        date: "2026-04-20",
        description: "Direct AR",
        lines: [
          { accountId: ar.id, debit: 10_000, credit: 0 },
          { accountId: equity.id, debit: 0, credit: 10_000 },
        ],
      }),
    ).toThrow(/1200/);

    expect(() =>
      addManualJournal(data, {
        date: "2026-04-20",
        description: "Direct AP",
        lines: [
          { accountId: opex.id, debit: 10_000, credit: 0 },
          { accountId: ap.id, debit: 0, credit: 10_000 },
        ],
      }),
    ).toThrow(/2000/);

    data = updateSettings(data, { closedThrough: "2026-03-31" });
    expect(() =>
      addManualJournal(data, {
        date: "2026-03-15",
        description: "Closed period entry",
        lines: [
          { accountId: opex.id, debit: 5_000, credit: 0 },
          { accountId: equity.id, debit: 0, credit: 5_000 },
        ],
      }),
    ).toThrow(/closed through/i);
  });

  it("allows AP bills to be charged to non-bank Asset accounts (e.g. equipment)", () => {
    let data = emptyBooks("Test Co");
    data = addVendor(data, { ...EMPTY_VENDOR, id: "v-1", name: "Power Mac Center" });
    data = addAccount(data, { id: "acct-equip", name: "Office Equipment", type: "asset" });

    data = createBill(data, {
      vendorId: "v-1",
      date: "2026-04-20",
      dueDate: "2026-05-05",
      amount: 120_000,
      accountId: "acct-equip",
      memo: "Workstation laptop",
      reference: "SI-8821",
      taxRate: 0,
    });

    expect(data.bills).toHaveLength(1);
    expect(data.bills[0]?.accountId).toBe("acct-equip");
    const tb = trialBalance(data);
    expect(tb.reduce((s, r) => s + r.debit, 0)).toBe(tb.reduce((s, r) => s + r.credit, 0));
  });

  it("normalizes companyTaxId, paymentInstructions, and lastBackupExportedAt safely", () => {
    const normalized = normalizeBooks({
      settings: {
        companyName: "Harbor Co",
        companyTaxId: "TIN 123-456-789-000",
        paymentInstructions: "BDO #0012-3456-7890",
        lastBackupExportedAt: "2026-04-20T08:00:00.000Z",
      },
    });
    expect(normalized.settings.companyTaxId).toBe("TIN 123-456-789-000");
    expect(normalized.settings.paymentInstructions).toBe("BDO #0012-3456-7890");
    expect(normalized.settings.lastBackupExportedAt).toBe("2026-04-20T08:00:00.000Z");

    const legacy = normalizeBooks({ settings: { companyName: "Legacy Co" } });
    expect(legacy.settings.companyTaxId).toBe("");
    expect(legacy.settings.paymentInstructions).toBe("");
    expect(legacy.settings.lastBackupExportedAt).toBe("");
    expect(SAMPLE_COMPANY_ID).toBe("co-pacific-harbor");
  });

  it("classifies backup freshness accurately around the 14-day threshold", () => {
    const now = Date.parse("2026-04-20T12:00:00.000Z");
    expect(backupFreshness("", now).state).toBe("never");
    expect(backupFreshness("not-a-date", now).state).toBe("never");

    const today = backupFreshness("2026-04-20T08:00:00.000Z", now);
    expect(today.state).toBe("fresh");
    expect(today.daysAgo).toBe(0);
    expect(today.label).toContain("today");

    const recent = backupFreshness("2026-04-07T12:00:00.000Z", now);
    expect(recent.state).toBe("fresh");
    expect(recent.daysAgo).toBe(BACKUP_STALE_DAYS - 1);

    const stale = backupFreshness("2026-04-06T12:00:00.000Z", now);
    expect(stale.state).toBe("stale");
    expect(stale.daysAgo).toBe(BACKUP_STALE_DAYS);
    expect(stale.label).toContain("overdue");
  });

  it("supports reversing and deleting manual journals, isolates multi-bank recon, and blocks duplicate banks or register mutations", () => {
    let data = emptyBooks("Test Co");
    data = addBank(data, {
      id: "bank-1",
      name: "BDO",
      nickname: "BDO",
      accountNumber: "001",
      openingBalance: 500_000,
      date: "2026-01-01",
    });
    data = addBank(data, {
      id: "bank-2",
      name: "BPI",
      nickname: "BPI",
      accountNumber: "002",
      openingBalance: 500_000,
      date: "2026-01-01",
    });
    const b1Acct = data.accounts.find((a) => a.bankId === "bank-1")!;
    const b2Acct = data.accounts.find((a) => a.bankId === "bank-2")!;
    const opex = data.accounts.find((a) => a.code === "5000")!;

    // Duplicate bank account in a single manual journal is rejected
    expect(() =>
      addManualJournal(data, {
        date: "2026-04-20",
        description: "Duplicate bank legs",
        lines: [
          { accountId: opex.id, debit: 30_000, credit: 0 },
          { accountId: b1Acct.id, debit: 0, credit: 10_000 },
          { accountId: b1Acct.id, debit: 0, credit: 20_000 },
        ],
      }),
    ).toThrow(/combine multiple lines/i);

    // Multi-bank manual journal keeps per-bank recon isolated
    data = addManualJournal(data, {
      date: "2026-04-20",
      description: "Split settlement",
      lines: [
        { accountId: opex.id, debit: 30_000, credit: 0 },
        { accountId: b1Acct.id, debit: 0, credit: 10_000 },
        { accountId: b2Acct.id, debit: 0, credit: 20_000 },
      ],
    });
    const manual = data.journals.find((j) => j.sourceType === "manual")!;

    // Reschedule / reassign from Bank Register are blocked for manual journals
    expect(() =>
      rescheduleCashLine(data, {
        kind: "expense",
        sourceId: manual.id,
        bankId: "bank-1",
        date: "2026-04-21",
      }),
    ).toThrow(/manual journal/i);
    expect(() =>
      reassignCashBank(data, {
        kind: "expense",
        sourceId: manual.id,
        fromBankId: "bank-1",
        bankId: "bank-2",
      }),
    ).toThrow(/manual journal/i);

    // Clearing Bank 1 does not pollute Bank 2 or shared journal.recon
    data = setCashRecon(data, {
      kind: "expense",
      sourceId: manual.id,
      bankId: "bank-1",
      recon: "cleared",
    });
    const afterClear = data.journals.find((j) => j.id === manual.id)!;
    expect(afterClear.reconByBank?.["bank-1"]).toBe("cleared");
    expect(afterClear.reconByBank?.["bank-2"]).toBe("pending");

    // Reverse works even when original period is closed, restores bank book parity, and blocks double reversal
    const closedData = updateSettings(data, { closedThrough: "2026-04-30" });
    expect(() => removeManualJournal(closedData, manual.id)).toThrow(/closed through/i);
    const reversed = reverseManualJournal(closedData, manual.id, "2026-05-01");
    const revEntry = reversed.journals.find(
      (j) => j.sourceType === "reversal" && j.sourceId === manual.id,
    );
    expect(revEntry).toBeDefined();
    const b1Book = cashBook(reversed, "bank-1");
    const b2Book = cashBook(reversed, "bank-2");
    expect(
      b1Book.opening +
        b1Book.lines.filter((l) => l.counts).reduce((s, l) => s + l.deposit - l.payment, 0),
    ).toBe(500_000);
    expect(
      b2Book.opening +
        b2Book.lines.filter((l) => l.counts).reduce((s, l) => s + l.deposit - l.payment, 0),
    ).toBe(500_000);
    const cpa = cpaHealthCheck(reversed, "2026-05-01");
    expect(cpa.checks.filter((c) => c.status !== "ok")).toEqual([]);
    const revCleared = setCashRecon(reversed, {
      kind: "deposit",
      sourceId: revEntry!.id,
      bankId: "bank-1",
      recon: "cleared",
    });
    const revAfterClear = revCleared.journals.find((j) => j.id === revEntry!.id)!;
    expect(revAfterClear.reconByBank?.["bank-1"]).toBe("cleared");
    expect(revAfterClear.reconByBank?.["bank-2"]).toBe("pending");
    expect(() => reverseManualJournal(reversed, manual.id, "2026-05-02")).toThrow(
      /already has a reversing entry/i,
    );

    // Deleting an open, unreconciled manual journal removes it cleanly
    const deleted = removeManualJournal(data, manual.id);
    expect(deleted.journals.some((j) => j.id === manual.id)).toBe(false);
  });

  it("blocks posting VATable AP bills to 1300 Input VAT Receivable and coerces missing arrays on normalize", () => {
    let data = emptyBooks("Test Co");
    data = addVendor(data, { ...EMPTY_VENDOR, id: "v-1", name: "Vendor" });
    const inputVat = data.accounts.find((a) => a.code === "1300")!;
    expect(() =>
      createBill(data, {
        vendorId: "v-1",
        date: "2026-04-20",
        dueDate: "2026-05-05",
        amount: 11_200,
        accountId: inputVat.id,
        memo: "Accidental VAT double debit",
        reference: "SI-1",
        taxRate: 12,
      }),
    ).toThrow(/1300/);

    const normalized = normalizeBooks({
      settings: { companyName: "Malformed Backup Co" },
      invoices: [
        {
          id: "inv-1",
          number: "INV-1",
          customerId: "c-1",
          date: "2026-01-01",
          dueDate: "2026-01-31",
          status: "sent",
          taxRate: 0,
          notes: "",
        },
      ],
      journals: [{ id: "j-1", date: "2026-01-01", description: "Empty", sourceType: "manual" }],
    });
    expect(Array.isArray(normalized.invoices[0]?.lines)).toBe(true);
    expect(Array.isArray(normalized.invoices[0]?.payments)).toBe(true);
    expect(Array.isArray(normalized.journals[0]?.lines)).toBe(true);
  });
});
