import { monthlyFromPeriod, periodShare } from "./ph-payroll";
import { postedEmployeePays, wageBasesForBooks } from "./payroll-posts";
import {
  resolveStatutoryToggles,
  type FinanceData,
  type PayPeriod,
  type StatutoryToggles,
} from "../types";

/**
 * Singapore CPF employee/employer estimate stub.
 * Illustrative rates (age ≤55, ordinary wages) — not CPF Board filing.
 */
export const SG_BOOKS_DISCLAIMER =
  "Estimate for books / accountant — not a substitute for CPF Board filing.";

/** Ordinary wage ceiling per month (cents). 2026 stub. */
export const SG_OW_CEILING_MONTHLY = 800_000;
export const SG_EE_RATE = 0.2;
export const SG_ER_RATE = 0.17;

export type SgCpfParts = {
  ordinaryWage: number;
  ee: number;
  er: number;
  total: number;
};

export type SgStatutorySelection = Partial<Pick<StatutoryToggles, "sgCpfEe" | "sgCpfEr">>;

export function computeSgCpf(
  monthlyOrdinaryCents: number,
  items?: SgStatutorySelection,
): SgCpfParts {
  const ordinaryWage = Math.min(
    SG_OW_CEILING_MONTHLY,
    Math.max(0, Math.round(monthlyOrdinaryCents)),
  );
  const eeOn = items?.sgCpfEe ?? true;
  const erOn = items?.sgCpfEr ?? true;
  let eeRaw = 0;
  let erRaw = 0;
  // 2026 CPF ordinary wage bands (age <= 55):
  // <= S$50: 0/0; <= S$500: 0% EE / 17% ER; S$500-S$750: 0.6 * (OW - 500) EE / 17% ER; > S$750: 20% EE / 17% ER
  if (ordinaryWage > 5_000 && ordinaryWage <= 50_000) {
    erRaw = Math.round(ordinaryWage * SG_ER_RATE);
  } else if (ordinaryWage > 50_000 && ordinaryWage <= 75_000) {
    eeRaw = Math.round((ordinaryWage - 50_000) * 0.6);
    erRaw = Math.round(ordinaryWage * SG_ER_RATE);
  } else if (ordinaryWage > 75_000) {
    eeRaw = Math.round(ordinaryWage * SG_EE_RATE);
    erRaw = Math.round(ordinaryWage * SG_ER_RATE);
  }
  const ee = eeOn ? eeRaw : 0;
  const er = erOn ? erRaw : 0;
  return { ordinaryWage, ee, er, total: ee + er };
}

export function computeSgCpfForPeriod(
  grossCents: number,
  period: PayPeriod,
  items?: SgStatutorySelection,
): SgCpfParts {
  const monthly = monthlyFromPeriod(grossCents, period);
  const monthlyParts = computeSgCpf(monthly, items);
  const ee = periodShare(monthlyParts.ee, period);
  const er = periodShare(monthlyParts.er, period);
  return {
    ordinaryWage: periodShare(monthlyParts.ordinaryWage, period),
    ee,
    er,
    total: ee + er,
  };
}

export type SgCpfRow = {
  employeeId: string;
  name: string;
  ytdGross: number;
  ordinaryWage: number;
  ee: number;
  er: number;
  total: number;
  source: string;
  note: string;
};

export function sgCpfRows(data: FinanceData, year: number, asOf?: string): SgCpfRow[] {
  const from = `${year}-01-01`;
  const to = asOf && asOf.startsWith(String(year)) ? asOf : `${year}-12-31`;
  const pays = postedEmployeePays(data, from, to);
  const empById = new Map((data.employees ?? []).map((e) => [e.id, e]));
  const byEmpMonth = new Map<string, { employeeId: string; name: string; gross: number }>();
  for (const pay of pays) {
    const monthKey = (pay.date || "").slice(0, 7) || String(year);
    const key = `${pay.employeeId}\0${monthKey}`;
    const bucket = byEmpMonth.get(key) ?? { employeeId: pay.employeeId, name: pay.name, gross: 0 };
    bucket.gross += pay.gross;
    byEmpMonth.set(key, bucket);
  }
  const fromPosts = new Map<string, SgCpfRow>();
  for (const bucket of byEmpMonth.values()) {
    const emp = empById.get(bucket.employeeId);
    const items = emp ? resolveStatutoryToggles(emp) : undefined;
    const parts = computeSgCpf(bucket.gross, items);
    const cur = fromPosts.get(bucket.employeeId) ?? {
      employeeId: bucket.employeeId,
      name: bucket.name,
      ytdGross: 0,
      ordinaryWage: 0,
      ee: 0,
      er: 0,
      total: 0,
      source: "posted",
      note: "From posted salary (S$8,000/mo OW cap)",
    };
    cur.ytdGross += bucket.gross;
    cur.ordinaryWage += parts.ordinaryWage;
    cur.ee += parts.ee;
    cur.er += parts.er;
    cur.total += parts.total;
    fromPosts.set(bucket.employeeId, cur);
  }
  const rows: SgCpfRow[] = [];
  for (const w of wageBasesForBooks(data, year, asOf)) {
    const posted = fromPosts.get(w.employeeId);
    if (posted) {
      rows.push(posted);
      continue;
    }
    const emp = empById.get(w.employeeId);
    if (!emp || emp.payType !== "salary" || emp.rate <= 0) {
      rows.push({
        employeeId: w.employeeId,
        name: w.name,
        ytdGross: 0,
        ordinaryWage: 0,
        ee: 0,
        er: 0,
        total: 0,
        source: "none",
        note: w.note,
      });
      continue;
    }
    const items = resolveStatutoryToggles(emp);
    const monthly = computeSgCpf(emp.rate, items);
    rows.push({
      employeeId: w.employeeId,
      name: w.name,
      ytdGross: w.ytdGross,
      ordinaryWage: monthly.ordinaryWage * w.monthsCounted,
      ee: monthly.ee * w.monthsCounted,
      er: monthly.er * w.monthsCounted,
      total: monthly.total * w.monthsCounted,
      source: "salary-rate",
      note: w.note,
    });
  }
  return rows;
}

export function sgCpfCsvRows(
  data: FinanceData,
  year: number,
  asOf?: string,
): Array<Record<string, string | number>> {
  return sgCpfRows(data, year, asOf).map((r) => ({
    Year: year,
    Employee: r.name,
    "YTD ordinary wages": r.ytdGross / 100,
    "OW (capped)": r.ordinaryWage / 100,
    "Employee CPF (20%)": r.ee / 100,
    "Employer CPF (17%)": r.er / 100,
    "Total CPF": r.total / 100,
    Basis: r.note,
    Note: SG_BOOKS_DISCLAIMER,
  }));
}
