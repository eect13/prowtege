import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { exportCsvSpecs } from "@/components/export-menu";
import {
  checkRegisterRows,
  employeeRows,
  ledgerRows,
  toCsv,
  trialBalanceRows,
  visibleCsv,
} from "../export";
import { usePersistStatus, withBusyStatus } from "../persist-status";
import { createSeed } from "../seed";

/** Minimal RFC-4180 CSV parser to verify every exported CSV parses cleanly. */
function parseCsv(raw: string): string[][] {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  if (!text) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe("v5.5.0 export stress test & status persistence pipeline", () => {
  it("exports all 21 spreadsheets on the 5-year PH dataset with single BOM, valid RFC-4180 columns, and zero NaN/undefined", async () => {
    const base = createSeed();
    const data = {
      ...base,
      settings: {
        ...base.settings,
        secondaryCurrency: "USD",
        fxRates: [{ id: "fx-1", from: "PHP", to: "USD", rate: 0.0175, asOf: "2026-11-28" }],
        modules: {
          phPayroll: true,
          phBirExports: true,
          ph13thMonth: true,
          usPayroll: true,
          sgCpf: true,
          genericVat: true,
          auBas: true,
          ukPaye: true,
          multiCurrency: true,
        },
      },
    };

    const specs = exportCsvSpecs(data.settings, "2026-11-29");
    assert.ok(specs.length >= 20, `expected >= 20 export specs, got ${specs.length}`);

    for (const spec of specs) {
      const rows = await spec.build(data);
      const csv = toCsv(rows);
      // Exactly ONE UTF-8 BOM at byte 0 (never double BOM).
      assert.equal(csv.charCodeAt(0), 0xfeff, `${spec.label} missing UTF-8 BOM`);
      if (csv.length > 1) {
        assert.notEqual(csv.charCodeAt(1), 0xfeff, `${spec.label} has duplicate UTF-8 BOM`);
      }
      if (rows.length === 0) continue;

      const parsed = parseCsv(csv);
      assert.equal(parsed.length, rows.length + 1, `${spec.label} row count mismatch`);
      const colCount = parsed[0].length;
      for (let r = 1; r < parsed.length; r += 1) {
        assert.equal(parsed[r].length, colCount, `${spec.label} row ${r} column count mismatch`);
        for (const cell of parsed[r]) {
          assert.ok(!cell.includes("NaN"), `${spec.label} contains NaN: ${cell}`);
          assert.ok(!cell.includes("undefined"), `${spec.label} contains undefined: ${cell}`);
          assert.ok(!cell.includes("[object Object]"), `${spec.label} contains [object Object]`);
        }
      }
    }

    // Ledger scale check & TB balance check
    const ledger = ledgerRows(data);
    assert.ok(ledger.length > 8_000, `expected > 8,000 5-year GL lines, got ${ledger.length}`);
    const tb = trialBalanceRows(data);
    const totalDebit = Math.round(tb.reduce((s, r) => s + Number(r.Debit) * 100, 0));
    const totalCredit = Math.round(tb.reduce((s, r) => s + Number(r.Credit) * 100, 0));
    assert.equal(
      totalDebit,
      totalCredit,
      "Exported Trial Balance CSV must be balanced to the centavo",
    );

    // Employees CSV present & complete
    const emps = employeeRows(data);
    assert.equal(emps.length, 30);

    // Checks CSV drops obsolete Post date column
    const chks = checkRegisterRows(data);
    assert.ok(chks.length > 100);
    assert.equal("Post date" in chks[0], false);
    assert.equal("Date" in chks[0], true);
  });

  it("guards CSV formula injection while preserving negative numbers and visibleCsv filtering", () => {
    const csv = toCsv([
      { Name: "=SUM(A1:A5)", Note: "+cmd", Amount: -1250.5, Memo: 'He said "hi", ok' },
      { Name: "@evil", Note: "-calc()", Amount: 400, Memo: "normal" },
    ]);
    const parsed = parseCsv(csv);
    assert.equal(parsed[1][0], "'=SUM(A1:A5)");
    assert.equal(parsed[1][1], "'+cmd");
    assert.equal(parsed[1][2], "-1250.5");
    assert.equal(parsed[1][3], 'He said "hi", ok');
    assert.equal(parsed[2][0], "'@evil");
    assert.equal(parsed[2][1], "'-calc()");

    const filtered = visibleCsv([{ Name: "A", Email: "a@b.com", Phone: "123" }], {
      name: true,
      email: false,
      phone: true,
    });
    assert.deepEqual(Object.keys(filtered[0]), ["Name", "Phone"]);
  });

  it("tracks pending -> saving -> saved persistence phases and busy progress cleanly", async () => {
    const store = usePersistStatus.getState();
    store.setSaved(5);
    assert.equal(usePersistStatus.getState().phase, "saved");
    assert.equal(usePersistStatus.getState().progress, null);

    store.setPendingSave("Pending save…");
    assert.equal(usePersistStatus.getState().phase, "pending");
    assert.equal(usePersistStatus.getState().saveLabel, "Pending save…");

    store.setSaving("Saving to SQLite WAL…", 55);
    assert.equal(usePersistStatus.getState().phase, "saving");
    assert.equal(usePersistStatus.getState().progress, 55);

    store.setSaved(12.4);
    assert.equal(usePersistStatus.getState().phase, "saved");
    assert.equal(usePersistStatus.getState().lastSaveMs, 12.4);
    assert.equal(usePersistStatus.getState().progress, null);

    const seen: Array<{ phase: string; progress: number | null; label: string }> = [];
    const result = await withBusyStatus(
      "Exporting CSV…",
      async (report) => {
        seen.push({
          phase: usePersistStatus.getState().phase,
          progress: usePersistStatus.getState().progress,
          label: usePersistStatus.getState().busyLabel,
        });
        report(70, "Writing rows…");
        seen.push({
          phase: usePersistStatus.getState().phase,
          progress: usePersistStatus.getState().progress,
          label: usePersistStatus.getState().busyLabel,
        });
        return 42;
      },
      { initialProgress: 15, yieldFirst: false },
    );
    assert.equal(result, 42);
    assert.deepEqual(seen, [
      { phase: "busy", progress: 15, label: "Exporting CSV…" },
      { phase: "busy", progress: 70, label: "Writing rows…" },
    ]);
    assert.equal(usePersistStatus.getState().phase, "saved");
    assert.equal(usePersistStatus.getState().progress, null);
    assert.equal(usePersistStatus.getState().busySince, null);
  });
});
