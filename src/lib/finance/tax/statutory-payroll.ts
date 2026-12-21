import { computeAuPaygForPeriod } from "./au-bas";
import { computePhPayroll } from "./ph-payroll";
import { computeSgCpfForPeriod } from "./sg-cpf";
import {
  hasAnyStatutoryForRegime,
  type PayPeriod,
  type PayrollRegime,
  type Settings,
  type StatutoryToggles,
} from "../types";
import { computeUkPayeForPeriod } from "./uk-paye";
import { computeUsPayrollForPeriod } from "./us-payroll";

export type StatutoryFieldSpec = {
  key: keyof StatutoryToggles;
  label: string;
  shortLabel: string;
};

export const STATUTORY_FIELDS_BY_REGIME: Record<
  Exclude<PayrollRegime, "none">,
  StatutoryFieldSpec[]
> = {
  ph: [
    { key: "phSss", label: "SSS", shortLabel: "SSS" },
    { key: "phPhilhealth", label: "PhilHealth", shortLabel: "PhilHealth" },
    { key: "phPagibig", label: "Pag-IBIG", shortLabel: "Pag-IBIG" },
    { key: "phBir", label: "BIR / TRAIN tax", shortLabel: "TRAIN" },
  ],
  us: [
    { key: "usFit", label: "FIT (withholding)", shortLabel: "FIT" },
    { key: "usSs", label: "Social Security (6.2% EE + ER)", shortLabel: "SS" },
    { key: "usMedicare", label: "Medicare (1.45% EE + ER)", shortLabel: "Medicare" },
  ],
  uk: [
    { key: "ukPaye", label: "PAYE income tax", shortLabel: "PAYE" },
    { key: "ukNiEe", label: "NI employee (Class 1)", shortLabel: "NI EE" },
    { key: "ukNiEr", label: "NI employer (15% ER)", shortLabel: "NI ER" },
  ],
  au: [
    { key: "auPayg", label: "PAYG withholding", shortLabel: "PAYG" },
    { key: "auMedicare", label: "Medicare levy (2%)", shortLabel: "Medicare" },
    { key: "auSuper", label: "Super Guarantee (12% ER)", shortLabel: "Super" },
  ],
  sg: [
    { key: "sgCpfEe", label: "CPF employee", shortLabel: "CPF EE" },
    { key: "sgCpfEr", label: "CPF employer (17% ER)", shortLabel: "CPF ER" },
  ],
};

export const REGIME_LABEL: Record<Exclude<PayrollRegime, "none">, string> = {
  ph: "PH statutory (2026)",
  us: "US FIT + FICA (2026)",
  uk: "UK PAYE + NI (2026–27)",
  au: "AU PAYG + Super (2026–27)",
  sg: "SG CPF (2026)",
};

export function activePayrollRegime(settings: Settings): PayrollRegime {
  const cur = (settings.currency || "").toUpperCase();
  const mods = settings.modules;
  if (mods?.usPayroll && cur === "USD") return "us";
  if (mods?.ukPaye && cur === "GBP") return "uk";
  if (mods?.auBas && cur === "AUD") return "au";
  if (mods?.sgCpf && cur === "SGD") return "sg";
  if (settings.modulePhPayroll && cur === "PHP") return "ph";
  if (settings.modulePhPayroll) return "ph";
  if (mods?.usPayroll) return "us";
  if (mods?.ukPaye) return "uk";
  if (mods?.auBas) return "au";
  if (mods?.sgCpf) return "sg";
  return "none";
}

export type StatutoryCreditLine = {
  code: string;
  label: string;
  amount: number;
};

export type CompanyPayrollResult = {
  regime: PayrollRegime;
  gross: number;
  extra: number;
  net: number;
  employeeDeduct: number;
  employerCost: number;
  previewRows: Array<{ label: string; amount: number }>;
  liabilityCredits: StatutoryCreditLine[];
};

