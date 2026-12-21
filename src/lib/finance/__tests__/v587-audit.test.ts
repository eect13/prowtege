import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  addBank,
  addCustomer,
  applyCustomerPayments,
  closeBooks,
  createInvoice,
  finishRecon,
} from "../actions";
import { cpaHealthCheck } from "../cpa-check";
import { consumeLastAndroidSaveLocation, mergeBooks, saveViaAndroidBridge } from "../export";
import { dueDateFromTerms } from "../format";
import { bookByBankId, safekeepingCash } from "../ledger";
import { reconcileSnapshot } from "../reconcile";
import { createSeed, emptyBooks, isOutdatedPacificHarborSample } from "../seed";
import { triggerSystemPrint } from "@/components/print-preview";

describe("v5.8.7 audit suite: Android Gin bridge binding, Dec 2026 seed realism, mergeBooks & engine guards", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });

  it("enforces strict this === bridge binding on Android saveDocument, chunked save, UTF-16 surrogate boundaries, and fallback location", async () => {
    const buffers = new Map<string, string>();
    let lastWritten = "";
    let directCalls = 0;
    let chunkedCalls = 0;

    const strictBridge = {
      saveDocument(
        this: unknown,
        filename: string,
        mime: string,
        content: string,
        callbackId: string,
      ) {
        // Simulates Android Chromium Gin Java Bridge receiver validation
        if (this !== strictBridge) {
          throw new Error("Java bridge method can't be invoked on a non-injected object");
        }
        directCalls += 1;
        lastWritten = `${filename}|${mime}|${content}`;
        (
          globalThis as {
            window?: {
              __prowtegeAndroidSaveResult?: (id: string, status: string, err: string) => void;
            };
          }
        ).window?.__prowtegeAndroidSaveResult?.(callbackId, "saved:Downloads/test-export.csv", "");
      },
      beginSave(this: unknown, transferId: string) {
        if (this !== strictBridge) {
          throw new Error("Java bridge method can't be invoked on a non-injected object");
        }
        buffers.set(transferId, "");
      },
      appendSaveChunk(this: unknown, transferId: string, chunk: string) {
        if (this !== strictBridge) {
          throw new Error("Java bridge method can't be invoked on a non-injected object");
        }
        // Verify no dangling high surrogate at chunk boundary
        const lastCode = chunk.charCodeAt(chunk.length - 1);
        expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false);
        buffers.set(transferId, (buffers.get(transferId) ?? "") + chunk);
      },
      finishSave(
        this: unknown,
        transferId: string,
        _filename: string,
        _mime: string,
        callbackId: string,
      ) {
        if (this !== strictBridge) {
          throw new Error("Java bridge method can't be invoked on a non-injected object");
        }
        chunkedCalls += 1;
        lastWritten = buffers.get(transferId) ?? "";
        buffers.delete(transferId);
        (
          globalThis as {
            window?: {
              __prowtegeAndroidSaveResult?: (id: string, status: string, err: string) => void;
            };
          }
        ).window?.__prowtegeAndroidSaveResult?.(callbackId, "saved", "");
      },
      cancelSave(this: unknown, transferId: string) {
        if (this !== strictBridge) {
          throw new Error("Java bridge method can't be invoked on a non-injected object");
        }
        buffers.delete(transferId);
      },
    };

    (globalThis as { window?: unknown }).window = {
      __PROWTEGE_ANDROID__: strictBridge,
    };

    // 1) Direct saveDocument (<= 200k chars) must preserve `this === strictBridge` and expose Downloads fallback location
    const res1 = await saveViaAndroidBridge(
      "test-export.csv",
      "a,b\n1,2",
      "text/csv;charset=utf-8",
    );
    expect(res1).toBe("saved");
    expect(directCalls).toBe(1);
    expect(lastWritten).toBe("test-export.csv|text/csv|a,b\n1,2");
    expect(consumeLastAndroidSaveLocation()).toBe("Downloads/test-export.csv");
    expect(consumeLastAndroidSaveLocation()).toBeNull();

    // 2) Chunked save (> 200k chars) with surrogate pair right across the 200,000 boundary
    const bigPayload = `${"x".repeat(199_999)}😀${"y".repeat(500)}`;
    const res2 = await saveViaAndroidBridge("big-backup.json", bigPayload, "application/json");
    expect(res2).toBe("saved");
    expect(chunkedCalls).toBe(1);
    expect(lastWritten).toBe(bigPayload);
    expect(consumeLastAndroidSaveLocation()).toBeNull();
  });

  it("enforces strict this === bridge binding on Android printWebView and restores via __prowtegeAndroidPrintFinished", () => {
    let printedJob = "";
    let restoredCount = 0;

    const strictBridge = {
      printWebView(this: unknown, jobName: string) {
        if (this !== strictBridge) {
          throw new Error("Java bridge method can't be invoked on a non-injected object");
        }
        printedJob = jobName;
      },
    };

    const fakeWin = {
      __PROWTEGE_ANDROID__: strictBridge,
      __prowtegeAndroidPrintFinished: undefined as (() => void) | undefined,
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout: () => 42,
      clearTimeout: () => {},
      print: () => {},
    };
    const fakeDoc = {
      title: "Prowtege Test",
      visibilityState: "visible",
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    (globalThis as { window?: unknown }).window = fakeWin;
    (globalThis as { document?: unknown }).document = fakeDoc;

    triggerSystemPrint("Ledger Report", () => {
      restoredCount += 1;
    });
    expect(printedJob).toBe("Ledger Report");
    expect(restoredCount).toBe(0);
    expect(typeof fakeWin.__prowtegeAndroidPrintFinished).toBe("function");

    fakeWin.__prowtegeAndroidPrintFinished?.();
    expect(restoredCount).toBe(1);
    expect(fakeWin.__prowtegeAndroidPrintFinished).toBeUndefined();
  });

  it("Pacific Harbor Dec 2026 seed passes CPA health check with 0 errors and 0 warnings and showcases all live features", () => {
    const seed = createSeed();

    const healthDec4 = cpaHealthCheck(seed, "2026-12-04");
    expect(healthDec4.errorCount).toBe(0);
    expect(healthDec4.warnCount).toBe(0);
    expect(healthDec4.checks.some((c) => c.status !== "ok")).toBe(false);

    const healthDec31 = cpaHealthCheck(seed, "2026-12-31");
    expect(healthDec31.errorCount).toBe(0);
    expect(healthDec31.warnCount).toBe(0);
    expect(healthDec31.checks.some((c) => c.status !== "ok")).toBe(false);

    // Rich Dec 2026 activity across invoices, bills, receipts, checks, grouped receipt, -SK vaults & VAT/day-31 recurrences
    expect(
      seed.invoices.filter((i) => i.date.startsWith("2026-12-")).length,
    ).toBeGreaterThanOrEqual(3);
    expect(seed.bills.filter((b) => b.date.startsWith("2026-12-")).length).toBeGreaterThanOrEqual(
      2,
    );
    expect(
      seed.receipts.filter((r) => r.date.startsWith("2026-12-")).length,
    ).toBeGreaterThanOrEqual(4);
    expect(
      seed.checks.filter((c) => c.issueDate.startsWith("2026-12-")).length,
    ).toBeGreaterThanOrEqual(3);
    expect(seed.receipts.some((r) => (r.applications?.length ?? 0) >= 2)).toBe(true);

    const bals = bookByBankId(seed);
    const activeSkVaults = seed.banks.filter((b) => b.isSafekeeping && (bals[b.id] ?? 0) > 0);
    expect(activeSkVaults.length).toBeGreaterThanOrEqual(3);
    expect(safekeepingCash(seed)).toBeGreaterThan(0);

    // Operating banks should be realistically balanced (max/min < 3x, no 12x skew)
    const opBals = seed.banks.filter((b) => !b.isSafekeeping).map((b) => bals[b.id] ?? 0);
    const minOp = Math.min(...opBals);
    const maxOp = Math.max(...opBals);
    expect(minOp).toBeGreaterThan(0);
    expect(maxOp / minOp).toBeLessThan(3);

    // VATable & day-31 recurring schedules
    expect(seed.recurrences.some((r) => (r.taxRate ?? 0) === 12)).toBe(true);
    expect(seed.recurrences.some((r) => r.dayOfMonth === 31 && r.kind === "check")).toBe(true);

    // Stale v5.4-v5.8.6 sample (closedThrough 2025-12-31) is flagged for reload
    expect(isOutdatedPacificHarborSample(seed)).toBe(false);
    expect(
      isOutdatedPacificHarborSample({
        ...seed,
        settings: { closedThrough: "2025-12-31" },
        closeHistory: seed.closeHistory.slice(0, 4),
      }),
    ).toBe(true);
  });

  it("mergeBooks skips grouped receipts referencing skipped invoices and skips orphan unclosed closeHistory snapshots", () => {
    let base = emptyBooks("Merge Guard Co");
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
      name: "Alpha Corp",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 15",
      notes: "",
      sortOrder: 0,
    });
    base = createInvoice(base, {
      customerId: "c1",
      date: "2026-12-01",
      dueDate: "2026-12-16",
      status: "sent",
      lines: [{ id: "l1", description: "Item A", quantity: 1, unitPrice: 10_000 }],
    });
    const invA = base.invoices[0]!;

    // Incoming creates a second invoice B and pays BOTH [A, B] via one grouped receipt
    let incoming = structuredClone(base);
    incoming = createInvoice(incoming, {
      customerId: "c1",
      date: "2026-12-02",
      dueDate: "2026-12-17",
      status: "sent",
      lines: [{ id: "l2", description: "Item B", quantity: 1, unitPrice: 20_000 }],
    });
    const invB = incoming.invoices[1]!;
    incoming = applyCustomerPayments(incoming, {
      bankId: "b1",
      date: "2026-12-03",
      method: "check",
      checkNumber: "CHK-99",
      applications: [
        { invoiceId: invA.id, amount: 10_000 },
        { invoiceId: invB.id, amount: 20_000 },
      ],
    });
    // Incoming also has an unclosed close snapshot after local's closedThrough
    const snap = reconcileSnapshot(incoming, "b1", "2026-12-04");
    const rec = finishRecon(incoming, {
      bankId: "b1",
      statementDate: "2026-12-04",
      statementEnding: snap.book,
      lines: [...snap.uncleared, ...snap.uncleared].map((l) => ({
        id: l.id,
        kind: l.kind,
        sourceId: l.sourceId,
      })),
    });
    const incomingClosed = closeBooks(rec, "2026-12-04", true, { closeFiscalYear: true });

    const merged = mergeBooks(base, incomingClosed);
    // Grouped receipt referenced invA (skipped duplicate) so it MUST be skipped to preserve AR tie
    expect(merged.data.receipts.length).toBe(0);
    // Incoming close journal was dropped because local is not closed through 2026-12-04, so closeHistory must NOT leak
    expect(merged.data.closeHistory.length).toBe(0);
  });

  it("enforces same-customer grouped receipts, finishRecon duplicate dedupe, and dueDateFromTerms 'COD / 7 Days'", () => {
    expect(dueDateFromTerms("2026-12-01", "COD / 7 Days")).toBe("2026-12-08");
    expect(dueDateFromTerms("2026-12-01", "Net 7")).toBe("2026-12-08");
    expect(dueDateFromTerms("2026-12-01", "COD")).toBe("2026-12-01");

    let d = emptyBooks("Guard Co");
    d = addBank(d, {
      id: "b1",
      name: "Main",
      nickname: "Main",
      accountNumber: "1",
      openingBalance: 50_000,
      date: "2026-01-01",
    });
    d = addCustomer(d, {
      id: "c1",
      name: "Cust 1",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 15",
      notes: "",
      sortOrder: 0,
    });
    d = addCustomer(d, {
      id: "c2",
      name: "Cust 2",
      contact: "",
      email: "",
      phone: "",
      address: "",
      terms: "Net 15",
      notes: "",
      sortOrder: 1,
    });
    d = createInvoice(d, {
      customerId: "c1",
      date: "2026-12-01",
      dueDate: "2026-12-16",
      status: "sent",
      lines: [{ id: "1", description: "A", quantity: 1, unitPrice: 5_000 }],
    });
    d = createInvoice(d, {
      customerId: "c2",
      date: "2026-12-01",
      dueDate: "2026-12-16",
      status: "sent",
      lines: [{ id: "2", description: "B", quantity: 1, unitPrice: 5_000 }],
    });

    expect(() =>
      applyCustomerPayments(d, {
        bankId: "b1",
        date: "2026-12-02",
        method: "cash",
        applications: [
          { invoiceId: d.invoices[0]!.id, amount: 5_000 },
          { invoiceId: d.invoices[1]!.id, amount: 5_000 },
        ],
      }),
    ).toThrow(/same customer/i);
  });

  it("keeps pack-android.mjs and MainActivity.kt in parity at prowtege-android-activity-v10", () => {
    const pack = readFileSync(resolve(process.cwd(), "scripts", "pack-android.mjs"), "utf8");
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
    const kt = existsSync(ktPath) ? readFileSync(ktPath, "utf8") : null;

    for (const token of [
      "prowtege-android-activity-v10",
      "ByteArrayOutputStream",
      "isDestroyed || isFinishing",
      "createDocumentLauncher",
      "writeBytesToSafUri",
      "DocumentsContract.deleteDocument",
      "CallbackPrintDocumentAdapter",
      "dispatchPrintFinished",
      "override fun onDestroy()",
    ]) {
      expect(pack).toContain(token);
      if (kt !== null) expect(kt).toContain(token);
    }
    if (kt !== null) {
      expect(kt).toContain('Regex("""[/\\\\:*?"<>|]""")');
    }
  });
});
