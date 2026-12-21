import { getFinanceIndex } from "../index-cache";
import { accountBalance, findAccount } from "../ledger";
import { monthsWorkedInYear, paycheckStatutoryParts } from "./ph-bir";
import type { Employee, FinanceData } from "../types";

export type PostedPay = {
  employeeId: string;
  name: string;
  date: string;
  period: string;
  checkNumber: string;
  gross: number;
  net: number;
  extra: number;
};

export function postedEmployeePays(data: FinanceData, from: string, to: string): PostedPay[] {
  const idx = getFinanceIndex(data);
  const codes = new Map<string, string>();
  for (const [code, acct] of idx.accountsByCode) codes.set(code, acct.id);
  const journalsById = idx.journalsById;
  const empById = idx.employeesById;
  const revDateBySource = new Map<string, string>();
  for (const j of data.journals ?? []) {
    if (j.sourceType === "reversal" && j.sourceId) revDateBySource.set(j.sourceId, j.date);
  }
  const rows: PostedPay[] = [];
  const checks = [...(data.checks ?? [])]
    .filter((c) => c.employeeId)
    .filter((c) => {
      const date = c.postDate || c.issueDate;
      if (!date || date < from || date > to) return false;
      if (c.status === "voided" || c.status === "bounced") {
        const revDate =
          (c.reversalJournalId ? journalsById.get(c.reversalJournalId)?.date : undefined) ??
          (c.journalId ? revDateBySource.get(c.journalId) : undefined);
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
    rows.push({
      employeeId: check.employeeId || "",
      name: emp?.name ?? check.payee,
      date,
      period: date.slice(0, 7),
      checkNumber: check.checkNumber,
      gross: parts.gross || check.amount,
      net: check.amount,
      extra: parts.other,
    });
  }
  return rows;
}

export function ytdGrossByEmployee(
  data: FinanceData,
  from: string,
  to: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of postedEmployeePays(data, from, to)) {
    out.set(row.employeeId, (out.get(row.employeeId) ?? 0) + row.gross);
  }
  return out;
}

export function employeeYtdGross(
  data: FinanceData,
  employeeId: string,
  from: string,
  to: string,
): number {
  let total = 0;
  for (const row of postedEmployeePays(data, from, to)) {
    if (row.employeeId === employeeId) total += row.gross;
  }
  return total;
}

export type WageBasis = {
  employeeId: string;
  name: string;
  hireDate: string;
  ytdGross: number;
  annualized: number;
  monthsCounted: number;
  source: "posted" | "salary-rate" | "none";
  note: string;
};

/** YTD posted gross, else salaried monthly rate × months in year (hourly needs posts). */
export function employeeWageBasis(
  data: FinanceData,
  employee: Employee,
  year: number,
  asOf?: string,
  ytdGrossOverride?: number,
): WageBasis {
  const from = `${year}-01-01`;
  const to = asOf && asOf.startsWith(String(year)) ? asOf : `${year}-12-31`;
  const monthsCounted = monthsWorkedInYear(employee.hireDate || from, year, to);
  const ytdGross = ytdGrossOverride ?? employeeYtdGross(data, employee.id, from, to);
  if (ytdGross > 0) {
    const annualized = monthsCounted > 0 ? Math.round((ytdGross * 12) / monthsCounted) : ytdGross;
    return {
      employeeId: employee.id,
      name: employee.name,
      hireDate: employee.hireDate || "",
      ytdGross,
      annualized,
      monthsCounted,
      source: "posted",
      note: "Posted paycheck gross",
    };
  }
  if (employee.payType === "salary" && employee.rate > 0 && monthsCounted > 0) {
    const ytd = employee.rate * monthsCounted;
    return {
      employeeId: employee.id,
      name: employee.name,
      hireDate: employee.hireDate || "",
      ytdGross: ytd,
      annualized: employee.rate * 12,
      monthsCounted,
      source: "salary-rate",
      note: `${monthsCounted}/12 × monthly rate`,
    };
  }
  return {
    employeeId: employee.id,
    name: employee.name,
    hireDate: employee.hireDate || "",
    ytdGross: 0,
    annualized: 0,
    monthsCounted,
    source: "none",
    note:
      employee.payType === "hourly" ? "Hourly — post paychecks first" : "No rate / not yet hired",
  };
}

export function wageBasesForBooks(data: FinanceData, year: number, asOf?: string): WageBasis[] {
  const from = `${year}-01-01`;
  const to = asOf && asOf.startsWith(String(year)) ? asOf : `${year}-12-31`;
  const byEmp = ytdGrossByEmployee(data, from, to);
  return [...(data.employees ?? [])]
    .filter((e) => e.active || (byEmp.get(e.id) ?? 0) > 0)
    .map((e) => employeeWageBasis(data, e, year, asOf, byEmp.get(e.id) ?? 0))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function accountBalanceByCode(data: FinanceData, code: string, asOf?: string): number {
  const acct = findAccount(data, code);
  return acct ? accountBalance(data, acct.id, asOf) : 0;
}
