import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { postDueRecurring } from "../actions.ts";
import { deskCloseLine } from "../close.ts";
import { cashForecast } from "../forecast.ts";
import { formatDate } from "../format.ts";
import { invoiceBalance, safekeepingCash, spendableCash, totalCash } from "../ledger.ts";
import { normalizeBooks } from "../normalize.ts";
import { parseForecastDays } from "../types.ts";
import { createSeed, emptyBooks, isOutdatedPacificHarborSample } from "../seed.ts";

describe("Pacific Harbor sample", () => {
  const data = createSeed();
  const docs = data.invoices.length + data.bills.length + data.receipts.length + data.checks.length;

  it("is a 5-year Philippine trading house with 5 banks + 5 -SK vaults, 100 customers, 50 vendors, 30 staff, reconciled & closed through Nov 2026", () => {
    assert.equal(data.settings.companyName, "Pacific Harbor Trading");
    assert.equal(data.customers.length, 100, `customers ${data.customers.length}`);
    assert.equal(data.vendors.length, 50, `vendors ${data.vendors.length}`);
    assert.equal(data.employees.length, 30, `employees ${data.employees.length}`);
    assert.ok(
      data.employees.some((e) => e.active === false),
      "one inactive employee",
    );
    assert.ok(data.employees.filter((e) => e.payType === "hourly").length >= 5, "hourly mix");
    assert.ok(docs >= 2000, `documents ${docs}`);
    assert.equal(data.settings.closedThrough, "2026-11-30");
    assert.equal(data.closeHistory.length, 15);
    assert.equal(data.reconHistory.length, 150);
    assert.equal(data.banks.length, 10);
    assert.equal(data.banks.filter((b) => !b.isSafekeeping).length, 5);
    assert.equal(data.banks.filter((b) => b.isSafekeeping).length, 5);
    assert.ok(!data.banks.some((b) => b.id === "bank-safe"));
    assert.ok(
      data.banks.some(
        (b) => b.id === "bank-bdo-sk" && b.isSafekeeping && b.parentBankId === "bank-bdo",
      ),
    );
    assert.ok(!data.receipts.some((r) => r.kind === "safekeep" || r.status === "held"));
    assert.ok(safekeepingCash(data) > 0, "safekeeping vaults hold pending checks");
    assert.ok(spendableCash(data) > 0, "operating banks hold positive cash");
    assert.equal(totalCash(data), spendableCash(data) + safekeepingCash(data));
    assert.equal(emptyBooks().banks.length, 0);
  });

  it("posts realistic per-employee PH payroll across 2022–2026 with recurring items due in Dec 2026", () => {
    const payBudget = data.budgetItems.find((b) => b.id === "bud-pay");
    assert.ok(payBudget && payBudget.amount >= 38_000_000, `budget ${payBudget?.amount}`);
    const empChecks = data.checks.filter((c) => Boolean(c.employeeId));
    assert.ok(empChecks.length >= 1000, `employee paychecks ${empChecks.length}`);
    assert.ok(
      data.recurrences.every((r) => r.nextDate >= "2026-12-01"),
      "seeded periods already posted",
    );
    assert.equal(postDueRecurring(data, "2026-11-27").posted.length, 0);
  });

  it("does not forecast budget cash that the month already posted", () => {
    const points = cashForecast(data, 40, "2026-11-20");
    const dec1 = points.find((p) => p.date === "2026-12-01");
    assert.ok(dec1);
    const pending = data.checks
      .filter((c) => c.status === "pending" && (c.postDate || c.issueDate) === "2026-12-01")
      .reduce((s, c) => s + c.amount, 0);
    const bills = data.bills
      .filter((b) => (b.status === "open" || b.status === "partial") && b.dueDate === "2026-12-01")
      .reduce((s, b) => s + b.amount, 0);
    assert.ok(dec1.outflows >= pending + bills);
    const dueThatDay = data.invoices
      .filter((i) => (i.status === "sent" || i.status === "partial") && i.dueDate === "2026-12-01")
      .reduce((s, i) => s + invoiceBalance(data, i.id), 0);
    assert.ok(dec1.inflows >= dueThatDay);
  });

  it("forecast length follows the chosen horizon", () => {
    assert.equal(parseForecastDays(60), 60);
    assert.equal(parseForecastDays(7), 90);
    assert.equal(cashForecast(data, 30, "2026-11-20").length, 30);
    assert.equal(cashForecast(data, 180, "2026-11-20").length, 180);
  });

  it("every journal balances", () => {
    for (const j of data.journals) {
      const debit = j.lines.reduce((s, l) => s + l.debit, 0);
      const credit = j.lines.reduce((s, l) => s + l.credit, 0);
      assert.equal(debit, credit, j.id);
    }
  });

  it("marks fresh seed as current and boutique sizes as outdated", () => {
    assert.equal(isOutdatedPacificHarborSample(data), false);
    assert.equal(
      isOutdatedPacificHarborSample({
        customers: Array(19),
        vendors: Array(10),
        employees: Array(3),
        invoices: Array(400),
        bills: Array(300),
        receipts: Array(200),
        checks: Array(100),
      }),
      true,
    );
    assert.equal(
      isOutdatedPacificHarborSample({
        customers: Array(39),
        vendors: Array(30),
        employees: Array(14),
        invoices: Array(500),
        bills: Array(400),
        receipts: Array(400),
        checks: Array(500),
        budgetItems: [{ id: "bud-pay", amount: 25_280_000 }],
      }),
      true,
    );
    assert.equal(
      isOutdatedPacificHarborSample({
        customers: Array(39),
        vendors: Array(30),
        employees: Array(14),
        invoices: Array(500),
        bills: Array(400),
        receipts: Array(400),
        checks: Array(500),
        budgetItems: [{ id: "bud-pay", amount: 38_000_000 }],
        recurrences: [{ id: "rec-pay1", nextDate: "2026-09-13" }],
      }),
      true,
    );
  });
});

