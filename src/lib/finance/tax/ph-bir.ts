import { vatBalances } from "../ledger";
import { PH_PAYROLL_CODES } from "./ph-payroll";
import type { Employee, FinanceData, JournalEntry } from "../types";

/**
 * Practical PH payroll / VAT helpers for the books and accountant.
 * Not a substitute for BIR eFiling, eBIRForms, or full TRAIN year-end annualization.
 */

export const BIR_BOOKS_DISCLAIMER = "For books / accountant — not a substitute for BIR eFiling.";

/** RA 10963 (TRAIN) Sec. 32(B)(7)(e) tax-exempt 13th-month & other benefits cap (₱90,000 in cents). */
export const THIRTEENTH_MONTH_EXEMPT_CAP = 9_000_000;

export type ThirteenthMonthRow = {
  employeeId: string;
  name: string;
  hireDate: string;
  year: number;
  monthsCounted: number;
  /** Basic salary used for the estimate (monthly rate for salary; 0 for hourly without posts). */
  monthlyBasic: number;
  /** Gross basic posted on paychecks in the calendar year (cents), when available. */
  postedGross: number;
  /** Estimated 13th-month pay in cents. */
  estimate: number;
  /** Tax-exempt portion up to ₱90,000 cap (cents). */
  taxExempt: number;
  /** Taxable excess above ₱90,000 cap (cents). */
  taxableExcess: number;
  source: "posted" | "pro-rata-rate" | "none";
  note: string;
};

function yearBounds(year: number): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

function parseIso(iso: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || "").trim());
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/**
 * Inclusive calendar months from start through end within the year.
 * Hire on any day of a month counts that month (common small-business pro-rata).
 */
export function monthsWorkedInYear(hireDate: string, year: number, asOf?: string): number {
  const { from, to } = yearBounds(year);
  const endIso = !asOf || asOf > to ? to : asOf < from ? from : asOf;
  const hire = parseIso(hireDate && hireDate >= from ? hireDate : from);
  const end = parseIso(endIso);
  if (!hire || !end) return 0;
  if (end.y < year || hire.y > year) return 0;
  const startMonth = hire.y === year ? hire.m : 1;
  const endMonth = end.y === year ? end.m : 12;
  if (endMonth < startMonth) return 0;
  return endMonth - startMonth + 1;
}

/** One-shot code→id map for remittance loops (avoids O(accounts) per paycheck). */
function accountIdsByCode(data: FinanceData): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of data.accounts) {
    if (a.code && !map.has(a.code)) map.set(a.code, a.id);
  }
  return map;
}

function paycheckJournal(
  data: FinanceData,
  checkId: string,
  journalId: string,
  byId?: Map<string, JournalEntry>,
): JournalEntry | undefined {
  const journal = byId?.get(journalId) ?? data.journals.find((j) => j.id === journalId);
  if (!journal) return undefined;
  if (journal.sourceType === "check" && journal.sourceId === checkId) return journal;
  return undefined;
}

type StatutoryParts = {
  gross: number;
  sssEeEr: number;
  phil: number;
  pag: number;
  wht: number;
  other: number;
  employer: number;
};

const ZERO_PARTS: StatutoryParts = {
  gross: 0,
  sssEeEr: 0,
  phil: 0,
  pag: 0,
  wht: 0,
  other: 0,
  employer: 0,
};

/** Gross basic + statutory line credits on one posted employee paycheck. */
export function paycheckStatutoryParts(
  data: FinanceData,
  check: { id: string; journalId: string; employeeId?: string; amount?: number },
  opts?: { codes?: Map<string, string>; journalsById?: Map<string, JournalEntry> },
): StatutoryParts {
  const journal = paycheckJournal(data, check.id, check.journalId, opts?.journalsById);
  if (!journal) return ZERO_PARTS;
  const codes = opts?.codes ?? accountIdsByCode(data);
  const payrollId = codes.get("5300");
  const sssId = codes.get(PH_PAYROLL_CODES.sss);
  const philId = codes.get(PH_PAYROLL_CODES.philhealth);
  const pagId = codes.get(PH_PAYROLL_CODES.pagibig);
  const whtId = codes.get(PH_PAYROLL_CODES.wht);
  const otherId = codes.get(PH_PAYROLL_CODES.other);
  const erId = codes.get(PH_PAYROLL_CODES.employer);
  let gross = 0;
  let fallbackExpense = 0;
  let sssEeEr = 0;
  let phil = 0;
  let pag = 0;
  let wht = 0;
  let other = 0;
  let employer = 0;
  for (const line of journal.lines) {
    if (payrollId && line.accountId === payrollId) gross += line.debit;
    if (line.debit > 0 && (!erId || line.accountId !== erId)) fallbackExpense += line.debit;
    if (sssId && line.accountId === sssId) sssEeEr += line.credit;
    if (philId && line.accountId === philId) phil += line.credit;
    if (pagId && line.accountId === pagId) pag += line.credit;
    if (whtId && line.accountId === whtId) wht += line.credit;
    if (otherId && line.accountId === otherId) other += line.credit;
    if (erId && line.accountId === erId) employer += line.debit;
  }
  if (gross === 0) gross = fallbackExpense || (check.amount ?? 0);
  return { gross, sssEeEr, phil, pag, wht, other, employer };
}

