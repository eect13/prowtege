import { wageBasesForBooks, type WageBasis } from "./payroll-posts";
import {
  resolveStatutoryToggles,
  type FinanceData,
  type PayPeriod,
  type StatutoryToggles,
} from "../types";

/**
 * UK PAYE + Class 1 NI estimate stub.
 * Illustrative 2026/27-style bands — not RTI / HMRC filing.
 */
export const UK_BOOKS_DISCLAIMER =
  "Estimate for books / accountant — not a substitute for HMRC PAYE / RTI or NI filing.";

export const UK_PERSONAL_ALLOWANCE = 1_257_000;
export const UK_PA_TAPER_START = 10_000_000;
export const UK_BASIC_BAND = 3_770_000;
export const UK_HIGHER_LIMIT = 12_514_000;
export const UK_NI_PT = 1_257_000;
export const UK_NI_UEL = 5_027_000;
/** HMRC Employer Class 1 NI Secondary Threshold (£5,000 effective April 2025 / 2026–27). */
export const UK_NI_ST = 500_000;
export const UK_NI_EE_MAIN = 0.08;
export const UK_NI_EE_UPPER = 0.02;
/** HMRC Employer Class 1 NI rate (15.0% effective April 2025 / 2026–27). */
export const UK_NI_ER = 0.15;

export type UkPayeParts = {
  annual: number;
  taxable: number;
  paye: number;
  niEe: number;
  niEr: number;
  eeTotal: number;
};

export type UkStatutorySelection = Partial<Pick<StatutoryToggles, "ukPaye" | "ukNiEe" | "ukNiEr">>;

function periodsInYear(period: PayPeriod): number {
  if (period === "weekly") return 52;
  if (period === "biweekly") return 26;
  if (period === "semimonthly") return 24;
  return 12;
}

export function computeUkPaye(annualCents: number, items?: UkStatutorySelection): UkPayeParts {
  const annual = Math.max(0, Math.round(annualCents));
  const payeOn = items?.ukPaye ?? true;
  const niEeOn = items?.ukNiEe ?? true;
  const niErOn = items?.ukNiEr ?? true;
  const paReduction = annual > UK_PA_TAPER_START ? Math.floor((annual - UK_PA_TAPER_START) / 2) : 0;
  const effectivePa = Math.max(0, UK_PERSONAL_ALLOWANCE - paReduction);
  const taxable = Math.max(0, annual - effectivePa);
  const basicCap = UK_BASIC_BAND;
  const higherCap = UK_HIGHER_LIMIT;
  let paye = 0;
  if (payeOn && taxable > 0) {
    const basic = Math.min(taxable, basicCap);
    paye += Math.round(basic * 0.2);
    const higher = Math.min(Math.max(0, taxable - basicCap), Math.max(0, higherCap - basicCap));
    paye += Math.round(higher * 0.4);
    const addl = Math.max(0, taxable - higherCap);
    paye += Math.round(addl * 0.45);
  }
  const niMain = Math.max(0, Math.min(annual, UK_NI_UEL) - UK_NI_PT);
  const niUpper = Math.max(0, annual - UK_NI_UEL);
  const niEe = niEeOn
    ? Math.round(niMain * UK_NI_EE_MAIN) + Math.round(niUpper * UK_NI_EE_UPPER)
    : 0;
  const niErBase = Math.max(0, annual - UK_NI_ST);
  const niEr = niErOn ? Math.round(niErBase * UK_NI_ER) : 0;
  return { annual, taxable, paye, niEe, niEr, eeTotal: paye + niEe };
}

export function computeUkPayeForPeriod(
  grossCents: number,
  period: PayPeriod,
  items?: UkStatutorySelection,
): UkPayeParts {
  const gross = Math.max(0, Math.round(grossCents));
  const periods = periodsInYear(period);
  const annual = computeUkPaye(gross * periods, items);
  const paye = Math.round(annual.paye / periods);
  const niEe = Math.round(annual.niEe / periods);
  const niEr = Math.round(annual.niEr / periods);
  return {
    annual: gross,
    taxable: Math.round(annual.taxable / periods),
    paye,
    niEe,
    niEr,
    eeTotal: paye + niEe,
  };
}

export type UkPayeRow = WageBasis & UkPayeParts;

export function ukPayeRows(data: FinanceData, year: number, asOf?: string): UkPayeRow[] {
  const empById = new Map((data.employees ?? []).map((e) => [e.id, e]));
  return wageBasesForBooks(data, year, asOf).map((w) => {
    const emp = empById.get(w.employeeId);
    const items = emp ? resolveStatutoryToggles(emp) : undefined;
    return { ...w, ...computeUkPaye(w.annualized, items) };
  });
}

export function ukPayeCsvRows(
  data: FinanceData,
  year: number,
  asOf?: string,
): Array<Record<string, string | number>> {
  return ukPayeRows(data, year, asOf).map((r) => ({
    Year: year,
    Employee: r.name,
    "YTD / basis wages": r.ytdGross / 100,
    Annualized: r.annual / 100,
    "PAYE estimate": r.paye / 100,
    "NI employee": r.niEe / 100,
    "NI employer": r.niEr / 100,
    "EE PAYE + NI": r.eeTotal / 100,
    Basis: r.note,
    Note: UK_BOOKS_DISCLAIMER,
  }));
}
