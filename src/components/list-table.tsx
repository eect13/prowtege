import { type CSSProperties, type ReactNode } from "react";
import { ACTIONS_COL_MIN, FLEX_COL_MIN } from "@/lib/finance/fit-column";
import { cn } from "@/lib/utils";

/** Name-like columns used to absorb leftover. Lists now lock every col to stored px (sheet-style). */
const FLEX_COL = new Set([
  "payee",
  "from",
  "customer",
  "vendor",
  "memo",
  "description",
  "name",
  "party",
  "account",
  "detail",
]);

export function isListFlexCol(id: string) {
  return FLEX_COL.has(id);
}

export function listColClass(id: string) {
  if (id === "actions") return "col-actions";
  return "col-fit";
}

/** Inline width for <col>: every list column is a stored px width (drag/auto-fit apply). */
export function listColWidthStyle(_id: string, width: number, visible = true): CSSProperties | undefined {
  if (!visible) return { width: 0, minWidth: 0, overflow: "hidden" };
  return { width, minWidth: width };
}

/** Table stretches to at least card width while side-scrolling if columns overflow. */
export function listTableStyle(tableWidth: number): CSSProperties {
  const w = Math.max(tableWidth, 1);
  return { width: `max(100%, ${w}px)`, minWidth: "100%" };
}

export function listFlexMinStyle(id: string): CSSProperties | undefined {
  if (id === "actions") return { minWidth: ACTIONS_COL_MIN };
  if (FLEX_COL.has(id)) return { minWidth: FLEX_COL_MIN };
  return undefined;
}

/** Register-style card. Columns keep stored widths; the card side-scrolls when they overflow. */
export function ListCard({ className, children, ref, ...rest }: React.ComponentProps<"div">) {
  return (
    <div ref={ref} className={cn("list-card list-grid list-scroll", className)} {...rest}>
      {children}
    </div>
  );
}

export function ListEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="list-card px-4 py-6 text-center text-muted-foreground">{children}</div>
  );
}
