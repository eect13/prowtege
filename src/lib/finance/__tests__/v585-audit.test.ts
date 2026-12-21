import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { exportCsvSpecs } from "@/components/export-menu";
import {
  addBank,
  addDeposit,
  addExpense,
  addVendor,
  finishRecon,
  issueCheck,
  postRecurring,
  updateCheck,
  updateJournalEntry,
  upsertRecurring,
} from "../actions";
import { cpaHealthCheck } from "../cpa-check";
import { cashForecast } from "../forecast";
import { accountBalance, findAccount } from "../ledger";
import { createSeed, emptyBooks } from "../seed";
import { useFinanceStore } from "../store";
import { EMPTY_VENDOR } from "../types";

describe("v5.8.5 audit fixes: mobile downloads, modular VAT toggles & accounting integrity", () => {
  it("addCompany with explicit taxEnabled=false disables VAT modules while preserving currency and payroll", () => {
    const id = useFinanceStore.getState().addCompany("Strict Zero Tax", {
      currency: "PHP",
      taxEnabled: false,
      defaultTaxRate: 0,
    });
    const company = useFinanceStore.getState().companies[id];
    expect(company).toBeDefined();
    expect(company.settings.currency).toBe("PHP");
    expect(company.settings.taxEnabled).toBe(false);
    expect(company.settings.modulePhBirExports).toBe(false);
    expect(company.settings.modules.genericVat).toBe(false);
  });

  it("exportCsvSpecs hides VAT exports when taxEnabled=false and hasVatBalance=false, unless VAT balance exists", () => {
    const hidden = exportCsvSpecs(
      {
        taxEnabled: false,
        modulePhBirExports: true,
        modulePh13thMonth: false,
        modules: {
          usPayroll: false,
          sgCpf: false,
          genericVat: true,
          auBas: false,
          ukPaye: false,
          multiCurrency: false,
        },
      },
      "2026-12-31",
      { hasVatBalance: false },
    );
    expect(hidden.some((s) => s.label === "VAT summary CSV")).toBe(false);
    expect(hidden.some((s) => s.label === "VAT/GST workbook CSV")).toBe(false);
    expect(hidden.some((s) => s.label === "1601-C withholding CSV")).toBe(true);

    const legacyVisible = exportCsvSpecs(
      {
        taxEnabled: false,
        modulePhBirExports: true,
        modulePh13thMonth: false,
        modules: {
          usPayroll: false,
          sgCpf: false,
          genericVat: true,
          auBas: false,
          ukPaye: false,
          multiCurrency: false,
        },
      },
      "2026-12-31",
      { hasVatBalance: true },
    );
    expect(legacyVisible.some((s) => s.label === "VAT summary CSV")).toBe(true);
    expect(legacyVisible.some((s) => s.label === "VAT/GST workbook CSV")).toBe(true);
  });

  it("cashForecast does not overstate starting cash with pending checks issued on or after start", () => {
    let data = emptyBooks();
    data = addBank(data, {
      name: "Operating Bank",
      nickname: "OPB",
      accountNumber: "001",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    const bankId = data.banks[0].id;
    const expId = findAccount(data, "5000")!.id;
    data = issueCheck(data, {
      bankId,
      checkNumber: "1001",
      payee: "Vendor A",
      issueDate: "2026-03-10",
      postDate: "2026-03-15",
      amount: 25_000,
      memo: "Dated check",
      accountId: expId,
    });
    const points = cashForecast(data, 10, "2026-03-10");
    // Before 2026-03-15 post date, bank cash should remain 100,000 (not 125,000).
    expect(points[0]?.date).toBe("2026-03-10");
    expect(points[0]?.cash).toBe(100_000);
    const mar15 = points.find((p) => p.date === "2026-03-15");
    expect(mar15?.cash).toBe(75_000);
  });

  it("cpaHealthCheck reports zero false-positive begin drift on exact finished statementDate", () => {
    let data = emptyBooks();
    data = addBank(data, {
      name: "Main Checking",
      nickname: "MC",
      accountNumber: "002",
      openingBalance: 500_000,
      date: "2026-01-01",
    });
    const bankId = data.banks[0].id;
    const incId = findAccount(data, "4000")!.id;
    data = addDeposit(data, {
      bankId,
      date: "2026-01-15",
      amount: 50_000,
      accountId: incId,
      memo: "Jan",
    });
    data = addDeposit(data, {
      bankId,
      date: "2026-02-15",
      amount: 75_000,
      accountId: incId,
      memo: "Feb",
    });

    // Finish Jan reconciliation
    data = finishRecon(data, {
      bankId,
      statementDate: "2026-01-31",
      statementEnding: 550_000,
      lines: data.journals
        .filter((j) => j.date === "2026-01-15")
        .map((j) => ({ kind: "deposit" as const, sourceId: j.id })),
    });
    // Finish Feb reconciliation
    data = finishRecon(data, {
      bankId,
      statementDate: "2026-02-28",
      statementEnding: 625_000,
      lines: data.journals
        .filter((j) => j.date === "2026-02-15")
        .map((j) => ({ kind: "deposit" as const, sourceId: j.id })),
    });

    const report = cpaHealthCheck(data, "2026-02-28");
    const bankCheck = report.checks.find((c) => c.id === "bank-recon");
    expect(bankCheck?.status).toBe("ok");
    expect(bankCheck?.detail).not.toContain("begin drift");
  });

  it("postRecurring posts Input VAT on checks when taxEnabled=true and suppresses tax when taxEnabled=false", () => {
    let data = emptyBooks();
    data.settings = { ...data.settings, taxEnabled: true, defaultTaxRate: 12 };
    data = addBank(data, {
      name: "BDO",
      nickname: "BDO",
      accountNumber: "003",
      openingBalance: 200_000,
      date: "2026-01-01",
    });
    data = addVendor(data, { ...EMPTY_VENDOR, id: "v-rec", name: "Telco" });
    const bankId = data.banks[0].id;
    const expId = findAccount(data, "5000")!.id;
    const vatInId = findAccount(data, "1300")!.id;

    data = upsertRecurring(data, {
      id: "rec-chk",
      kind: "check",
      name: "Internet",
      vendorId: "v-rec",
      amount: 11_200,
      bankId,
      accountId: expId,
      memo: "Monthly",
      dayOfMonth: 5,
      nextDate: "2026-04-05",
      active: true,
      taxRate: 12,
    });
    data = postRecurring(data, "rec-chk");
    expect(accountBalance(data, vatInId)).toBe(1_200);

    // Turn taxEnabled OFF and post recurring bill & check -> tax must be suppressed cleanly.
    data = { ...data, settings: { ...data.settings, taxEnabled: false } };
    data = upsertRecurring(data, {
      id: "rec-bill",
      kind: "bill",
      name: "Power",
      vendorId: "v-rec",
      amount: 11_200,
      bankId: "",
      accountId: expId,
      memo: "Monthly",
      dayOfMonth: 10,
      nextDate: "2026-04-10",
      active: true,
      taxRate: 12,
    });
    data = postRecurring(data, "rec-bill");
    data = postRecurring(data, "rec-chk");
    expect(accountBalance(data, vatInId)).toBe(1_200);
  });

  it("memo-only edits preserve legacy untagged 1300 Input VAT lines on checks and direct expenses", () => {
    let data = createSeed();
    const bankId = data.banks[0].id;
    const expId = findAccount(data, "5000")!.id;
    const vatInId = findAccount(data, "1300")!.id;
    const vatBefore = accountBalance(data, vatInId);

    data = issueCheck(data, {
      bankId,
      checkNumber: "9901",
      payee: "Legacy Check",
      issueDate: "2026-12-02",
      postDate: "2026-12-02",
      amount: 11_200,
      memo: "orig chk",
      accountId: expId,
      taxRate: 12,
    });
    const chk = data.checks.find((c) => c.checkNumber === "9901")!;
    // Strip stored taxRate to simulate a legacy untagged 1300 Input VAT record
    data = {
      ...data,
      checks: data.checks.map((c) => (c.id === chk.id ? { ...c, taxRate: undefined } : c)),
    };
    data = updateCheck(data, chk.id, { memo: "updated chk memo" });
    const chkJournal = data.journals.find((j) => j.id === chk.journalId)!;
    expect(chkJournal.lines.some((l) => l.accountId === vatInId && l.debit === 1_200)).toBe(true);

    data = addExpense(data, {
      bankId,
      date: "2026-12-03",
      amount: 11_200,
      accountId: expId,
      description: "Legacy Exp",
      memo: "orig exp",
      taxRate: 12,
    });
    const expJournal = data.journals.find(
      (j) => j.sourceType === "expense" && j.description === "Legacy Exp",
    )!;
    data = {
      ...data,
      journals: data.journals.map((j) =>
        j.id === expJournal.id ? { ...j, taxRate: undefined } : j,
      ),
    };
    data = updateJournalEntry(data, expJournal.id, { memo: "updated exp memo" });
    const afterExp = data.journals.find((j) => j.id === expJournal.id)!;
    expect(afterExp.lines.some((l) => l.accountId === vatInId && l.debit === 1_200)).toBe(true);
    expect(accountBalance(data, vatInId) - vatBefore).toBe(2_400);
  });

  it("Android release ProGuard rules and pack script keep @JavascriptInterface bridge intact", () => {
    const proPath = resolve(
      process.cwd(),
      "src-tauri",
      "gen",
      "android",
      "app",
      "proguard-rules.pro",
    );
    const packPath = resolve(process.cwd(), "scripts", "pack-android.mjs");
    const ktPath = resolve(
      process.cwd(),
      "src-tauri",
      "gen",
      "android",
      "app",
      "src",
      "main",
      "java",
      "app",
      "prowtege",
      "desktop",
      "MainActivity.kt",
    );
    const pack = readFileSync(packPath, "utf8");
    expect(pack).toContain("@android.webkit.JavascriptInterface");
    expect(pack).toContain("MainActivity$ProwtegeAndroidBridge");
    expect(pack).toContain("prowtege-android-activity-v10");
    expect(pack).toContain("MediaStore.Downloads");

    if (existsSync(proPath)) {
      const pro = readFileSync(proPath, "utf8");
      expect(pro).toContain("@android.webkit.JavascriptInterface");
      expect(pro).toContain("MainActivity$ProwtegeAndroidBridge");
    }
    if (existsSync(ktPath)) {
      const kt = readFileSync(ktPath, "utf8");
      expect(kt).toContain("prowtege-android-activity-v10");
      expect(kt).toContain("MediaStore.Downloads");
    }
  });
});
