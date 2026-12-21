import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { arAging, apAging } from "../aging";
import { createInvoice, updateSettings } from "../actions";
import {
  backupPayload,
  billRows,
  checkRegisterRows,
  customerRows,
  invoiceRows,
  ledgerRows,
  parseBackupFile,
  receiptRows,
  toCsv,
  vendorRows,
  workspaceBackupPayload,
} from "../export";
import { formatCompact, formatMoney } from "../format";
import { balanceForAccount, computeAccountTotals, getFinanceIndex } from "../index-cache";
import {
  accountBalance,
  bankBookBalance,
  bookByBankId,
  customerOpenBalance,
  incomeStatement,
  invoiceBalance,
  invoiceTotal,
  openPayables,
  openReceivables,
  trialBalance,
  vatBalances,
  vendorOpenBalance,
} from "../ledger";
import { employeeYtdGross, postedEmployeePays, wageBasesForBooks } from "../tax/payroll-posts";
import { stripDangerousKeys } from "../schemas";
import { createSeed } from "../seed";
import { useFinanceStore } from "../store";
import { parseYearArchive, YEAR_ARCHIVE_KIND } from "../year-archive";

describe("Phase 3 index cache & cached formatters", () => {
  it("matches single-pass trialBalance, P&L, VAT, AR/AP, aging, payroll & exports on seed and mutated data", () => {
    const seed = createSeed();
    const idx = getFinanceIndex(seed);
    assert.equal(getFinanceIndex(seed), idx, "WeakMap should cache index by FinanceData identity");

    const arAcct = idx.accountsByCode.get("1200");
    assert.ok(arAcct);
    assert.equal(
      accountBalance(seed, arAcct.id),
      balanceForAccount(arAcct, computeAccountTotals(seed)),
    );

    const tb = trialBalance(seed);
    const totalDebit = tb.reduce((s, r) => s + r.debit, 0);
    const totalCredit = tb.reduce((s, r) => s + r.credit, 0);
    assert.equal(totalDebit, totalCredit);
    assert.ok(totalDebit > 0);

    const pl = incomeStatement(seed);
    assert.equal(pl.net, pl.income - pl.expense);

    const vat = vatBalances(seed);
    assert.equal(vat.netPayable, vat.output - vat.input);

    const bankMap = bookByBankId(seed);
    for (const b of seed.banks) {
      assert.equal(bankMap[b.id], bankBookBalance(seed, b.id));
    }

    const arSum = seed.customers.reduce((s, c) => s + customerOpenBalance(seed, c.id), 0);
    assert.equal(arSum, openReceivables(seed));
    assert.equal(
      arAging(seed, "2099-12-31").reduce((s, r) => s + r.amount, 0),
      openReceivables(seed, "2099-12-31"),
    );

    const apSum = seed.vendors.reduce((s, v) => s + vendorOpenBalance(seed, v.id), 0);
    assert.equal(apSum, openPayables(seed));
    assert.equal(
      apAging(seed, "2099-12-31").reduce((s, r) => s + r.amount, 0),
      openPayables(seed, "2099-12-31"),
    );

    // Mutate books -> new FinanceData reference invalidates WeakMap entry automatically
    const next = createInvoice(seed, {
      customerId: seed.customers[0].id,
      date: "2026-12-03",
      dueDate: "2026-12-18",
      lines: [{ id: "l1", description: "Phase 3 consulting", quantity: 2, unitPrice: 25_000 }],
      status: "sent",
    });
    const createdInv = next.invoices[next.invoices.length - 1];
    assert.ok(createdInv);
    assert.notEqual(getFinanceIndex(next), idx);
    assert.equal(invoiceTotal(next, createdInv.id), invoiceBalance(next, createdInv.id));
    assert.ok(openReceivables(next) > openReceivables(seed));

    // Payroll wageBasesForBooks matches individual employeeYtdGross
    const year = Number(
      next.checks.find((c) => Boolean(c.employeeId))?.issueDate.slice(0, 4) || "2026",
    );
    const bases = wageBasesForBooks(next, year);
    for (const b of bases) {
      if (b.source === "posted") {
        assert.equal(
          b.ytdGross,
          employeeYtdGross(next, b.employeeId, `${year}-01-01`, `${year}-12-31`),
        );
      }
    }
    assert.ok(postedEmployeePays(next, "2000-01-01", "2099-12-31").length >= 0);

    // Export row builders produce non-empty valid rows via FinanceIndex
    assert.ok(ledgerRows(next).length > 0);
    assert.ok(checkRegisterRows(next).length > 0);
    assert.ok(invoiceRows(next).length > 0);
    assert.ok(customerRows(next).length > 0);
    assert.ok(vendorRows(next).length > 0);
    assert.ok(receiptRows(next).length > 0);
    assert.ok(billRows(next).length > 0);
  });

  it("caches Intl.NumberFormat without altering formatting or fallback output", () => {
    assert.equal(
      formatMoney(123456, "PHP", { useThousandSeparators: true, decimalPlaces: 2 }),
      formatMoney(123456, "PHP", { useThousandSeparators: true, decimalPlaces: 2 }),
    );
    const noGroup = formatMoney(123456, "USD", { useThousandSeparators: false, decimalPlaces: 2 });
    assert.ok(!noGroup.includes(","));
    const jpy = formatMoney(12300, "JPY");
    assert.ok(!jpy.includes(".00"));
    const fallback = formatMoney(-5000, "BAD_CUR", {
      useThousandSeparators: true,
      decimalPlaces: 2,
    });
    assert.match(fallback, /-50\.00 BAD_CUR$/);
    const compact = formatCompact(1_500_000, "PHP");
    assert.ok(compact.length > 0);
  });
});