const BONUS_OR_13TH_MEMO = /\b(13th|bonus)\b/i;

function postedGrossInYear(
  data: FinanceData,
  employeeId: string,
  year: number,
  asOf?: string,
  opts?: { codes?: Map<string, string>; journalsById?: Map<string, JournalEntry> },
): number {
  const { from, to: yearEnd } = yearBounds(year);
  const to = asOf && asOf.startsWith(String(year)) && asOf < yearEnd ? asOf : yearEnd;
  const revDateBySource = new Map<string, string>();
  for (const j of data.journals ?? []) {
    if (j.sourceType === "reversal" && j.sourceId) revDateBySource.set(j.sourceId, j.date);
  }
  const jMap = opts?.journalsById ?? new Map((data.journals ?? []).map((j) => [j.id, j]));
  let total = 0;
  for (const check of data.checks ?? []) {
    if (check.employeeId !== employeeId) continue;
    if (BONUS_OR_13TH_MEMO.test(check.memo || "")) continue;
    const date = check.postDate || check.issueDate;
    if (!date || date < from || date > to) continue;
    if (check.status === "voided" || check.status === "bounced") {
      const revDate =
        (check.reversalJournalId ? jMap.get(check.reversalJournalId)?.date : undefined) ??
        (check.journalId ? revDateBySource.get(check.journalId) : undefined);
      if (!revDate || revDate <= to) continue;
    }
    total += paycheckStatutoryParts(data, check, opts).gross;
  }
  return total;
}

/**
 * Estimate 13th-month pay (PD 851 style) for one employee.
 *
 * Assumptions (shown in UI):
 * - Basic salary only (this app’s paycheck gross on 5300). Not OT, allowances, or bonuses.
 * - Prefer posted paycheck gross in the calendar year ÷ 12.
 * - Else for salaried staff: monthly rate × months worked in year ÷ 12.
 * - Months worked: inclusive from hire (or Jan 1) through as-of (or Dec 31); any day in a month counts.
 * - Hourly without posted slips: no estimate.
 * - Does not apply the ₱90,000 fringe benefit exclusion or year-end annualization.
 */
export function estimate13thMonth(
  data: FinanceData,
  employee: Employee,
  year: number,
  asOf?: string,
  opts?: { codes?: Map<string, string>; journalsById?: Map<string, JournalEntry> },
): ThirteenthMonthRow {
  const monthsCounted = monthsWorkedInYear(employee.hireDate || `${year}-01-01`, year, asOf);
  const postedGross = postedGrossInYear(data, employee.id, year, asOf, opts);
  if (postedGross > 0) {
    const estimate = Math.round(postedGross / 12);
    const taxExempt = Math.min(estimate, THIRTEENTH_MONTH_EXEMPT_CAP);
    const taxableExcess = Math.max(0, estimate - THIRTEENTH_MONTH_EXEMPT_CAP);
    return {
      employeeId: employee.id,
      name: employee.name,
      hireDate: employee.hireDate || "",
      year,
      monthsCounted,
      monthlyBasic: employee.payType === "salary" ? employee.rate : 0,
      postedGross,
      estimate,
      taxExempt,
      taxableExcess,
      source: "posted",
      note: "Posted paycheck gross ÷ 12",
    };
  }
  if (employee.payType === "salary" && employee.rate > 0 && monthsCounted > 0) {
    const estimate = Math.round((employee.rate * monthsCounted) / 12);
    const taxExempt = Math.min(estimate, THIRTEENTH_MONTH_EXEMPT_CAP);
    const taxableExcess = Math.max(0, estimate - THIRTEENTH_MONTH_EXEMPT_CAP);
    return {
      employeeId: employee.id,
      name: employee.name,
      hireDate: employee.hireDate || "",
      year,
      monthsCounted,
      monthlyBasic: employee.rate,
      postedGross: 0,
      estimate,
      taxExempt,
      taxableExcess,
      source: "pro-rata-rate",
      note: `${monthsCounted}/12 × monthly rate`,
    };
  }
  return {
    employeeId: employee.id,
    name: employee.name,
    hireDate: employee.hireDate || "",
    year,
    monthsCounted,
    monthlyBasic: employee.payType === "salary" ? employee.rate : 0,
    postedGross: 0,
    estimate: 0,
    taxExempt: 0,
    taxableExcess: 0,
    source: "none",
    note:
      employee.payType === "hourly" ? "Hourly — post paychecks first" : "No rate / not yet hired",
  };
}

