import { describe, expect, it } from "vitest";
import {
  addBank,
  addCustomer,
  addDeposit,
  addVendor,
  applyCustomerPayments,
  createBill,
  createInvoice,
  issueCheck,
  payBill,
  rescheduleCashLine,
} from "../actions";
import { cashForecast } from "../forecast";
import { computeAccountTotals } from "../index-cache";
import { accountBalance, pendingByBankId, pendingChecksTotal, spendableCash } from "../ledger";
import { cashDailyDeltasByBank } from "../register";
import { emptyBooks } from "../seed";

function makeBaseBooks() {
  let d = emptyBooks("Audit Co");
  d = addBank(d, {
    name: "BDO Unibank",
    nickname: "BDO",
    accountNumber: "0012-3456-7890",
    openingBalance: 100_000_00, // ₱100,000.00
    date: "2026-01-01",
  });
  return d;
}

describe("v5.8.8 audit fixes", () => {
  it("cashForecast includes posted operating-bank activity dated on/after asOf", () => {
    let d = makeBaseBooks();
    const bankId = d.banks[0]!.id;
    d = addCustomer(d, {
      name: "Acme Corp",
      email: "",
      phone: "",
      contact: "",
      address: "",
      terms: "Net 30",
      notes: "",
    });
    const customerId = d.customers[0]!.id;
    d = addVendor(d, {
      name: "Supply Co",
      email: "",
      phone: "",
      contact: "",
      address: "",
      terms: "Net 30",
      notes: "",
      accountNumber: "",
    });
    const vendorId = d.vendors[0]!.id;

    // Post a cash deposit (+₱25,000) and a paid bill (-₱10,000) on "today" (2026-12-04).
    const revAcct = d.accounts.find((a) => a.type === "income")!.id;
    const expAcct = d.accounts.find((a) => a.type === "expense")!.id;
    d = addDeposit(d, {
      bankId,
      amount: 25_000_00,
      date: "2026-12-04",
      description: "Walk-in cash sale",
      memo: "",
      accountId: revAcct,
    });
    d = createBill(d, {
      vendorId,
      date: "2026-12-01",
      dueDate: "2026-12-10",
      amount: 10_000_00,
      accountId: expAcct,
      reference: "BILL-1",
      memo: "Supplies",
      taxRate: 0,
    });
    d = payBill(d, {
      billId: d.bills[0]!.id,
      amount: 10_000_00,
      date: "2026-12-04",
      bankId,
    });

    // Also add an open invoice due 2026-12-06 (+₱5,000) to confirm open AR still stacks cleanly.
    d = createInvoice(d, {
      customerId,
      date: "2026-12-01",
      dueDate: "2026-12-06",
      taxRate: 0,
      lines: [{ description: "Service", quantity: 1, unitPrice: 5_000_00 }],
    });

    const pts = cashForecast(d, 5, "2026-12-04");
    const day0 = pts.find((p) => p.date === "2026-12-04")!;
    const day2 = pts.find((p) => p.date === "2026-12-06")!;

    // Spendable book cash as of 2026-12-04 is 100k + 25k - 10k = 115k.
    expect(spendableCash(d, "2026-12-04")).toBe(115_000_00);
    // Forecast day 0 must reflect the net +15k activity on 2026-12-04 -> 115k!
    expect(day0.cash).toBe(115_000_00);
    // Day 2 adds the open invoice (+5k) -> 120k.
    expect(day2.cash).toBe(120_000_00);
  });

  it("rescheduleCashLine updates payment dates across all invoices in a grouped receipt", () => {
    let d = makeBaseBooks();
    const bankId = d.banks[0]!.id;
    d = addCustomer(d, {
      name: "Multi Inv Co",
      email: "",
      phone: "",
      contact: "",
      address: "",
      terms: "Net 30",
      notes: "",
    });
    const customerId = d.customers[0]!.id;

    d = createInvoice(d, {
      customerId,
      date: "2026-12-01",
      dueDate: "2026-12-15",
      taxRate: 0,
      lines: [{ description: "Inv 1", quantity: 1, unitPrice: 10_000_00 }],
    });
    d = createInvoice(d, {
      customerId,
      date: "2026-12-01",
      dueDate: "2026-12-15",
      taxRate: 0,
      lines: [{ description: "Inv 2", quantity: 1, unitPrice: 15_000_00 }],
    });
    const [inv1, inv2] = d.invoices;

    d = applyCustomerPayments(d, {
      bankId,
      date: "2026-12-04",
      method: "check",
      checkNumber: "CHK-900",
      memo: "Grouped collection",
      applications: [
        { invoiceId: inv1!.id, amount: 10_000_00 },
        { invoiceId: inv2!.id, amount: 15_000_00 },
      ],
    });
    const receiptId = d.receipts[0]!.id;
    // Set explicit postDate matching receipt.date so we also verify postDate stays in sync on reschedule.
    d = {
      ...d,
      receipts: d.receipts.map((r) => (r.id === receiptId ? { ...r, postDate: r.date } : r)),
    };

    d = rescheduleCashLine(d, { kind: "payment", sourceId: receiptId, bankId, date: "2026-12-10" });
    expect(d.receipts[0]!.date).toBe("2026-12-10");
    expect(d.receipts[0]!.postDate).toBe("2026-12-10");
    expect(d.invoices[0]!.payments[0]!.date).toBe("2026-12-10");
    expect(d.invoices[1]!.payments[0]!.date).toBe("2026-12-10");
  });

  it("pendingChecksTotal and pendingByBankId include issued PDCs (issueDate <= asOf < postDate) and exclude future-issued checks", () => {
    let d = makeBaseBooks();
    const bankId = d.banks[0]!.id;
    const expAcct = d.accounts.find((a) => a.type === "expense")!.id;

    // Issued today (2026-12-04), post-dated to 2026-12-20 -> GL already credited bank on 2026-12-04!
    d = issueCheck(d, {
      bankId,
      payee: "PDC Vendor",
      amount: 12_000_00,
      issueDate: "2026-12-04",
      postDate: "2026-12-20",
      accountId: expAcct,
      memo: "PDC",
      taxRate: 0,
    });
    // Future-issued check (issueDate = 2026-12-18) -> GL has NOT posted as of 2026-12-04!
    d = issueCheck(d, {
      bankId,
      payee: "Future Vendor",
      amount: 8_000_00,
      issueDate: "2026-12-18",
      postDate: "2026-12-25",
      accountId: expAcct,
      memo: "Future",
      taxRate: 0,
    });

    const spendable = spendableCash(d, "2026-12-04");
    const pending = pendingChecksTotal(d, undefined, {
      activeOnly: true,
      excludeSafekeeping: true,
      asOf: "2026-12-04",
    });
    const byBank = pendingByBankId(d, "2026-12-04");

    // Book spendable dropped by 12k (the issued PDC), NOT by 8k (future-issued).
    expect(spendable).toBe(88_000_00);
    // Pending as of 2026-12-04 must equal 12k so Est. bank = spendable + pending = 100k!
    expect(pending).toBe(12_000_00);
    expect(byBank[bankId]).toBe(12_000_00);
    expect(spendable + pending).toBe(100_000_00);
  });

  it("cashDailyDeltasByBank respects bank opening journal date instead of seeding before opening", () => {
    let d = emptyBooks("Opening Co");
    d = addBank(d, {
      name: "Mid-Month Bank",
      nickname: "MMB",
      accountNumber: "9999",
      openingBalance: 50_000_00,
      date: "2026-12-10",
    });
    const bankId = d.banks[0]!.id;

    // Querying before the bank opened (2026-12-05) should have 0 opening and show +50k delta on 2026-12-10.
    const before = cashDailyDeltasByBank(d, [bankId], "2026-12-05", "2026-12-15");
    expect(before.openingByBank.get(bankId)).toBe(0);
    expect(before.deltasByBank.get(bankId)?.get("2026-12-10")).toBe(50_000_00);

    // Querying on or after opening (2026-12-12) should already carry 50k in openingByBank.
    const after = cashDailyDeltasByBank(d, [bankId], "2026-12-12", "2026-12-15");
    expect(after.openingByBank.get(bankId)).toBe(50_000_00);
  });

  it("computeAccountTotals caches scoped date windows accurately without cross-contamination", () => {
    let d = makeBaseBooks();
    const bankId = d.banks[0]!.id;
    const revAcct = d.accounts.find((a) => a.type === "income")!.id;

    d = addDeposit(d, {
      bankId,
      amount: 10_000_00,
      date: "2026-11-15",
      description: "Nov sale",
      memo: "",
      accountId: revAcct,
    });
    d = addDeposit(d, {
      bankId,
      amount: 20_000_00,
      date: "2026-12-04",
      description: "Dec sale",
      memo: "",
      accountId: revAcct,
    });

    const novOnly = computeAccountTotals(d, "2026-11-30", "2026-11-01");
    const decOnly = computeAccountTotals(d, "2026-12-31", "2026-12-01");
    const allThroughDec = computeAccountTotals(d, "2026-12-31");

    // Repeat call hits cache and returns identical map reference.
    expect(computeAccountTotals(d, "2026-12-31", "2026-12-01")).toBe(decOnly);
    expect(novOnly.get(revAcct)?.credit).toBe(10_000_00);
    expect(decOnly.get(revAcct)?.credit).toBe(20_000_00);
    expect(allThroughDec.get(revAcct)?.credit).toBe(30_000_00);
    expect(accountBalance(d, revAcct, "2026-12-31")).toBe(30_000_00);
  });
});
