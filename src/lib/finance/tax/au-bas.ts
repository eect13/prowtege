import { vatBalances } from "../ledger";
import { accountBalanceByCode, wageBasesForBooks, type WageBasis } from "./payroll-posts";
import {
  resolveStatutoryToggles,
  type FinanceData,
  type PayPeriod,
  type StatutoryToggles,
} from "../types";

/**
 * Australia PAYG withholding + BAS-style GST remittance stub.
 * 2026–27 ATO resident rates (15% second bracket, A$28,011–A$35,013 Medicare shade-in, 12% SG capped at A$270,830/yr) — not ATO BAS / STP.
 */
export const AU_BOOKS_DISCLAIMER =
  "Estimate for books / accountant — not a substitute for ATO BAS, STP, or PAYG filing.";

const AU_BRACKETS: Array<[cap: number, rate: number]> = [
  [1_820_000, 0],
  [4_500_000, 0.15],
  [13_500_000, 0.3],
  [19_000_000, 0.37],
  [Number.POSITIVE_INFINITY, 0.45],
];
export const AU_MEDICARE_LEVY = 0.02;
/** 2026–27 ATO Medicare levy single low-income exemption & shade-in upper threshold (cents). */
export const AU_MEDICARE_LOW_THRESHOLD = 2_801_100;
export const AU_MEDICARE_SHADE_IN_CAP = 3_501_300;
/** Australia Superannuation Guarantee rate (12.0%) and 2026–27 maximum contribution base (annualized, cents). */
export const AU_SUPER_GUARANTEE_RATE = 0.12;
export const AU_SG_MAX_CONTRIB_BASE = 27_083_000;

export type AuStatutorySelection = Partial<
  Pick<StatutoryToggles, "auPayg" | "auMedicare" | "auSuper">
>;

function periodsInYear(period: PayPeriod): number {
  if (period === "weekly") return 52;
  if (period === "biweekly") return 26;
  if (period === "semimonthly") return 24;
  return 12;
}

export type AuPaygParts = {
  annual: number;
  payg: number;
  medicare: number;
  totalWithheld: number;
  superGuarantee: number;
};

export function computeAuPayg(annualCents: number, items?: AuStatutorySelection): AuPaygParts {
  const annual = Math.max(0, Math.round(annualCents));
  const paygOn = items?.auPayg ?? true;
  const medOn = items?.auMedicare ?? true;
  const superOn = items?.auSuper ?? true;
  let remaining = annual;
  let last = 0;
  let payg = 0;
  if (paygOn) {
    for (const [cap, rate] of AU_BRACKETS) {
      const slice = Math.min(remaining, cap - last);
      if (slice > 0) {
        payg += Math.round(slice * rate);
        remaining -= slice;
      }
      last = cap;
      if (remaining <= 0) break;
    }
  }
  let medicare = 0;
  if (medOn && annual > AU_MEDICARE_LOW_THRESHOLD) {
    if (annual <= AU_MEDICARE_SHADE_IN_CAP) {
      medicare = Math.min(
        Math.round((annual - AU_MEDICARE_LOW_THRESHOLD) * 0.1),
        Math.round(annual * AU_MEDICARE_LEVY),
      );
    } else {
      medicare = Math.round(annual * AU_MEDICARE_LEVY);
    }
  }
  const sgBase = Math.min(annual, AU_SG_MAX_CONTRIB_BASE);
  const superGuarantee = superOn ? Math.round(sgBase * AU_SUPER_GUARANTEE_RATE) : 0;
  return { annual, payg, medicare, totalWithheld: payg + medicare, superGuarantee };
}

export function computeAuPaygForPeriod(
  grossCents: number,
  period: PayPeriod,
  items?: AuStatutorySelection,
): AuPaygParts {
  const gross = Math.max(0, Math.round(grossCents));
  const periods = periodsInYear(period);
  const annual = computeAuPayg(gross * periods, items);
  const payg = Math.round(annual.payg / periods);
  const medicare = Math.round(annual.medicare / periods);
  const superGuarantee = Math.round(annual.superGuarantee / periods);
  return {
    annual: gross,
    payg,
    medicare,
    totalWithheld: payg + medicare,
    superGuarantee,
  };
}