export function thirteenthMonthEstimates(
  data: FinanceData,
  year: number,
  asOf?: string,
): ThirteenthMonthRow[] {
  const codes = accountIdsByCode(data);
  const journalsById = new Map(data.journals.map((j) => [j.id, j]));
  const opts = { codes, journalsById };
  return [...(data.employees ?? [])]
    .filter((e) => e.active || postedGrossInYear(data, e.id, year, asOf, opts) > 0)
    .map((e) => estimate13thMonth(data, e, year, asOf, opts))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function thirteenthMonthCsvRows(
  data: FinanceData,
  year: number,
  asOf?: string,
): Array<Record<string, string | number>> {
  return thirteenthMonthEstimates(data, year, asOf).map((r) => ({
    Year: r.year,
    Employee: r.name,
    "Hire date": r.hireDate,
    "Months counted": r.monthsCounted,
    "Monthly basic": r.monthlyBasic / 100,
    "Posted gross YTD": r.postedGross / 100,
    "13th month estimate": r.estimate / 100,
    "Tax-exempt (≤₱90k)": r.taxExempt / 100,
    "Taxable excess": r.taxableExcess / 100,
    Basis: r.note,
    Note: BIR_BOOKS_DISCLAIMER,
  }));
}

/** 1601-C style remittance lines from posted employee withholdings (not eBIRForms XML). */
export function withholding1601cRows(
  data: FinanceData,
  from: string,
  to: string,
): Array<Record<string, string | number>> {
  const rows: Array<Record<string, string | number>> = [];
  const codes = accountIdsByCode(data);
  const journalsById = new Map(data.journals.map((j) => [j.id, j]));
  const empById = new Map((data.employees ?? []).map((e) => [e.id, e]));
  const revDates = new Map<string, string>();
  for (const j of data.journals) {
    if (j.sourceType === "reversal" && j.sourceId) revDates.set(j.sourceId, j.date);
  }
  const checks = [...(data.checks ?? [])]
    .filter((c) => c.employeeId)
    .filter((c) => {
      const date = c.postDate || c.issueDate;
      if (!date || date < from || date > to) return false;
      if (c.status === "voided" || c.status === "bounced") {
        const revDate =
          (c.reversalJournalId && journalsById.get(c.reversalJournalId)?.date) ||
          revDates.get(c.journalId) ||
          "";
        if (!revDate || revDate <= to) return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        (a.postDate || a.issueDate).localeCompare(b.postDate || b.issueDate) ||
        a.id.localeCompare(b.id),
    );

  for (const check of checks) {
    const emp = check.employeeId ? empById.get(check.employeeId) : undefined;
    const parts = paycheckStatutoryParts(data, check, { codes, journalsById });
    const date = check.postDate || check.issueDate;
    const period = date.slice(0, 7);
    rows.push({
      Period: period,
      Date: date,
      Employee: emp?.name ?? check.payee,
      "Check #": check.checkNumber,
      "Gross pay": parts.gross / 100,
      "WHT (2214)": parts.wht / 100,
      "SSS payable (2211)": parts.sssEeEr / 100,
      "PhilHealth (2212)": parts.phil / 100,
      "Pag-IBIG (2213)": parts.pag / 100,
      "Other (2210)": parts.other / 100,
      "Employer cost (5310)": parts.employer / 100,
      "Net check": check.amount / 100,
      Note: BIR_BOOKS_DISCLAIMER,
    });
  }
  return rows;
}

/** Monthly WHT totals for a compact remittance summary. */
export function withholding1601cMonthlySummary(
  data: FinanceData,
  from: string,
  to: string,
): Array<Record<string, string | number>> {
  const byPeriod = new Map<string, { gross: number; wht: number; count: number }>();
  for (const row of withholding1601cRows(data, from, to)) {
    const period = String(row.Period);
    const cur = byPeriod.get(period) ?? { gross: 0, wht: 0, count: 0 };
    cur.gross += Number(row["Gross pay"]) || 0;
    cur.wht += Number(row["WHT (2214)"]) || 0;
    cur.count += 1;
    byPeriod.set(period, cur);
  }
  return [...byPeriod.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, v]) => ({
      Period: period,
      Paychecks: v.count,
      "Gross pay": Math.round(v.gross * 100) / 100,
      "WHT (2214)": Math.round(v.wht * 100) / 100,
      Note: BIR_BOOKS_DISCLAIMER,
    }));
}

export function vatSummaryRows(
  data: FinanceData,
  asOf?: string,
): Array<Record<string, string | number>> {
  const vat = vatBalances(data, asOf);
  return [
    {
      "As of": asOf || "",
      Account: "Output VAT Payable (2200)",
      Balance: vat.output / 100,
      Note: BIR_BOOKS_DISCLAIMER,
    },
    {
      "As of": asOf || "",
      Account: "Input VAT Receivable (1300)",
      Balance: vat.input / 100,
      Note: BIR_BOOKS_DISCLAIMER,
    },
    {
      "As of": asOf || "",
      Account: "Net VAT payable",
      Balance: vat.netPayable / 100,
      Note: BIR_BOOKS_DISCLAIMER,
    },
  ];
}