export function computeCompanyPayroll(input: {
  regime: PayrollRegime;
  gross: number;
  period: PayPeriod;
  toggles: StatutoryToggles;
  extra?: number;
}): CompanyPayrollResult {
  const gross = Math.max(0, Math.round(Number(input.gross) || 0));
  const extra = Math.max(0, Math.round(Number(input.extra) || 0));
  const regime = input.regime;
  if (gross <= 0) {
    return {
      regime,
      gross: 0,
      extra: 0,
      net: 0,
      employeeDeduct: 0,
      employerCost: 0,
      previewRows: [],
      liabilityCredits: [],
    };
  }

  const anyOn = hasAnyStatutoryForRegime(regime, input.toggles);

  if (regime === "ph") {
    const p = computePhPayroll({
      gross,
      period: input.period,
      statutory: anyOn,
      items: input.toggles,
      extra,
    });
    const previewRows: Array<{ label: string; amount: number }> = [
      { label: "SSS", amount: p.sssEe },
      { label: "PhilHealth", amount: p.philEe },
      { label: "Pag-IBIG", amount: p.pagEe },
      { label: "Withholding tax", amount: p.bir },
    ].filter((r) => r.amount > 0);
    const liabilityCredits: StatutoryCreditLine[] = [
      { code: "2211", label: "SSS payable", amount: p.sssEe + p.sssEr + p.sssEc },
      { code: "2212", label: "PhilHealth payable", amount: p.philEe + p.philEr },
      { code: "2213", label: "Pag-IBIG payable", amount: p.pagEe + p.pagEr },
      { code: "2214", label: "Withholding tax payable", amount: p.bir },
      { code: "2210", label: "Other payroll deductions", amount: p.extra },
    ].filter((r) => r.amount > 0);
    return {
      regime,
      gross,
      extra: p.extra,
      net: p.net,
      employeeDeduct: p.employeeDeduct,
      employerCost: p.employerCost,
      previewRows,
      liabilityCredits,
    };
  }

  if (regime === "us" && anyOn) {
    const p = computeUsPayrollForPeriod(gross, input.period, input.toggles);
    const eeStat = p.eeTotal;
    const employerCost = p.erTotal;
    const employeeDeduct = eeStat + extra;
    const net = gross - employeeDeduct;
    const medTotal = p.medicareEe + p.additionalMedicare;
    const previewRows = [
      { label: "FIT", amount: p.fit },
      { label: "Social Security", amount: p.ssEe },
      { label: "Medicare", amount: medTotal },
    ].filter((r) => r.amount > 0);
    const liabilityCredits = [
      { code: "2214", label: "FIT & FICA payable", amount: eeStat + employerCost },
      { code: "2210", label: "Other payroll deductions", amount: extra },
    ].filter((r) => r.amount > 0);
    return {
      regime,
      gross,
      extra,
      net,
      employeeDeduct,
      employerCost,
      previewRows,
      liabilityCredits,
    };
  }

  if (regime === "uk" && anyOn) {
    const p = computeUkPayeForPeriod(gross, input.period, input.toggles);
    const eeStat = p.eeTotal;
    const employerCost = p.niEr;
    const employeeDeduct = eeStat + extra;
    const net = gross - employeeDeduct;
    const previewRows = [
      { label: "PAYE", amount: p.paye },
      { label: "NI employee", amount: p.niEe },
    ].filter((r) => r.amount > 0);
    const liabilityCredits = [
      { code: "2214", label: "PAYE & NI payable", amount: eeStat + employerCost },
      { code: "2210", label: "Other payroll deductions", amount: extra },
    ].filter((r) => r.amount > 0);
    return {
      regime,
      gross,
      extra,
      net,
      employeeDeduct,
      employerCost,
      previewRows,
      liabilityCredits,
    };
  }

  if (regime === "au" && anyOn) {
    const p = computeAuPaygForPeriod(gross, input.period, input.toggles);
    const eeStat = p.totalWithheld;
    const employerCost = p.superGuarantee;
    const employeeDeduct = eeStat + extra;
    const net = gross - employeeDeduct;
    const previewRows = [
      { label: "PAYG withholding", amount: p.payg },
      { label: "Medicare levy", amount: p.medicare },
    ].filter((r) => r.amount > 0);
    const liabilityCredits = [
      { code: "2214", label: "PAYG & Super payable", amount: eeStat + employerCost },
      { code: "2210", label: "Other payroll deductions", amount: extra },
    ].filter((r) => r.amount > 0);
    return {
      regime,
      gross,
      extra,
      net,
      employeeDeduct,
      employerCost,
      previewRows,
      liabilityCredits,
    };
  }

  if (regime === "sg" && anyOn) {
    const p = computeSgCpfForPeriod(gross, input.period, input.toggles);
    const eeStat = p.ee;
    const employerCost = p.er;
    const employeeDeduct = eeStat + extra;
    const net = gross - employeeDeduct;
    const previewRows = [{ label: "CPF employee", amount: p.ee }].filter((r) => r.amount > 0);
    const liabilityCredits = [
      { code: "2214", label: "CPF payable", amount: eeStat + employerCost },
      { code: "2210", label: "Other payroll deductions", amount: extra },
    ].filter((r) => r.amount > 0);
    return {
      regime,
      gross,
      extra,
      net,
      employeeDeduct,
      employerCost,
      previewRows,
      liabilityCredits,
    };
  }

  return {
    regime,
    gross,
    extra,
    net: gross - extra,
    employeeDeduct: extra,
    employerCost: 0,
    previewRows: [],
    liabilityCredits:
      extra > 0 ? [{ code: "2210", label: "Other payroll deductions", amount: extra }] : [],
  };
}