describe("Phase 3 security: CSV escaping, Zod backup validation & prototype stripping", () => {
  it("escapes CSV formula injection vectors while keeping numeric and plain negative decimals intact", () => {
    const csv = toCsv([
      {
        eq: "=CMD|' /C calc'!A0",
        plus: "+1+1",
        at: "@SUM(A1:A2)",
        tabEq: "\t=1+1",
        crPlus: "\r+2",
        minusFormula: "-SUM(A1)",
        minusExpr: "-1+1",
        negNum: -125.5,
        negStr: "-125.50",
        withCr: "line1\rline2",
      },
    ]);
    const body = csv
      .replace(/^\uFEFF/, "")
      .split("\n")
      .slice(1)
      .join("\n");
    assert.ok(body.includes("'=CMD|' /C calc'!A0"));
    assert.ok(body.includes("'+1+1"));
    assert.ok(body.includes("'@SUM(A1:A2)"));
    assert.ok(body.includes("'\t=1+1"));
    assert.ok(body.includes('"\'\r+2"'));
    assert.ok(body.includes("'-SUM(A1)"));
    assert.ok(body.includes("'-1+1"));
    assert.ok(body.includes(",-125.5,"));
    assert.ok(body.includes(",-125.50,"));
    assert.ok(body.includes('"line1\rline2"'));
  });

  it("rejects arbitrary or malformed JSON backups and strips prototype-pollution keys", () => {
    const badInputs = [
      "null",
      "123",
      "[]",
      "{}",
      '{"foo":"bar"}',
      '{"accounts":"not-an-array"}',
      '{"kind":"finance-manager-backup","companies":{}}',
      '{"kind":"finance-manager-company"}',
    ];
    for (const bad of badInputs) {
      assert.throws(() => parseBackupFile(bad), /backup|companies|valid/i);
    }

    const seed = createSeed();
    const companyJson = backupPayload(seed);
    const parsedCompany = parseBackupFile(companyJson);
    assert.equal(parsedCompany.type, "company");
    assert.equal(parsedCompany.data.customers.length, seed.customers.length);

    const wsJson = workspaceBackupPayload({
      companies: { c1: seed },
      companyOrder: ["c1"],
      activeCompanyId: "c1",
    });
    const parsedWs = parseBackupFile(wsJson);
    assert.equal(parsedWs.type, "workspace");
    assert.ok(parsedWs.companies.c1);

    // Inject __proto__, constructor, prototype in JSON payload
    const pollutedJson = companyJson.replace(
      `"customers": [`,
      `"__proto__": {"polluted": true}, "constructor": {"x": 1}, "prototype": {"y": 2}, "customers": [`,
    );
    const sanitized = stripDangerousKeys(JSON.parse(pollutedJson) as Record<string, unknown>);
    assert.equal(Object.prototype.hasOwnProperty.call(sanitized, "__proto__"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(sanitized, "constructor"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(sanitized, "prototype"), false);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    const parsedClean = parseBackupFile(pollutedJson);
    assert.equal(parsedClean.type, "company");
    assert.equal(Object.prototype.hasOwnProperty.call(parsedClean.data, "__proto__"), false);
  });

  it("validates packed year archives and strips dangerous keys", () => {
    assert.throws(() => parseYearArchive("{}"), /packed year file/i);
    assert.throws(
      () => parseYearArchive(`{"kind":"${YEAR_ARCHIVE_KIND}","through":"bad"}`),
      /through date/i,
    );
    assert.throws(
      () =>
        parseYearArchive(`{"kind":"${YEAR_ARCHIVE_KIND}","through":"2025-12-31","journals":"bad"}`),
      /invalid data/i,
    );
    const valid = parseYearArchive(
      `{"kind":"${YEAR_ARCHIVE_KIND}","through":"2025-12-31","__proto__":{"pwn":1},"journals":[]}`,
    );
    assert.equal(valid.through, "2025-12-31");
    assert.equal(Object.prototype.hasOwnProperty.call(valid, "__proto__"), false);
  });
});

describe("Phase 3 structural-sharing undo", () => {
  it("preserves prior snapshots immutably across mutations, undo, and redo", async () => {
    await useFinanceStore.getState().ensureBooks();
    const initial = useFinanceStore.getState();
    const initialCount = initial.companies[initial.activeCompanyId].customers.length;
    const initialName = initial.companies[initial.activeCompanyId].settings.companyName;

    useFinanceStore.getState().addCustomer({
      name: "Structural Undo Test Co",
      contact: "Alex",
      email: "alex@example.com",
      phone: "555-0100",
      address: "1 Main",
      terms: "Net 30",
      notes: "",
      sortOrder: initialCount,
    });
    useFinanceStore.getState().updateSettings({ companyName: "Renamed Co" });

    assert.equal(
      useFinanceStore.getState().companies[initial.activeCompanyId].customers.length,
      initialCount + 1,
    );
    assert.equal(
      useFinanceStore.getState().companies[initial.activeCompanyId].settings.companyName,
      "Renamed Co",
    );

    // Verify pure updateSettings action also returns distinct top-level data without mutating previous snapshot
    const afterAdd = useFinanceStore.getState().undoStack.at(-1)?.data;
    assert.ok(afterAdd);
    const updated = updateSettings(afterAdd, { companyName: "Temp" });
    assert.notEqual(updated.settings, afterAdd.settings);

    const undone1 = useFinanceStore.getState().undo();
    assert.ok(undone1);
    assert.equal(
      useFinanceStore.getState().companies[initial.activeCompanyId].settings.companyName,
      initialName,
    );
    assert.equal(
      useFinanceStore.getState().companies[initial.activeCompanyId].customers.length,
      initialCount + 1,
    );

    const undone2 = useFinanceStore.getState().undo();
    assert.ok(undone2);
    assert.equal(
      useFinanceStore.getState().companies[initial.activeCompanyId].customers.length,
      initialCount,
    );

    const redone = useFinanceStore.getState().redo();
    assert.ok(redone);
    assert.equal(
      useFinanceStore.getState().companies[initial.activeCompanyId].customers.length,
      initialCount + 1,
    );
  });
});
