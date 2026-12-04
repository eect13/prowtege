import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDate, todayIso } from "@/lib/finance/format";
import {
  PrintFrame,
  PrintLetterhead,
  printableHeightPx,
  usePrintLayout,
  usePrintPreviewOpen,
} from "@/components/print-preview";
import { useFinanceData } from "@/lib/finance/store";

export type PrintCol = { key: string; label: string; align?: "left" | "right" };

/** Drop columns hidden in View chips. Keep all if that would leave none. */
export function visiblePrintCols(columns: PrintCol[], visible?: Record<string, boolean>) {
  if (!visible) return columns;
  const next = columns.filter((col) => visible[col.key] !== false);
  return next.length ? next : columns;
}

function ListPrintSheet({
  title,
  subtitle,
  companyName,
  companyAddress,
  companyPhone,
  companyEmail,
  columns,
  rows,
  continued,
}: {
  title: string;
  subtitle: string;
  companyName: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  columns: PrintCol[];
  rows: Array<Record<string, string>>;
  continued: boolean;
}) {
  return (
    <article className="print-sheet">
      <PrintLetterhead
        title={continued ? `${title} (continued)` : title}
        subtitle={subtitle}
        companyName={companyName}
        companyAddress={companyAddress}
        companyPhone={companyPhone}
        companyEmail={companyEmail}
      />
      {rows.length === 0 || columns.length === 0 ? (
        <p className="print-sheet-empty">Nothing to print.</p>
      ) : (
        <table className="register-print-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} className={col.align === "right" ? "col-money" : undefined}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {columns.map((col) => (
                  <td key={col.key} className={col.align === "right" ? "col-money" : undefined}>
                    {row[col.key] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </article>
  );
}

const EMPTY_PRINT_ROWS: Array<Record<string, string>> = [];

export function ListPrint({
  title,
  subtitle,
  columns,
  rows,
  visible,
}: {
  title: string;
  subtitle?: string;
  columns: PrintCol[];
  rows: Array<Record<string, string>> | (() => Array<Record<string, string>>);
  visible?: Record<string, boolean>;
}) {
  const data = useFinanceData();
  const layout = usePrintLayout();
  const previewOpen = usePrintPreviewOpen();
  const [mounted, setMounted] = useState(false);
  const resolvedRows = useMemo(
    () => (previewOpen ? (typeof rows === "function" ? rows() : rows) : EMPTY_PRINT_ROWS),
    [previewOpen, rows],
  );
  const [chunks, setChunks] = useState<Array<Array<Record<string, string>>>>([EMPTY_PRINT_ROWS]);
  const measureRef = useRef<HTMLDivElement>(null);
  const printCols = useMemo(() => visiblePrintCols(columns, visible), [columns, visible]);
  const fullSubtitle = `${subtitle ? `${subtitle} · ` : ""}${formatDate(todayIso())}`;
  const type = typeof layout.scale === "number" ? layout.scale / 100 : 1;

  useEffect(() => {
    setMounted(true);
  }, []);

  const sample = useMemo(() => {
    if (!previewOpen) return EMPTY_PRINT_ROWS;
    if (resolvedRows.length <= 16) return resolvedRows;
    // Measure first 8 rows + 8 longest rows so wrapped cells never cause page overflow.
    const scored = resolvedRows.map((row, idx) => ({
      row,
      idx,
      len: printCols.reduce((sum, c) => sum + String(row[c.key] ?? "").length, 0),
    }));
    const longest = [...scored].sort((a, b) => b.len - a.len).slice(0, 8);
    const seen = new Set<number>();
    const out: Array<Record<string, string>> = [];
    for (const item of [...scored.slice(0, 8), ...longest]) {
      if (seen.has(item.idx)) continue;
      seen.add(item.idx);
      out.push(item.row);
    }
    return out;
  }, [previewOpen, resolvedRows, printCols]);

  useLayoutEffect(() => {
    if (!mounted || !previewOpen) return;
    if (layout.scale === "fit-page" || resolvedRows.length === 0) {
      setChunks([resolvedRows]);
      return;
    }
    const root = measureRef.current;
    if (!root) return;
    const innerH = printableHeightPx(layout.orient, layout.paper);
    const head = root.querySelector(".print-letterhead") as HTMLElement | null;
    const thead = root.querySelector("thead") as HTMLElement | null;
    const trs = Array.from(root.querySelectorAll("tbody tr")) as HTMLElement[];
    const heights = trs.map((r) => r.getBoundingClientRect().height).filter((h) => h > 0);
    const sortedH = [...heights].sort((a, b) => a - b);
    const p90 = sortedH[Math.min(sortedH.length - 1, Math.floor(sortedH.length * 0.9))] ?? 20;
    const rowH = Math.max(10, heights.length ? p90 : 20);
    const chrome =
      (head?.getBoundingClientRect().height ?? 44) +
      (thead?.getBoundingClientRect().height ?? 24) +
      16;
    const usable = Math.max(rowH, innerH - chrome);
    const per = Math.max(1, Math.floor(usable / rowH));
    const next: Array<Array<Record<string, string>>> = [];
    for (let i = 0; i < resolvedRows.length; i += per) {
      next.push(resolvedRows.slice(i, i + per));
    }
    setChunks(next.length > 0 ? next : [[]]);
  }, [mounted, previewOpen, resolvedRows, printCols, layout.orient, layout.paper, layout.scale]);

  if (!mounted || !previewOpen) return null;

  return (
    <>
      {createPortal(
        <div
          className="print-measure no-print"
          ref={measureRef}
          aria-hidden="true"
          style={{ ["--print-type" as string]: String(type) }}
        >
          <ListPrintSheet
            title={title}
            subtitle={fullSubtitle}
            companyName={data.settings.companyName}
            companyAddress={data.settings.companyAddress}
            companyPhone={data.settings.companyPhone}
            companyEmail={data.settings.companyEmail}
            columns={printCols}
            rows={sample}
            continued={false}
          />
        </div>,
        document.body,
      )}
      {createPortal(
        <PrintFrame>
          {chunks.map((chunk, i) => (
            <ListPrintSheet
              key={i}
              title={title}
              subtitle={fullSubtitle}
              companyName={data.settings.companyName}
              companyAddress={data.settings.companyAddress}
              companyPhone={data.settings.companyPhone}
              companyEmail={data.settings.companyEmail}
              columns={printCols}
              rows={chunk}
              continued={i > 0}
            />
          ))}
        </PrintFrame>,
        document.body,
      )}
    </>
  );
}
