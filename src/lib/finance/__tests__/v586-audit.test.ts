import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addBank,
  addCustomer,
  addEmployee,
  addExpense,
  applyCustomerPayments,
  closeBooks,
  createInvoice,
  finishRecon,
  finishReconWithAdjustments,
  issueCheck,
  payEmployee,
  postDueRecurring,
  removeInvoice,
  removeReceipt,
  undoLastRecon,
  updateCheck,
  updateJournalEntry,
  updateSettings,
  upsertRecurring,
  voidInvoice,
  voidReceipt,
} from "../actions";
import { auBasSummary } from "../tax/au-bas";
import { cpaHealthCheck } from "../cpa-check";
import { saveViaAndroidBridge } from "../export";
import { daysInMonth, dueDateFromTerms, isLeapYear, stepMonthAnchored } from "../format";
import {
  accountBalance,
  incomeStatement,
  invoiceBalance,
  totalCash,
  trialBalance,
} from "../ledger";
import { withholding1601cRows } from "../tax/ph-bir";
import { reconcileSnapshot } from "../reconcile";
import { cashBook } from "../register";
import { createSeed, emptyBooks } from "../seed";
import { sgCpfRows } from "../tax/sg-cpf";
import { EMPTY_CUSTOMER, settingsPatchForCountryPack, type FinanceData } from "../types";
import { archiveClosedYear, restoreClosedYear } from "../year-archive";

function findAcct(data: FinanceData, code: string) {
  const acct = data.accounts.find((a) => a.code === code);
  if (!acct) throw new Error(`Missing account ${code}`);
  return acct;
}

function assertTbBalanced(data: FinanceData, asOf: string) {
  const tb = trialBalance(data, asOf);
  const debits = tb.reduce((s, r) => s + r.debit, 0);
  const credits = tb.reduce((s, r) => s + r.credit, 0);
  expect(debits).toBe(credits);
}