describe("forecast honesty", () => {
  function books() {
    return normalizeBooks({
      settings: { companyName: "Gap Co", currency: "PHP", forecastDays: 90 },
      banks: [
        {
          id: "bank-op",
          name: "Operating",
          nickname: "Operating",
          accountNumber: "1",
          openingBalance: 1_000_000,
          accountId: "acc-op",
          archived: false,
        },
      ],
      accounts: [
        {
          id: "acc-op",
          code: "1000",
          name: "Cash",
          type: "asset",
          bankId: "bank-op",
          system: true,
        },
        { id: "acc-ar", code: "1200", name: "AR", type: "asset", system: true },
        { id: "acc-sales", code: "4000", name: "Sales", type: "income", system: true },
        { id: "acc-pay", code: "5300", name: "Payroll", type: "expense", system: true },
        { id: "acc-eq", code: "3000", name: "Equity", type: "equity", system: true },
      ],
      customers: [
        {
          id: "c1",
          name: "Buyer",
          contact: "",
          email: "",
          phone: "",
          address: "",
          terms: "",
          notes: "",
          sortOrder: 0,
        },
      ],
      budgetItems: [
        {
          id: "sales",
          name: "Trade sales",
          kind: "inflow",
          amount: 1_000,
          cadence: "monthly",
          startMonth: "2026-01",
          accountId: "acc-sales",
        },
        {
          id: "pay",
          name: "Payroll",
          kind: "outflow",
          amount: 200,
          cadence: "monthly",
          startMonth: "2026-01",
          accountId: "acc-pay",
        },
      ],
      invoices: [
        {
          id: "inv-old",
          number: "1",
          customerId: "c1",
          date: "2026-08-01",
          dueDate: "2026-08-15",
          status: "sent",
          taxRate: 0,
          notes: "",
          journalId: "",
          lines: [{ id: "l1", description: "Old", quantity: 1, unitPrice: 400 }],
          payments: [],
        },
        {
          id: "inv-oct",
          number: "2",
          customerId: "c1",
          date: "2026-10-01",
          dueDate: "2026-10-15",
          status: "sent",
          taxRate: 0,
          notes: "",
          journalId: "",
          lines: [{ id: "l2", description: "Oct", quantity: 1, unitPrice: 400 }],
          payments: [],
        },
      ],
      checks: [
        {
          id: "chk-half",
          bankId: "bank-op",
          checkNumber: "1",
          payee: "Staff payroll",
          issueDate: "2026-10-13",
          postDate: "2026-10-14",
          amount: 100,
          status: "pending",
          memo: "1st half",
          accountId: "acc-pay",
          journalId: "",
        },
      ],
      bills: [
        {
          id: "bill-old",
          number: "B1",
          vendorId: "v1",
          date: "2026-08-01",
          dueDate: "2026-08-20",
          amount: 50,
          accountId: "acc-pay",
          status: "open",
          memo: "",
          reference: "",
          payments: [],
          journalId: "",
        },
      ],
    });
  }

  it("parks overdue open items on the start date and leaves only the uncovered gap", () => {
    const data = books();
    const points = cashForecast(data, 20, "2026-10-02");
    const start = points[0]!;
    const oct15 = points.find((p) => p.date === "2026-10-15")!;
    const halfDay = points.find((p) => p.date === "2026-10-14")!;
    assert.equal(start.date, "2026-10-02");
    // Overdue invoice 400 lands today. October sales gap is 600 (budget 1,000 − invoice 400).
    assert.equal(start.inflows, 1_000);
    assert.equal(oct15.inflows, 400);
    // Overdue bill 50 plus the uncovered payroll half (100) land today. The posted half stays on its date.
    assert.equal(start.outflows, 150);
    assert.equal(halfDay.outflows, 100);
    const monthOut = points
      .filter((p) => p.date.startsWith("2026-10"))
      .reduce((s, p) => s + p.outflows, 0);
    assert.equal(monthOut, 250);
  });

  it("does not let a shared word or an exact amount on another account cover rent", () => {
    const data = books();
    data.accounts.push(
      { id: "acc-rent", code: "5400", name: "Rent", type: "expense", system: false },
      { id: "acc-util", code: "5410", name: "Utilities", type: "expense", system: false },
    );
    data.budgetItems.push({
      id: "rent",
      name: "Warehouse rent",
      kind: "outflow",
      amount: 500,
      cadence: "monthly",
      startMonth: "2026-01",
      accountId: "acc-rent",
    });
    data.bills.push({
      id: "power",
      number: "B2",
      vendorId: "v1",
      date: "2026-10-01",
      dueDate: "2026-10-05",
      amount: 500,
      accountId: "acc-util",
      status: "open",
      memo: "warehouse power",
      reference: "",
      payments: [],
      journalId: "",
      sortOrder: 0,
      taxRate: 0,
    });
    const points = cashForecast(data, 10, "2026-10-02");
    const start = points[0]!;
    const powerDay = points.find((p) => p.date === "2026-10-05")!;
    assert.equal(start.outflows, 650);
    assert.equal(powerDay.outflows, 500);
  });
});

describe("desk close banner", () => {
  it("does not repeat the through date", () => {
    const through = "2026-10-31";
    const when = formatDate(through);
    const blocker = `Statements stop at ${formatDate("2026-07-31")}. Finish one through ${when} to close.`;
    const line = deskCloseLine(through, blocker);
    assert.equal(line.split(when).length - 1, 1);
    assert.equal(line.includes("cannot close yet"), false);
  });
});