export type AuPaygRow = WageBasis & AuPaygParts;

export function auPaygRows(data: FinanceData, year: number, asOf?: string): AuPaygRow[] {
  const empById = new Map((data.employees ?? []).map((e) => [e.id, e]));
  return wageBasesForBooks(data, year, asOf).map((w) => {
    const emp = empById.get(w.employeeId);
    const items = emp ? resolveStatutoryToggles(emp) : undefined;
    return { ...w, ...computeAuPayg(w.annualized, items) };
  });
}

export type AuBasSummary = {
  gstOnSales: number;
  gstOnPurchases: number;
  netGst: number;
  grossWagesAnnual: number;
  paygEstimate: number;
  superEstimate: number;
  postedWithholdings: number;
  remittance: number;
  employees: AuPaygRow[];
};

export function auBasSummary(data: FinanceData, year: number, asOf?: string): AuBasSummary {
  const vat = vatBalances(data, asOf);
  const employees = auPaygRows(data, year, asOf);
  const grossWagesAnnual = employees.reduce((s, r) => s + r.annual, 0);
  const paygEstimate = employees.reduce((s, r) => s + r.totalWithheld, 0);
  const superEstimate = employees.reduce((s, r) => s + r.superGuarantee, 0);
  const postedWithholdings =
    accountBalanceByCode(data, "2214", asOf) + accountBalanceByCode(data, "2210", asOf);
  return {
    gstOnSales: vat.output,
    gstOnPurchases: vat.input,
    netGst: vat.netPayable,
    grossWagesAnnual,
    paygEstimate,
    superEstimate,
    postedWithholdings,
    remittance: vat.netPayable + postedWithholdings,
    employees,
  };
}

export function auBasCsvRows(
  data: FinanceData,
  year: number,
  asOf?: string,
): Array<Record<string, string | number>> {
  const s = auBasSummary(data, year, asOf);
  const rows: Array<Record<string, string | number>> = [
    {
      Year: year,
      Section: "BAS",
      Item: "GST on sales (1A / output 2200)",
      Amount: s.gstOnSales / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
    {
      Year: year,
      Section: "BAS",
      Item: "GST on purchases (1B / input 1300)",
      Amount: s.gstOnPurchases / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
    {
      Year: year,
      Section: "BAS",
      Item: "Net GST (1A − 1B)",
      Amount: s.netGst / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
    {
      Year: year,
      Section: "BAS",
      Item: "Total wages basis (W1-style, annualized)",
      Amount: s.grossWagesAnnual / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
    {
      Year: year,
      Section: "BAS",
      Item: "PAYG withheld + Medicare est. (W2-style, annualized)",
      Amount: s.paygEstimate / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
    {
      Year: year,
      Section: "BAS",
      Item: "Posted payroll withholdings (2214 + 2210)",
      Amount: s.postedWithholdings / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
    {
      Year: year,
      Section: "BAS",
      Item: "Posted BAS remittance (net GST + 2214 + 2210)",
      Amount: s.remittance / 100,
      Note: AU_BOOKS_DISCLAIMER,
    },
  ];
  for (const e of s.employees) {
    rows.push({
      Year: year,
      Section: "PAYG",
      Item: e.name,
      Amount: e.totalWithheld / 100,
      Note: `${e.note} — ${AU_BOOKS_DISCLAIMER}`,
    });
  }
  return rows;
}

export function auPaygCsvRows(
  data: FinanceData,
  year: number,
  asOf?: string,
): Array<Record<string, string | number>> {
  return auPaygRows(data, year, asOf).map((r) => ({
    Year: year,
    Employee: r.name,
    "YTD / basis wages": r.ytdGross / 100,
    Annualized: r.annual / 100,
    "PAYG estimate": r.payg / 100,
    "Medicare levy 2%": r.medicare / 100,
    "Total withheld estimate": r.totalWithheld / 100,
    "Super Guarantee 12%": r.superGuarantee / 100,
    Basis: r.note,
    Note: AU_BOOKS_DISCLAIMER,
  }));
}
