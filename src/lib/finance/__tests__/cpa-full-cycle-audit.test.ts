import { describe, expect, it } from "vitest";
import {
  addAccount,
  addBank,
  addCustomer,
  addEmployee,
  addManualJournal,
  addSafekeepingForBank,
  addVendor,
  applyBillCredit,
  applyInvoiceCredit,
  closeBooks,
  createBill,
  createCashSale,
  createInvoice,
  finishRecon,
  issueCheck,
  payBill,
  payEmployee,
  postFxGainLoss,
  recordInvoicePayment,
  reverseManualJournal,
  setCheckStatus,
  transferBanks,
  updateSettings,
  voidInvoice,
} from "../actions";
import { closeChecklist } from "../close";
import { cpaHealthCheck } from "../cpa-check";
import { emptyBooks } from "../empty-books";
import { backupPayload, parseBackupFile } from "../export";
import { decryptBackupPayload, encryptBackupPayload, isEncryptedBackup } from "../crypto-backup";
import {
  accountBalance,
  balanceSheet,
  cashByBankId,
  cashFlowStatement,
  openPayables,
  openReceivables,
  incomeStatement,
  trialBalance,
} from "../ledger";
import { cashBook } from "../register";
import { EMPTY_CUSTOMER, EMPTY_VENDOR } from "../types";
import { compareSemver } from "../../update-check";

