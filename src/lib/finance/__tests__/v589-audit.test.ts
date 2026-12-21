import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addBank,
  addCustomer,
  addVendor,
  applyCustomerPayments,
  closeBooks,
  createBill,
  createInvoice,
  finishRecon,
  updateJournalEntry,
} from "../actions";
import { closeChecklist } from "../close";
import { cpaHealthCheck } from "../cpa-check";
import { mergeBooks, parseBackupFile } from "../export";
import { makeJournal } from "../ledger";
import { reconcileSnapshot } from "../reconcile";
import { createSeed, emptyBooks } from "../seed";
import { archiveClosedYear } from "../year-archive";

describe("v5.8.9 audit suite: historical reconcile, CPA integrity, VAT edit guard, backup validation, merge/archive & Android v10", () => {
  it("eliminates false begin-drift on historical asOf dates in reconcileSnapshot and cpaHealthCheck", () => {
    const seed = createSeed();

    // Historical mid-year date (between Mar 31 and Apr 30 reconciliations)
    const midHealth = cpaHealthCheck(seed, "2026-04-15");
    expect(midHealth.errorCount).toBe(0);
    expect(midHealth.warnCount).toBe(0);
    expect(midHealth.checks.find((i) => i.id === "bank-recon")?.status).toBe("ok");

    // Exact historical reconciled statement date (Jan 31, 2026)
    const janHealth = cpaHealthCheck(seed, "2026-01-31");
    expect(janHealth.errorCount).toBe(0);
    expect(janHealth.warnCount).toBe(0);
    expect(janHealth.checks.find((i) => i.id === "bank-recon")?.status).toBe("ok");

    // Every bank snapshot as of 2026-04-15 has zero beginning-balance drift
    for (const bank of seed.banks) {
      const snap = reconcileSnapshot(seed, bank.id, "2026-04-15");
      expect(snap.drift).toBe(0);
    }
  });

  it("catches individual unbalanced journals (even when aggregate TB nets to zero), orphaned accounts, duplicate codes, and closed-override", () => {
    const base = createSeed();
    const cashAcc = base.accounts.find((a) => a.code === "1000")!;

    // Two opposite unbalanced journals whose sum nets to 0 on aggregate TB
    const corrupted = {
      ...base,
      journals: [
        ...base.journals,
        {
          id: "j-unbal-1",
          date: "2026-12-05",
          description: "Unbalanced debit only",
          sourceType: "expense" as const,
          sourceId: "j-unbal-1",
          recon: "pending" as const,
          createdAt: Date.now(),
          lines: [{ id: "l-u1", accountId: cashAcc.id, debit: 50_000, credit: 0, memo: "" }],
        },
        {
          id: "j-unbal-2",
          date: "2026-12-05",
          description: "Unbalanced credit only",
          sourceType: "expense" as const,
          sourceId: "j-unbal-2",
          recon: "pending" as const,
          createdAt: Date.now(),
          lines: [{ id: "l-u2", accountId: cashAcc.id, debit: 0, credit: 50_000, memo: "" }],
        },
        {
          id: "j-orphan",
          date: "2026-12-05",
          description: "Orphaned account line",
          sourceType: "expense" as const,
          sourceId: "j-orphan",
          recon: "pending" as const,
          createdAt: Date.now(),
          lines: [
            { id: "l-o1", accountId: "acc-does-not-exist", debit: 10_000, credit: 0, memo: "" },
            { id: "l-o2", accountId: cashAcc.id, debit: 0, credit: 10_000, memo: "" },
          ],
        },
      ],
      accounts: [
        ...base.accounts,
        {
          id: "acc-dup",
          code: "1000",
          name: "Duplicate Cash Code",
          type: "asset" as const,
          system: false,
        },
      ],
      settings: {
        ...base.settings,
        allowEditClosedPeriods: true,
      },
    };

    const report = cpaHealthCheck(corrupted, "2026-12-31");
    const integrity = report.checks.find((i) => i.id === "ledger-integrity");
    expect(integrity?.status).toBe("error");
    expect(integrity?.detail).toContain("unbalanced journal");
    expect(integrity?.detail).toContain("missing accounts");
    expect(integrity?.detail).toContain("duplicate account code");

    const override = report.checks.find((i) => i.id === "closed-override");
    expect(override?.status).toBe("warn");
  });

  it("reports accurate negative spendable cash wording when pending checks are zero", () => {
    let books = emptyBooks("Negative Cash Test");
    books = addBank(books, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "100",
      openingBalance: 0,
      date: "2026-01-01",
    });
    const cashAcc = books.accounts.find((a) => a.bankId === "b1")!;
    const expAcc = books.accounts.find((a) => a.code === "5000")!;
    const withOverdraft = {
      ...books,
      journals: [
        ...books.journals,
        makeJournal({
          date: "2026-12-02",
          description: "Bank overdraft fee",
          sourceType: "expense",
          sourceId: "j-overdraft",
          lines: [
            { accountId: expAcc.id, debit: 50_000, credit: 0, memo: "" },
            { accountId: cashAcc.id, debit: 0, credit: 50_000, memo: "" },
          ],
        }),
      ],
    };
    const report = cpaHealthCheck(withOverdraft, "2026-12-31");
    const cashItem = report.checks.find((i) => i.id === "spendable");
    expect(cashItem?.status).toBe("warn");
    expect(cashItem?.detail).not.toContain("pending checks");
  });

  it("prevents updateJournalEntry from corrupting multi-line BIR 2550Q VAT remittance journals while allowing memo edits", () => {
    let books = emptyBooks("VAT Remit Guard Corp");
    books = addBank(books, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "100",
      openingBalance: 500_000,
      date: "2026-01-01",
    });
    const cashAcc = books.accounts.find((a) => a.bankId === "b1")!;
    const inputVat = books.accounts.find((a) => a.code === "1300")!;
    const outputVat = books.accounts.find((a) => a.code === "2200")!;

    // Multi-line VAT remittance: Debit 2200 Output VAT 1200, Credit 1300 Input VAT 400, Credit Cash 800
    const remitJournal = makeJournal({
      date: "2026-12-15",
      description: "Q4 BIR 2550Q VAT Remittance",
      sourceType: "expense",
      sourceId: "j-vat-remit",
      lines: [
        { accountId: outputVat.id, debit: 120_000, credit: 0, memo: "Clear Output VAT" },
        { accountId: inputVat.id, debit: 0, credit: 40_000, memo: "Apply Input VAT" },
        { accountId: cashAcc.id, debit: 0, credit: 80_000, memo: "Net VAT paid" },
      ],
    });
    const withRemit = {
      ...books,
      journals: [...books.journals, remitJournal],
    };

    // Attempting to rewrite amount via the 2-line editor must throw instead of silently dropping Credit 1300
    expect(() =>
      updateJournalEntry(withRemit, remitJournal.id, {
        amount: 90_000,
      }),
    ).toThrow(/multi-line/i);

    // Metadata-only edit (description) still works safely and preserves all 3 lines
    const renamed = updateJournalEntry(withRemit, remitJournal.id, {
      description: "Q4 BIR 2550Q VAT Remittance (Filed)",
    });
    const edited = renamed.journals.find((j) => j.id === remitJournal.id)!;
    expect(edited.description).toBe("Q4 BIR 2550Q VAT Remittance (Filed)");
    expect(edited.lines).toHaveLength(3);
    expect(edited.lines.find((l) => l.accountId === inputVat.id)?.credit).toBe(40_000);
  });

  it("rejects zero/negative createBill amounts and rejects backups containing unbalanced journals", () => {
    let books = emptyBooks("Validation Corp");
    books = addVendor(books, {
      id: "v-1",
      name: "Test Vendor",
      contact: "",
      email: "",
      phone: "",
      address: "",
      accountNumber: "",
      terms: "Net 30",
      notes: "",
      sortOrder: 0,
    });
    const expAcc = books.accounts.find((a) => a.code === "5000")!;
    expect(() =>
      createBill(books, {
        vendorId: "v-1",
        date: "2026-12-01",
        dueDate: "2026-12-31",
        accountId: expAcc.id,
        amount: 0,
      }),
    ).toThrow();

    const badBackup = {
      schemaVersion: 1,
      companies: {
        bad: {
          ...books,
          journals: [
            {
              id: "j-corrupt",
              date: "2026-12-01",
              description: "Corrupt import",
              sourceType: "expense",
              sourceId: "j-corrupt",
              recon: "open",
              createdAt: 1,
              lines: [{ id: "l1", accountId: expAcc.id, debit: 10_000, credit: 0, memo: "" }],
            },
          ],
        },
      },
      activeCompanyId: "bad",
    };

    expect(() => parseBackupFile(JSON.stringify(badBackup))).toThrow(/unbalanced journal/i);
  });

  it("mergeBooks strips dropped-receipt payments from newly imported invoices and deduplicates reconHistory", () => {
    let base = emptyBooks("Merge Corp");
    base = addBank(base, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "100",
      openingBalance: 100_000,
      date: "2026-01-01",
    });
    base = addCustomer(base, {
      id: "c1",
      name: "Acme Buyer",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 30",
      notes: "",
      sortOrder: 0,
    });
    base = createInvoice(base, {
      customerId: "c1",
      date: "2026-12-01",
      dueDate: "2026-12-31",
      status: "sent",
      lines: [{ id: "l1", description: "Shared Service", quantity: 1, unitPrice: 100_000 }],
    });
    const invA = base.invoices[0]!;

    // Reconcile both local and incoming on 2026-11-30 with different recon IDs
    const snapLocal = reconcileSnapshot(base, "b1", "2026-11-30");
    const currentWithRec = finishRecon(base, {
      bankId: "b1",
      statementDate: "2026-11-30",
      statementEnding: snapLocal.book,
      lines: snapLocal.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
    });

    // Incoming creates invB and pays BOTH invA + invB in a single grouped receipt (which will be skipped because invA already exists)
    let incoming = structuredClone(base);
    incoming = finishRecon(incoming, {
      bankId: "b1",
      statementDate: "2026-11-30",
      statementEnding: snapLocal.book,
      lines: snapLocal.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
    });
    incoming = createInvoice(incoming, {
      customerId: "c1",
      date: "2026-12-02",
      dueDate: "2027-01-01",
      status: "sent",
      lines: [{ id: "l2", description: "Branch Service", quantity: 1, unitPrice: 50_000 }],
    });
    const invB = incoming.invoices[1]!;
    incoming = applyCustomerPayments(incoming, {
      bankId: "b1",
      date: "2026-12-03",
      method: "echeck",
      checkNumber: "EC-001",
      applications: [
        { invoiceId: invA.id, amount: 100_000 },
        { invoiceId: invB.id, amount: 50_000 },
      ],
    });

    const merged = mergeBooks(currentWithRec, incoming);
    const mergedInvB = merged.data.invoices.find((i) => i.id === invB.id)!;
    // The grouped receipt was dropped because invA was skipped; invB's phantom payment MUST be stripped so AR ties to GL 1200
    expect(mergedInvB.payments).toHaveLength(0);
    expect(mergedInvB.status).toBe("sent");
    // Duplicate (bankId, statementDate) reconHistory row must not be duplicated
    expect(
      merged.data.reconHistory.filter((r) => r.bankId === "b1" && r.statementDate === "2026-11-30"),
    ).toHaveLength(1);
  });

  it("archiveClosedYear fixed-point loop retains transitive grouped-receipt invoices", () => {
    let books = emptyBooks("Archive Chain Corp");
    books = addBank(books, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "100",
      openingBalance: 100_000,
      date: "2025-01-01",
    });
    books = addCustomer(books, {
      id: "c1",
      name: "Chain Co",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 30",
      notes: "",
      sortOrder: 0,
    });

    // InvUnrelated (2025, paid standalone — should be archived!), plus InvA (2025, paid), InvB (2025, paid), InvC (2025, partial/open!)
    books = createInvoice(books, {
      customerId: "c1",
      date: "2025-09-01",
      dueDate: "2025-09-30",
      status: "sent",
      taxRate: 0,
      lines: [{ id: "lu", description: "Standalone Closed Batch", quantity: 1, unitPrice: 5_000 }],
    });
    books = createInvoice(books, {
      customerId: "c1",
      date: "2025-10-01",
      dueDate: "2025-10-31",
      status: "sent",
      taxRate: 0,
      lines: [{ id: "la", description: "Batch A", quantity: 1, unitPrice: 10_000 }],
    });
    books = createInvoice(books, {
      customerId: "c1",
      date: "2025-11-01",
      dueDate: "2025-11-30",
      status: "sent",
      taxRate: 0,
      lines: [{ id: "lb", description: "Batch B", quantity: 1, unitPrice: 20_000 }],
    });
    books = createInvoice(books, {
      customerId: "c1",
      date: "2025-12-01",
      dueDate: "2025-12-31",
      status: "sent",
      taxRate: 0,
      lines: [{ id: "lc", description: "Batch C", quantity: 1, unitPrice: 30_000 }],
    });
    const [invUnrelated, invA, invB, invC] = books.invoices;

    // Standalone receipt pays InvUnrelated completely
    books = applyCustomerPayments(books, {
      bankId: "b1",
      date: "2025-09-15",
      method: "echeck",
      checkNumber: "EC-000",
      applications: [{ invoiceId: invUnrelated!.id, amount: 5_000 }],
    });
    // Receipt 1 pays InvA (10k) + InvB (10k)
    books = applyCustomerPayments(books, {
      bankId: "b1",
      date: "2025-11-15",
      method: "echeck",
      checkNumber: "EC-001",
      applications: [
        { invoiceId: invA!.id, amount: 10_000 },
        { invoiceId: invB!.id, amount: 10_000 },
      ],
    });
    // Receipt 2 pays remaining InvB (10k) + partial InvC (10k, leaving InvC open!)
    books = applyCustomerPayments(books, {
      bankId: "b1",
      date: "2025-12-15",
      method: "echeck",
      checkNumber: "EC-002",
      applications: [
        { invoiceId: invB!.id, amount: 10_000 },
        { invoiceId: invC!.id, amount: 10_000 },
      ],
    });
    // Reconcile & lock 2025 so archiveClosedYear can run
    const snap = reconcileSnapshot(books, "b1", "2025-12-31");
    books = finishRecon(books, {
      bankId: "b1",
      statementDate: "2025-12-31",
      statementEnding: snap.book,
      lines: snap.uncleared.map((l) => ({ id: l.id, kind: l.kind, sourceId: l.sourceId })),
    });
    books = closeBooks(books, "2025-12-31", true);

    const packed = archiveClosedYear(books, "2025-12-31");
    const keptIds = new Set(packed.data.invoices.map((i) => i.id));
    // Unrelated closed invoice is archived, while InvC -> Receipt 2 -> InvB -> Receipt 1 -> InvA are ALL transitively retained!
    expect(keptIds.has(invUnrelated!.id)).toBe(false);
    expect(keptIds.has(invC!.id)).toBe(true);
    expect(keptIds.has(invB!.id)).toBe(true);
    expect(keptIds.has(invA!.id)).toBe(true);
  });

  it("closeChecklist uses clear zero-activity wording and bank-named blockers", () => {
    const seed = createSeed();
    const list = closeChecklist(seed, "2026-12-31");
    const pnbSk = list.items.find((i) => i.label === "PNB-SK statement");
    expect(pnbSk).toBeDefined();
    expect(pnbSk!.detail).toMatch(/No new entries since/i);
    expect(pnbSk!.detail).toMatch(/confirm statement through/i);
    expect(list.blockers.some((b) => b.startsWith("BDO statement:"))).toBe(true);
  });

  it("ships Android MainActivity v10 template with ByteArrayOutputStream chunking and lifecycle guards", () => {
    const scriptSrc = readFileSync(resolve(process.cwd(), "scripts/pack-android.mjs"), "utf8");
    expect(scriptSrc).toContain("prowtege-android-activity-v10");
    expect(scriptSrc).toContain("ByteArrayOutputStream");
    expect(scriptSrc).toContain("isDestroyed || isFinishing");
  });
});