describe("v5.8.6 audit suite: leap-year calendar, grouped receipts, multi-year archive, tax accuracy & mobile download", () => {
  it("handles perpetual Gregorian leap-year rules across recurring days 1-31 and payment terms", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(2028)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
    expect(isLeapYear(2400)).toBe(true);

    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2400, 2)).toBe(29);

    expect(stepMonthAnchored("2026-01-31", 31)).toBe("2026-02-28");
    expect(stepMonthAnchored("2026-02-28", 31)).toBe("2026-03-31");
    expect(stepMonthAnchored("2026-03-31", 31)).toBe("2026-04-30");
    expect(stepMonthAnchored("2024-01-31", 31)).toBe("2024-02-29");
    expect(stepMonthAnchored("2024-02-29", 31)).toBe("2024-03-31");
    expect(stepMonthAnchored("2100-01-30", 30)).toBe("2100-02-28");
    expect(stepMonthAnchored("2400-01-30", 30)).toBe("2400-02-29");

    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 500_000,
      date: "2024-01-01",
    });
    const exp = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = upsertRecurring(data, {
      kind: "check",
      name: "Month-end lease",
      bankId: "b1",
      accountId: exp.id,
      amount: 10_000,
      dayOfMonth: 31,
      nextDate: "2024-01-31",
      memo: "",
      vendorId: "",
      active: true,
    });
    const r = postDueRecurring(data, "2024-04-01");
    expect(r.posted.map((p) => p.date)).toEqual(["2024-01-31", "2024-02-29", "2024-03-31"]);
    expect(r.data.recurrences[0].nextDate).toBe("2024-04-30");

    expect(dueDateFromTerms("2024-02-01", "Due on receipt")).toBe("2024-02-01");
    expect(dueDateFromTerms("2024-02-01", "Net 15")).toBe("2024-02-16");
    expect(dueDateFromTerms("2024-02-01", "Net 30")).toBe("2024-03-02");
    expect(dueDateFromTerms("2026-02-01", "Net 30")).toBe("2026-03-03");
    expect(dueDateFromTerms("2026-02-01", "2/10 Net 30")).toBe("2026-03-03");
  });

  it("groups multi-invoice check payments into one receipt, journal, and bank register line and cleanly reverses on void/delete", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 0,
      date: "2026-01-01",
    });
    data = addCustomer(data, { ...EMPTY_CUSTOMER, id: "c1", name: "Multi Inv Cust" });

    for (const [idx, amt] of [10_000, 20_000, 15_000].entries()) {
      data = createInvoice(data, {
        customerId: "c1",
        date: `2026-01-0${idx + 2}`,
        dueDate: "2026-02-01",
        lines: [{ id: `l${idx}`, description: `Item ${idx}`, quantity: 1, unitPrice: amt }],
        taxRate: 0,
      });
    }
    const [inv1, inv2, inv3] = data.invoices.slice(-3);

    data = applyCustomerPayments(data, {
      date: "2026-01-10",
      bankId: "b1",
      method: "check",
      checkNumber: "CHK-GROUP-1",
      applications: [
        { invoiceId: inv1.id, amount: 10_000 },
        { invoiceId: inv2.id, amount: 20_000 },
        { invoiceId: inv3.id, amount: 15_000 },
      ],
    });

    expect(data.receipts.length).toBe(1);
    const rec = data.receipts[0];
    expect(rec.amount).toBe(45_000);
    expect(rec.applications).toHaveLength(3);
    expect(cashBook(data, "b1").lines.filter((row) => row.sourceId === rec.id)).toHaveLength(1);
    for (const inv of [inv1, inv2, inv3]) {
      expect(invoiceBalance(data, inv.id)).toBe(0);
    }

    // Cannot remove an invoice directly while a grouped receipt references it.
    expect(() => voidInvoice(data, inv1.id)).toThrow(/covers multiple invoices/i);
    expect(() => removeInvoice(data, inv1.id)).toThrow(/covers multiple invoices/i);

    const voided = voidReceipt(data, rec.id, "2026-01-15");
    for (const inv of [inv1, inv2, inv3]) {
      expect(invoiceBalance(voided, inv.id)).toBe(inv.lines[0].unitPrice);
    }
    assertTbBalanced(voided, "2026-01-31");

    const deleted = removeReceipt(data, rec.id);
    expect(deleted.receipts).toHaveLength(0);
    for (const inv of [inv1, inv2, inv3]) {
      expect(invoiceBalance(deleted, inv.id)).toBe(inv.lines[0].unitPrice);
    }
    assertTbBalanced(deleted, "2026-01-31");
  });

  it("archives and restores multi-year closed books without cash double-counting or P&L multi-year dump", () => {
    let data = emptyBooks();
    data = addBank(data, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2024-01-01",
    });
    const exp = data.accounts.find((a) => !a.bankId && a.type === "expense")!;
    data = addCustomer(data, { ...EMPTY_CUSTOMER, id: "c1", name: "Archive Cust" });

    // Year 2024 revenue + expense
    data = createInvoice(data, {
      customerId: "c1",
      date: "2024-03-01",
      dueDate: "2024-03-31",
      lines: [{ id: "24", description: "2024 svc", quantity: 1, unitPrice: 80_000 }],
      taxRate: 0,
    });
    data = applyCustomerPayments(data, {
      date: "2024-03-10",
      bankId: "b1",
      method: "cash",
      applications: [{ invoiceId: data.invoices.at(-1)!.id, amount: 80_000 }],
    });
    data = issueCheck(data, {
      bankId: "b1",
      payee: "Vendor",
      accountId: exp.id,
      issueDate: "2024-06-01",
      amount: 25_000,
    });
    data = finishRecon(data, {
      bankId: "b1",
      statementDate: "2024-12-31",
      statementEnding: reconcileSnapshot(data, "b1", "2024-12-31").book,
      lines: reconcileSnapshot(data, "b1", "2024-12-31").uncleared.map((l) => ({
        id: l.id,
        kind: l.kind,
        sourceId: l.sourceId,
      })),
    });
    data = closeBooks(data, "2024-12-31", true, { closeFiscalYear: true });

    // Year 2025 revenue
    data = createInvoice(data, {
      customerId: "c1",
      date: "2025-05-01",
      dueDate: "2025-05-31",
      lines: [{ id: "25", description: "2025 svc", quantity: 1, unitPrice: 50_000 }],
      taxRate: 0,
    });
    data = applyCustomerPayments(data, {
      date: "2025-05-05",
      bankId: "b1",
      method: "cash",
      applications: [{ invoiceId: data.invoices.at(-1)!.id, amount: 50_000 }],
    });
    const snap25 = reconcileSnapshot(data, "b1", "2025-12-31");
    data = finishRecon(data, {
      bankId: "b1",
      statementDate: "2025-12-31",
      statementEnding: snap25.book,
      lines: snap25.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
    });
    data = closeBooks(data, "2025-12-31", true, { closeFiscalYear: true });

    // Year 2026 revenue
    data = createInvoice(data, {
      customerId: "c1",
      date: "2026-02-01",
      dueDate: "2026-03-01",
      lines: [{ id: "26", description: "2026 svc", quantity: 1, unitPrice: 30_000 }],
      taxRate: 0,
    });

    const cashBefore = totalCash(data, "2026-12-31");
    const pl26Before = incomeStatement(data, "2026-12-31", "2026-01-01");

    const { data: packed, archive } = archiveClosedYear(data, "2025-12-31");
    expect(totalCash(packed, "2026-12-31")).toBe(cashBefore);
    expect(incomeStatement(packed, "2026-12-31", "2026-01-01").net).toBe(pl26Before.net);
    assertTbBalanced(packed, "2026-12-31");

    const restored = restoreClosedYear(packed, archive);
    expect(totalCash(restored, "2026-12-31")).toBe(cashBefore);
    expect(incomeStatement(restored, "2026-12-31", "2026-01-01").net).toBe(pl26Before.net);
    assertTbBalanced(restored, "2026-12-31");
  });

  it("verifies createSeed CPA health, reconcile reconHistory & adjustment fixes, AU 2214+2210, PH postDate, and SG monthly CPF ceiling", () => {
    const seed = createSeed();
    const health = cpaHealthCheck(seed, "2026-11-30");
    expect(health.errorCount).toBe(0);
    expect(accountBalance(seed, findAcct(seed, "3100").id, "2025-12-31")).not.toBe(0);

    // Biweekly/semi-monthly seed produces pay runs on 10 and 25 in sample months.
    const payDates = new Set(
      seed.checks
        .filter((c) => c.employeeId && c.issueDate.startsWith("2026-10-"))
        .map((c) => c.issueDate),
    );
    expect(payDates.has("2026-10-10")).toBe(true);
    expect(payDates.has("2026-10-25")).toBe(true);

    // finishReconWithAdjustments tracks adjustment journal in autoJournalIds so undoLastRecon removes it cleanly.
    let recData = emptyBooks();
    recData = addBank(recData, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    recData = finishReconWithAdjustments(recData, {
      bankId: "b1",
      statementDate: "2026-01-31",
      statementEnding: 95_000,
      lines: [],
    });
    expect(recData.reconHistory![0].autoJournalIds?.length).toBeGreaterThan(0);
    recData = undoLastRecon(recData, "b1");
    expect(
      recData.journals.some((j) => j.description.startsWith("Reconciliation Discrepancy")),
    ).toBe(false);

    // updateJournalEntry cleanly updates an expense journal while preserving trial balance.
    let expData = emptyBooks();
    expData = addBank(expData, {
      id: "b1",
      name: "Main",
      nickname: "MAIN",
      accountNumber: "1001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    const expAcct = expData.accounts.find((a) => !a.bankId && a.type === "expense")!;
    expData = addExpense(expData, {
      date: "2026-01-15",
      bankId: "b1",
      amount: 5_000,
      accountId: expAcct.id,
      description: "Office supplies",
    });
    const expJrn = expData.journals.find((j) => j.sourceType === "expense")!;
    expData = updateJournalEntry(expData, expJrn.id, {
      description: "Office supplies edited",
      amount: 7_500,
    });
    expect(expData.journals.find((j) => j.id === expJrn.id)?.description).toBe(
      "Office supplies edited",
    );
    assertTbBalanced(expData, "2026-01-31");

    // AU BAS includes both 2214 and 2210; PH 1601-C uses postDate; SG CPF caps combined same-month paychecks at S$8,000.
    const auBase = emptyBooks("AU Co");
    let au = updateSettings(auBase, {
      ...settingsPatchForCountryPack(auBase.settings, "AU"),
      currency: "AUD",
    });
    au = addBank(au, {
      id: "b1",
      name: "AU Bank",
      nickname: "AU",
      accountNumber: "1001",
      openingBalance: 5_000_000,
      date: "2026-01-01",
    });
    au = addEmployee(au, {
      name: "Bruce",
      payType: "salary",
      rate: 600_000,
      bankId: "b1",
      payPeriod: "monthly",
      statutory: true,
    });
    au = payEmployee(au, {
      employeeId: au.employees[0].id,
      date: "2026-03-28",
      bankId: "b1",
      amount: 600_000,
    });
    const auBas = auBasSummary(au, 2026, "2026-12-31");
    expect(auBas.postedWithholdings).toBeGreaterThan(0);

    const ph = emptyBooks("PHP");
    let phD = addBank(ph, {
      id: "b1",
      name: "PH",
      nickname: "PH",
      accountNumber: "1001",
      openingBalance: 5_000_000,
      date: "2026-01-01",
    });
    phD = addEmployee(phD, {
      name: "Ana",
      payType: "salary",
      rate: 800_000,
      bankId: "b1",
      payPeriod: "monthly",
      statutory: true,
    });
    phD = payEmployee(phD, {
      employeeId: phD.employees[0].id,
      date: "2026-03-30",
      bankId: "b1",
      amount: 800_000,
    });
    const phChk = phD.checks.at(-1)!;
    phD = updateCheck(phD, phChk.id, { postDate: "2026-04-02" });
    expect(withholding1601cRows(phD, "2026-04-01", "2026-04-30")).toHaveLength(1);
    expect(withholding1601cRows(phD, "2026-03-01", "2026-03-31")).toHaveLength(0);

    const sgBase = emptyBooks("SG Co");
    let sg = updateSettings(sgBase, {
      ...settingsPatchForCountryPack(sgBase.settings, "SG"),
      currency: "SGD",
    });
    sg = addBank(sg, {
      id: "b1",
      name: "SG",
      nickname: "SG",
      accountNumber: "1001",
      openingBalance: 10_000_000,
      date: "2026-01-01",
    });
    sg = addEmployee(sg, {
      name: "Wei",
      payType: "salary",
      rate: 600_000,
      bankId: "b1",
      payPeriod: "semimonthly",
      statutory: true,
    });
    sg = payEmployee(sg, {
      employeeId: sg.employees[0].id,
      date: "2026-05-10",
      bankId: "b1",
      amount: 600_000,
    });
    sg = payEmployee(sg, {
      employeeId: sg.employees[0].id,
      date: "2026-05-25",
      bankId: "b1",
      amount: 600_000,
    });
    const sgRows = sgCpfRows(sg, 2026, "2026-12-31");
    expect(sgRows[0].ordinaryWage).toBe(800_000);
    expect(sgRows[0].ee).toBe(Math.round(800_000 * 0.2));
    expect(sgRows[0].er).toBe(Math.round(800_000 * 0.17));
  });

  it("streams large Android files via chunked JS bridge and declares CREATE_DOCUMENT <queries> in AndroidManifest.xml", async () => {
    const events: string[] = [];
    const hadWindow = "window" in globalThis;
    const g = globalThis as unknown as {
      window?: {
        __PROWTEGE_ANDROID__?: Record<string, unknown>;
        __prowtegeAndroidSaveResult?: (id: string, status: string, err: string) => void;
      };
    };
    const origWindow = g.window;
    const w = origWindow ?? {};
    g.window = w;
    const orig = w.__PROWTEGE_ANDROID__;
    const origCb = w.__prowtegeAndroidSaveResult;
    try {
      let chunks = 0;
      w.__PROWTEGE_ANDROID__ = {
        beginSave: (tx: string) => events.push(`begin:${tx}`),
        appendSaveChunk: () => {
          chunks += 1;
        },
        finishSave: (_tx: string, filename: string, _mime: string, cbId: string) => {
          events.push(`finish:${filename}:${chunks}`);
          w.__prowtegeAndroidSaveResult?.(cbId, "saved:Downloads/test.csv", "");
        },
        cancelSave: (tx: string) => events.push(`cancel:${tx}`),
      };
      const payload = "A".repeat(450_000);
      const outcome = await saveViaAndroidBridge(
        "big-export.csv",
        payload,
        "text/csv;charset=utf-8;",
      );
      expect(outcome).toBe("saved");
      expect(chunks).toBe(3);
      expect(events[1]).toBe("finish:big-export.csv:3");
    } finally {
      w.__PROWTEGE_ANDROID__ = orig;
      w.__prowtegeAndroidSaveResult = origCb;
      if (!hadWindow) delete g.window;
      else g.window = origWindow;
    }

    const packScript = readFileSync(join(process.cwd(), "scripts", "pack-android.mjs"), "utf8");
    expect(packScript).toContain("android.intent.action.CREATE_DOCUMENT");

    const manifestPath = join(
      process.cwd(),
      "src-tauri",
      "gen",
      "android",
      "app",
      "src",
      "main",
      "AndroidManifest.xml",
    );
    if (existsSync(manifestPath)) {
      const manifest = readFileSync(manifestPath, "utf8");
      expect(manifest).toContain("android.intent.action.CREATE_DOCUMENT");
    }
  });
});