describe("Full-cycle CPA audit on a brand-new realistic company (Solstice Roastery & Supply Corp.)", () => {
  it("runs a complete 2026 operating cycle through reconciliation, FY close, and backup round-trip with 0 CPA errors and 0 warnings", async () => {
    // 1. Create a brand-new company from scratch
    let data = emptyBooks("Solstice Roastery & Supply Corp.");
    data = updateSettings(data, {
      currency: "PHP",
      taxEnabled: true,
      defaultTaxRate: 12,
      companyAddress: "88 Katipunan Ave, Quezon City, Philippines",
      companyTaxId: "TIN 412-889-103-000",
      paymentInstructions: "BDO Current #0045-8821-1099 (Solstice Roastery & Supply Corp.)",
    });

    // 2. Operating banks + Safekeeping vault
    data = addBank(data, {
      id: "bdo-op",
      name: "BDO Unibank",
      nickname: "BDO Operating",
      accountNumber: "0045-8821-1099",
      openingBalance: 150_000_000, // ₱1,500,000.00
      date: "2026-01-01",
    });
    data = addBank(data, {
      id: "bpi-pay",
      name: "Bank of the Philippine Islands",
      nickname: "BPI Payroll",
      accountNumber: "3120-9910-44",
      openingBalance: 50_000_000, // ₱500,000.00
      date: "2026-01-01",
    });
    data = addSafekeepingForBank(data, "bdo-op");

    // 3. Fixed asset & depreciation accounts
    data = addAccount(data, { id: "acct-equip", name: "Roasting Equipment", type: "asset" });
    data = addAccount(data, {
      id: "acct-accum-dep",
      name: "Accumulated Depreciation",
      type: "asset",
    });
    data = addAccount(data, { id: "acct-dep-exp", name: "Depreciation Expense", type: "expense" });

    const opex = data.accounts.find((a) => a.code === "5000")!;

    // 4. Customers, Vendors, and Employees
    data = addCustomer(data, {
      ...EMPTY_CUSTOMER,
      id: "cust-highland",
      name: "Highland Cafe Group",
      terms: "Net 30",
    });
    data = addCustomer(data, {
      ...EMPTY_CUSTOMER,
      id: "cust-bgc",
      name: "BGC Espresso Bar",
      terms: "Net 15",
    });
    data = addCustomer(data, {
      ...EMPTY_CUSTOMER,
      id: "cust-alabang",
      name: "Alabang Bean House",
      terms: "Net 30",
    });

    data = addVendor(data, {
      ...EMPTY_VENDOR,
      id: "vend-probat",
      name: "Probat Machinery PH",
      terms: "Net 30",
    });
    data = addVendor(data, {
      ...EMPTY_VENDOR,
      id: "vend-beans",
      name: "Cordillera Green Beans",
      terms: "Net 30",
    });

    data = addEmployee(data, {
      name: "Maria Santos",
      payType: "salary",
      rate: 4_500_000, // ₱45,000
      bankId: "bpi-pay",
      active: true,
      notes: "Head Roaster",
    });
    const mariaId = data.employees[0]!.id;
    data = addEmployee(data, {
      name: "Carlo Reyes",
      payType: "salary",
      rate: 3_200_000, // ₱32,000
      bankId: "bpi-pay",
      active: true,
      notes: "Operations Lead",
    });
    const carloId = data.employees[1]!.id;

    // 5. Fixed Asset purchase via AP Bill (12% VAT inclusive) + partial & final payments
    data = createBill(data, {
      vendorId: "vend-probat",
      date: "2026-01-15",
      dueDate: "2026-02-14",
      amount: 44_800_000, // ₱448,000.00 (₱400k net + ₱48k Input VAT)
      accountId: "acct-equip",
      memo: "Probatone 12kg Drum Roaster",
      reference: "SI-1001",
      taxRate: 12,
    });
    const equipBill = data.bills[0]!;
    data = payBill(data, {
      billId: equipBill.id,
      bankId: "bdo-op",
      date: "2026-01-20",
      amount: 22_400_000,
    });
    data = payBill(data, {
      billId: equipBill.id,
      bankId: "bdo-op",
      date: "2026-02-10",
      amount: 22_400_000,
    });

    // 6. Inventory/Supplies AP bills (1 paid in Mar, 1 open at Dec 31)
    data = createBill(data, {
      vendorId: "vend-beans",
      date: "2026-03-05",
      dueDate: "2026-04-04",
      amount: 16_800_000, // ₱168,000.00
      accountId: opex.id,
      memo: "Benguet Arabica Lot #4",
      reference: "SI-2044",
      taxRate: 12,
    });
    data = payBill(data, {
      billId: data.bills[1]!.id,
      bankId: "bdo-op",
      date: "2026-03-25",
      amount: 16_800_000,
    });
    data = createBill(data, {
      vendorId: "vend-beans",
      date: "2026-12-18",
      dueDate: "2027-01-17",
      amount: 5_600_000, // ₱56,000.00 open AP at year-end
      accountId: opex.id,
      memo: "December Arabica restock",
      reference: "SI-2988",
      taxRate: 12,
    });

    // 7. Customer Invoices, Collections, Voided Invoice, and Walk-in Cash Sale
    data = createInvoice(data, {
      customerId: "cust-highland",
      date: "2026-04-02",
      dueDate: "2026-05-02",
      lines: [
        { id: "l1", description: "House Espresso Blend (500kg)", quantity: 500, unitPrice: 65_000 },
      ],
      notes: "Q2 wholesale supply",
      taxRate: 12,
    });
    const inv1 = data.invoices[0]!;
    // Partial + final collection
    data = recordInvoicePayment(data, {
      invoiceId: inv1.id,
      bankId: "bdo-op",
      date: "2026-04-15",
      amount: 20_000_000,
      method: "check",
      checkNumber: "CHK-901",
    });
    data = recordInvoicePayment(data, {
      invoiceId: inv1.id,
      bankId: "bdo-op",
      date: "2026-04-28",
      amount: 16_400_000,
      method: "cash",
      checkNumber: "INSTAPAY-945",
    });

    // Voided invoice test
    data = createInvoice(data, {
      customerId: "cust-alabang",
      date: "2026-06-10",
      dueDate: "2026-07-10",
      lines: [
        { id: "l2", description: "Canceled catering order", quantity: 1, unitPrice: 5_000_000 },
      ],
      notes: "",
      taxRate: 12,
    });
    data = voidInvoice(data, data.invoices[1]!.id, "2026-06-12");

    // Open year-end invoice (non-zero Open AR: ₱112,000.00 incl. 12% VAT)
    data = createInvoice(data, {
      customerId: "cust-bgc",
      date: "2026-12-20",
      dueDate: "2027-01-04",
      lines: [
        { id: "l3", description: "Holiday Single-Origin Roast", quantity: 100, unitPrice: 100_000 },
      ],
      notes: "Net 15",
      taxRate: 12,
    });
    const openInv = data.invoices[2]!;
    // Apply partial Customer Credit Note (₱11,200.00 incl. 12% VAT -> reduces AR to ₱100,800.00)
    data = applyInvoiceCredit(data, {
      invoiceId: openInv.id,
      date: "2026-12-22",
      amount: 1_120_000,
      reason: "credit-note",
      memo: "10kg damaged bag return",
    });
    // Apply partial Bad-Debt AR Write-Off (₱800.00 -> reduces AR to ₱100,000.00)
    data = applyInvoiceCredit(data, {
      invoiceId: openInv.id,
      date: "2026-12-23",
      amount: 80_000,
      reason: "write-off",
      memo: "Small disputed balance write-off",
    });

    // Apply partial Vendor Credit on the open Dec AP bill (₱5,600.00 incl. 12% VAT -> reduces AP to ₱50,400.00)
    const openBill = data.bills[2]!;
    data = applyBillCredit(data, {
      billId: openBill.id,
      date: "2026-12-21",
      amount: 560_000,
      memo: "Short shipment allowance",
    });

    // Walk-in cash sale
    data = createCashSale(data, {
      customerId: "cust-bgc",
      bankId: "bdo-op",
      date: "2026-08-14",
      method: "cash",
      lines: [{ id: "cs1", description: "Walk-in retail beans", quantity: 40, unitPrice: 80_000 }],
      taxRate: 12,
    });

    // 8. Operating Checks (1 cleared, 1 voided) + Inter-bank Transfer + Payroll
    data = issueCheck(data, {
      bankId: "bdo-op",
      payee: "Metro Commercial Lessor",
      accountId: opex.id,
      amount: 8_500_000, // ₱85,000 rent
      issueDate: "2026-05-01",
      memo: "Roastery lease",
      taxRate: 0,
    });
    data = setCheckStatus(data, data.checks[0]!.id, "cleared");

    data = issueCheck(data, {
      bankId: "bdo-op",
      payee: "Spoiled Check Vendor",
      accountId: opex.id,
      amount: 1_000_000,
      issueDate: "2026-05-03",
      memo: "Misprinted check",
      taxRate: 0,
    });
    data = setCheckStatus(data, data.checks[1]!.id, "voided");

    data = transferBanks(data, {
      fromBankId: "bdo-op",
      toBankId: "bpi-pay",
      amount: 15_000_000, // ₱150,000
      date: "2026-09-01",
      memo: "Payroll funding",
    });

    data = payEmployee(data, {
      employeeId: mariaId,
      bankId: "bpi-pay",
      amount: 4_500_000,
      date: "2026-09-30",
      memo: "Sep 2026 payroll",
    });
    data = payEmployee(data, {
      employeeId: carloId,
      bankId: "bpi-pay",
      amount: 3_200_000,
      date: "2026-09-30",
      memo: "Sep 2026 payroll",
    });

    // 9. Manual Adjusting Journal (Annual Depreciation) + Mistyped Manual Journal & CPA Reversal
    data = addManualJournal(data, {
      date: "2026-12-30",
      description: "FY2026 Roasting Equipment depreciation",
      lines: [
        { accountId: "acct-dep-exp", debit: 4_000_000, credit: 0, memo: "10% straight-line" },
        { accountId: "acct-accum-dep", debit: 0, credit: 4_000_000, memo: "Accumulated dep." },
      ],
    });
    data = addManualJournal(data, {
      date: "2026-12-28",
      description: "Accidental duplicate accrual",
      lines: [
        { accountId: opex.id, debit: 1_000_000, credit: 0 },
        { accountId: "acct-accum-dep", debit: 0, credit: 1_000_000 },
      ],
    });
    const dupManual = data.journals.find((j) => j.description === "Accidental duplicate accrual")!;
    data = reverseManualJournal(data, dupManual.id, "2026-12-29");

    // 9b. Realized FX Gain & Loss entries (e.g. USD settlement rate changes)
    data = postFxGainLoss(data, {
      date: "2026-12-26",
      bankId: "bdo-op",
      foreignCurrency: "USD",
      foreignAmount: 100_000, // $1,000.00
      bookedRate: 56.0,
      settledRate: 58.0, // +₱2,000.00 FX Gain (4900)
      memo: "Export invoice USD wire gain",
    });
    data = postFxGainLoss(data, {
      date: "2026-12-27",
      bankId: "bdo-op",
      foreignCurrency: "USD",
      foreignAmount: 50_000, // $500.00
      bookedRate: 58.0,
      settledRate: 57.0, // -₱500.00 FX Loss (5900)
      memo: "Supplier USD wire settlement loss",
    });
    expect(data.accounts.some((a) => a.code === "4900")).toBe(true);
    expect(data.accounts.some((a) => a.code === "5900")).toBe(true);

    // 10. Reconcile all banks through 2026-12-31
    for (const bank of data.banks.filter((b) => !b.archived)) {
      const book = cashBook(data, bank.id);
      const reconLines = book.lines
        .filter(
          (l) =>
            l.date <= "2026-12-31" &&
            l.kind !== "opening" &&
            l.status !== "void" &&
            l.status !== "voided",
        )
        .map((l) => ({ kind: l.kind, sourceId: l.sourceId }));
      const ending = cashByBankId(data, "2026-12-31")[bank.id] ?? 0;
      data = finishRecon(data, {
        bankId: bank.id,
        statementDate: "2026-12-31",
        statementEnding: ending,
        lines: reconLines,
      });
    }

    // 11. Pre-close CPA Audit Checks
    const preCloseCheck = closeChecklist(data, "2026-12-31");
    expect(preCloseCheck.ok, `Close blockers: ${preCloseCheck.blockers.join("; ")}`).toBe(true);

    const preCloseHealth = cpaHealthCheck(data, "2026-12-31");
    expect(preCloseHealth.errorCount).toBe(0);
    expect(preCloseHealth.warnCount).toBe(0);

    const preClosePl = incomeStatement(data, "2026-12-31", "2026-01-01");
    expect(preClosePl.net).toBeGreaterThan(0);
    const preCloseBs = balanceSheet(data, "2026-12-31");
    expect(preCloseBs.balanced).toBe(true);

    const preCloseCf = cashFlowStatement(data, "2026-01-01", "2026-12-31");
    const bankSum = Object.values(cashByBankId(data, "2026-12-31")).reduce((s, n) => s + n, 0);
    expect(preCloseCf.endingCash).toBe(bankSum);

    // AR & AP Subledger tie-out (after Credit Note, Bad-Debt Write-Off, and Vendor Credit)
    const arAcct = data.accounts.find((a) => a.code === "1200")!;
    const apAcct = data.accounts.find((a) => a.code === "2000")!;
    expect(openReceivables(data, "2026-12-31")).toBe(10_000_000); // ₱112k - ₱11.2k credit - ₱0.8k write-off = ₱100,000.00
    expect(accountBalance(data, arAcct.id, "2026-12-31")).toBe(10_000_000);
    expect(openPayables(data, "2026-12-31")).toBe(5_040_000); // ₱56k - ₱5.6k vendor credit = ₱50,400.00
    expect(accountBalance(data, apAcct.id, "2026-12-31")).toBe(5_040_000);

    // 12. Fiscal Year-End Close into 3100 Retained Earnings
    data = closeBooks(data, "2026-12-31", true, { closeFiscalYear: true });
    expect(data.settings.closedThrough).toBe("2026-12-31");

    const retainedAcct = data.accounts.find((a) => a.code === "3100")!;
    expect(accountBalance(data, retainedAcct.id, "2026-12-31")).toBe(preClosePl.net);

    // Trial Balance & Balance Sheet remain 100% balanced post-FY-close
    const tb = trialBalance(data, "2026-12-31");
    const totalDebit = tb.reduce((s, r) => s + r.debit, 0);
    const totalCredit = tb.reduce((s, r) => s + r.credit, 0);
    expect(totalDebit).toBe(totalCredit);

    const postCloseBs = balanceSheet(data, "2026-12-31");
    expect(postCloseBs.balanced).toBe(true);
    expect(postCloseBs.totalAssets).toBe(preCloseBs.totalAssets);

    const postCloseHealth = cpaHealthCheck(data, "2026-12-31");
    expect(postCloseHealth.errorCount).toBe(0);
    expect(postCloseHealth.warnCount).toBe(0);

    // 13. Full Backup JSON round-trip preserves exact accounting state
    const exported = backupPayload(data);
    const parsed = parseBackupFile(exported);
    expect(parsed.type).toBe("company");
    if (parsed.type === "company") {
      expect(parsed.data.settings.companyTaxId).toBe("TIN 412-889-103-000");
      expect(cpaHealthCheck(parsed.data, "2026-12-31").errorCount).toBe(0);
      expect(balanceSheet(parsed.data, "2026-12-31").totalAssets).toBe(postCloseBs.totalAssets);
      expect(accountBalance(parsed.data, retainedAcct.id, "2026-12-31")).toBe(preClosePl.net);
    }

    // 14. AES-256-GCM Encrypted Backup Round-Trip
    const encrypted = await encryptBackupPayload(exported, "Solstice!2026#Vault");
    expect(isEncryptedBackup(encrypted)).toBe(true);
    expect(encrypted).not.toContain("Solstice Roastery");
    expect(encrypted).not.toContain("412-889-103-000");

    const decrypted = await decryptBackupPayload(encrypted, "Solstice!2026#Vault");
    expect(decrypted).toBe(exported);
    await expect(decryptBackupPayload(encrypted, "wrong-passphrase")).rejects.toThrow(
      /wrong passphrase/i,
    );

    // 15. Semver comparison check for opt-in update checker
    expect(compareSemver("5.10.3", "5.10.2")).toBeGreaterThan(0);
    expect(compareSemver("5.10.2", "5.10.2")).toBe(0);
    expect(compareSemver("5.9.9", "5.10.0")).toBeLessThan(0);
  });
});
