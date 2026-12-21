import { formatDate, todayIso } from "../format";
import type { FinanceData, PayrollRegime } from "../types";
import { AU_BOOKS_DISCLAIMER, computeAuPayg } from "./au-bas";
import { BIR_BOOKS_DISCLAIMER, THIRTEENTH_MONTH_EXEMPT_CAP } from "./ph-bir";
import { computePhPayroll } from "./ph-payroll";
import { computeSgCpf, SG_BOOKS_DISCLAIMER } from "./sg-cpf";
import { activePayrollRegime } from "./statutory-payroll";
import { computeUkPaye, UK_BOOKS_DISCLAIMER } from "./uk-paye";
import { computeUsPayroll, US_BOOKS_DISCLAIMER } from "./us-payroll";

export type TaxScheduleId = Exclude<PayrollRegime, "none">;

export const TAX_DISCLAIMER_SHORT =
  "Bookkeeping estimates only — not certified tax-filing software. Verify rates and statutory filings with your CPA or tax authority.";

export const TAX_DISCLAIMER_FULL =
  "Built-in VAT, GST, payroll withholding, and statutory contribution formulas are bookkeeping estimates for internal accounting and accountant review only. They do not replace official tax authority portals (BIR eBIRForms, IRS e-file, HMRC RTI, ATO STP/BAS, CPF EZPay) or licensed CPA sign-off. Always verify rates, exemptions, and filing deadlines before submitting returns.";

export const TAX_MANIFEST_BUNDLE_VERSION = "2026.1";
export const TAX_MANIFEST_REMOTE_URL =
  "https://raw.githubusercontent.com/eect13/prowtege/main/public/tax-schedules.json";

export interface TaxScheduleSpec {
  id: TaxScheduleId;
  name: string;
  taxYear: string;
  scheduleVersion: string;
  effectiveFrom: string;
  effectiveThrough: string;
  authority: string;
  officialUrl: string;
  disclaimer: string;
  summary: string;
}

export const TAX_SCHEDULES: readonly TaxScheduleSpec[] = [
  {
    id: "ph",
    name: "Philippines Statutory & TRAIN",
    taxYear: "2026",
    scheduleVersion: "2026.1",
    effectiveFrom: "2026-01-01",
    effectiveThrough: "2026-12-31",
    authority: "BIR / SSS / PhilHealth / Pag-IBIG",
    officialUrl: "https://www.bir.gov.ph",
    disclaimer: BIR_BOOKS_DISCLAIMER,
    summary:
      "BIR RR 11-2018 Annex E (₱250k exempt floor, ₱90k 13th-month cap), SSS 15% (MSC ₱5k–₱35k), PhilHealth 5% (₱10k–₱100k), Pag-IBIG 2% (₱10k cap).",
  },
  {
    id: "us",
    name: "United States FIT & FICA",
    taxYear: "2026",
    scheduleVersion: "2026.1",
    effectiveFrom: "2026-01-01",
    effectiveThrough: "2026-12-31",
    authority: "IRS / SSA",
    officialUrl: "https://www.irs.gov",
    disclaimer: US_BOOKS_DISCLAIMER,
    summary:
      "IRS Rev. Proc. 2025-32 Single FIT ($16,100 std. deduction), Social Security 6.2% (wage base $184,500), Medicare 1.45% + 0.9% over $200k.",
  },
  {
    id: "uk",
    name: "United Kingdom PAYE & Class 1 NI",
    taxYear: "2026–27",
    scheduleVersion: "2026.1",
    effectiveFrom: "2026-04-06",
    effectiveThrough: "2027-04-05",
    authority: "HMRC",
    officialUrl: "https://www.gov.uk/government/organisations/hm-revenue-customs",
    disclaimer: UK_BOOKS_DISCLAIMER,
    summary:
      "£12,570 Personal Allowance (taper >£100k), 20%/40%/45% PAYE, Class 1 NI 8%/2% EE & 15% ER above £5,000 Secondary Threshold.",
  },
  {
    id: "au",
    name: "Australia PAYG, Medicare & Super",
    taxYear: "2026–27",
    scheduleVersion: "2026.1",
    effectiveFrom: "2026-07-01",
    effectiveThrough: "2027-06-30",
    authority: "ATO",
    officialUrl: "https://www.ato.gov.au",
    disclaimer: AU_BOOKS_DISCLAIMER,
    summary:
      "ATO 2026–27 resident brackets (15% second bracket), 2% Medicare levy (A$28,011–A$35,013 shade-in), 12% Super Guarantee (A$270,830/yr cap).",
  },
  {
    id: "sg",
    name: "Singapore CPF (Age ≤55)",
    taxYear: "2026",
    scheduleVersion: "2026.1",
    effectiveFrom: "2026-01-01",
    effectiveThrough: "2026-12-31",
    authority: "CPF Board",
    officialUrl: "https://www.cpf.gov.sg",
    disclaimer: SG_BOOKS_DISCLAIMER,
    summary:
      "2026 ordinary-wage ceiling S$8,000/mo, graduated low-wage EE bands (S$500–S$750), 20% EE / 17% ER above S$750.",
  },
] as const;

export function getTaxSchedule(id: TaxScheduleId): TaxScheduleSpec {
  return TAX_SCHEDULES.find((s) => s.id === id) ?? TAX_SCHEDULES[0]!;
}

export type TaxFormulaStatus = "verified" | "expiring" | "outdated" | "error";

export interface TaxFormulaCheckResult {
  schedule: TaxScheduleSpec;
  active: boolean;
  status: TaxFormulaStatus;
  mathOk: boolean;
  mathChecksPassed: number;
  mathChecksTotal: number;
  daysRemaining: number;
  detail: string;
}

export interface TaxFormulaAuditReport {
  asOf: string;
  ok: boolean;
  errorCount: number;
  outdatedCount: number;
  expiringCount: number;
  activeCount: number;
  results: TaxFormulaCheckResult[];
}

function isoDayNum(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return Number.NaN;
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Live golden-case mathematical self-verification for each statutory engine.
 * Ensures zero NaN, integer cent precision, and exact statutory floors/ceilings.
 */
export function runFormulaMathSelfCheck(id: TaxScheduleId): {
  ok: boolean;
  passed: number;
  total: number;
  failures: string[];
} {
  const failures: string[] = [];
  let passed = 0;
  let total = 0;
  const check = (cond: boolean, label: string) => {
    total += 1;
    if (cond) passed += 1;
    else failures.push(label);
  };

  if (id === "ph") {
    // 1. ₱20,000/mo sits below ₱250k/yr TRAIN floor -> zero BIR withholding
    const low = computePhPayroll({ gross: 2_000_000, period: "monthly", statutory: true });
    check(low.bir === 0 && Number.isInteger(low.net), "PH TRAIN ₱250k floor");
    // 2. ₱120,000/mo hits SSS MSC ₱35k cap (EE 5% = ₱1,750, ER 10% = ₱3,500) + PhilHealth ₱100k cap (EE ₱2,500) + Pag-IBIG ₱10k cap (EE ₱200)
    const high = computePhPayroll({ gross: 12_000_000, period: "monthly", statutory: true });
    check(high.sssEe === 175_000 && high.sssEr === 350_000, "PH SSS 15% ₱35k MSC cap");
    check(high.philEe === 250_000 && high.philEr === 250_000, "PH PhilHealth 5% ₱100k ceiling");
    check(high.pagEe === 20_000 && high.pagEr === 20_000, "PH Pag-IBIG ₱10k cap");
    check(
      THIRTEENTH_MONTH_EXEMPT_CAP === 9_000_000 && high.bir > 0,
      "PH BIR ₱90k 13th-month cap & tax",
    );
  } else if (id === "us") {
    // 1. $16,100 annual wages -> zero FIT (exact 2026 Single standard deduction)
    const exempt = computeUsPayroll(1_610_000);
    check(
      exempt.fit === 0 && exempt.ssEe === Math.round(1_610_000 * 0.062),
      "US 2026 $16,100 std. deduction",
    );
    // 2. $250,000 annual wages -> SS capped at $184,500 wage base + 0.9% Additional Medicare above $200k
    const high = computeUsPayroll(25_000_000);
    check(
      high.ssWages === 18_450_000 && high.ssEe === Math.round(18_450_000 * 0.062),
      "US 2026 $184,500 SS wage base",
    );
    check(
      high.additionalMedicare === Math.round(5_000_000 * 0.009) && high.fit > 0,
      "US Additional Medicare >$200k",
    );
  } else if (id === "uk") {
    // 1. £12,570 -> zero PAYE & zero EE NI, ER NI 15% above £5,000 ST (£7,570 * 15% = £1,135.50)
    const pa = computeUkPaye(1_257_000);
    check(pa.paye === 0 && pa.niEe === 0, "UK £12,570 Personal Allowance & PT");
    check(pa.niEr === Math.round((1_257_000 - 500_000) * 0.15), "UK 15% ER NI above £5,000 ST");
    // 2. £125,140 -> Personal Allowance fully tapered to 0
    const high = computeUkPaye(12_514_000);
    check(high.taxable === 12_514_000 && high.paye > 0 && high.niEe > 0, "UK PA taper at £125,140");
  } else if (id === "au") {
    // 1. A$18,200 -> zero PAYG, zero Medicare (below A$28,011), 12% Super Guarantee
    const low = computeAuPayg(1_820_000);
    check(
      low.payg === 0 && low.medicare === 0 && low.superGuarantee === Math.round(1_820_000 * 0.12),
      "AU tax-free threshold & 12% Super",
    );
    // 2. A$45,000 -> 15% second bracket = (45,000 - 18,200) * 15% = A$4,020 + 2% Medicare = A$900
    const mid = computeAuPayg(4_500_000);
    check(mid.payg === 402_000 && mid.medicare === 90_000, "AU 2026–27 15% bracket & 2% Medicare");
    // 3. A$300,000 -> Super Guarantee capped at A$270,830 * 12%
    const cap = computeAuPayg(30_000_000);
    check(
      cap.superGuarantee === Math.round(27_083_000 * 0.12),
      "AU 2026–27 SG max contribution base",
    );
  } else if (id === "sg") {
    // 1. S$600/mo -> graduated EE = 0.6 * (600 - 500) = S$60, ER = 17% = S$102
    const grad = computeSgCpf(60_000);
    check(grad.ee === 6_000 && grad.er === 10_200, "SG graduated S$500–S$750 band");
    // 2. S$10,000/mo -> capped at S$8,000 OW ceiling (EE 20% = S$1,600, ER 17% = S$1,360)
    const capped = computeSgCpf(1_000_000);
    check(
      capped.ordinaryWage === 800_000 && capped.ee === 160_000 && capped.er === 136_000,
      "SG 2026 S$8,000 OW ceiling",
    );
  }

  return { ok: failures.length === 0, passed, total, failures };
}

export function activeScheduleIds(data: FinanceData): Set<TaxScheduleId> {
  const active = new Set<TaxScheduleId>();
  const primary = activePayrollRegime(data.settings);
  if (primary !== "none") active.add(primary);
  if (data.settings.modulePhPayroll) active.add("ph");
  const mods = data.settings.modules;
  if (mods?.usPayroll) active.add("us");
  if (mods?.ukPaye) active.add("uk");
  if (mods?.auBas) active.add("au");
  if (mods?.sgCpf) active.add("sg");
  return active;
}

/**
 * Offline Tax Formula Autochecker:
 * 1) Runs mathematical golden-case checks on all built-in statutory engines.
 * 2) Checks effective-year staleness against `asOf` (defaults to today).
 */
export function auditTaxFormulas(data: FinanceData, asOf = todayIso()): TaxFormulaAuditReport {
  const activeIds = activeScheduleIds(data);
  const checkDay = isoDayNum(asOf);

  const results: TaxFormulaCheckResult[] = TAX_SCHEDULES.map((schedule) => {
    const active = activeIds.has(schedule.id);
    const math = runFormulaMathSelfCheck(schedule.id);
    const endDay = isoDayNum(schedule.effectiveThrough);
    const daysRemaining =
      Number.isFinite(checkDay) && Number.isFinite(endDay) ? endDay - checkDay : 0;

    let status: TaxFormulaStatus = "verified";
    let detail = `Effective ${formatDate(schedule.effectiveFrom)}–${formatDate(schedule.effectiveThrough)} · ${math.passed}/${math.total} formula checks passed.`;

    if (!math.ok) {
      status = "error";
      detail = `Formula self-check failed: ${math.failures.join("; ")}.`;
    } else if (daysRemaining < 0) {
      status = "outdated";
      detail = `${schedule.taxYear} schedule ended ${formatDate(schedule.effectiveThrough)} (${Math.abs(daysRemaining)}d ago). Check for an updated Prowtege release or verify ${asOf.slice(0, 4)} rates with your CPA.`;
    } else if (daysRemaining <= 30) {
      status = "expiring";
      detail = `${schedule.taxYear} schedule ends ${formatDate(schedule.effectiveThrough)} (${daysRemaining === 0 ? "today" : `in ${daysRemaining}d`}). ${math.passed}/${math.total} formula checks passed.`;
    }

    return {
      schedule,
      active,
      status,
      mathOk: math.ok,
      mathChecksPassed: math.passed,
      mathChecksTotal: math.total,
      daysRemaining,
      detail,
    };
  });

  const activeResults = results.filter((r) => r.active);
  const errorCount = activeResults.filter((r) => r.status === "error").length;
  const outdatedCount = activeResults.filter((r) => r.status === "outdated").length;
  const expiringCount = activeResults.filter((r) => r.status === "expiring").length;

  return {
    asOf,
    ok: errorCount === 0 && outdatedCount === 0,
    errorCount,
    outdatedCount,
    expiringCount,
    activeCount: activeResults.length,
    results,
  };
}

export interface RemoteTaxCheckResult {
  status: "up-to-date" | "update-available" | "offline";
  checkedAt: string;
  localBundleVersion: string;
  remoteBundleVersion?: string;
  updatedSchedules: Array<{
    id: string;
    name: string;
    localYear: string;
    remoteYear: string;
    remoteThrough: string;
  }>;
  message: string;
}

/**
 * Explicit user-triggered manifest check against GitHub (never runs automatically in the background).
 */
export async function checkRemoteTaxScheduleUpdates(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 8_000,
): Promise<RemoteTaxCheckResult> {
  const checkedAt = new Date().toISOString();
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(`${TAX_MANIFEST_REMOTE_URL}?t=${Date.now()}`, {
      method: "GET",
      cache: "no-store",
      signal: controller?.signal,
    });
    if (!res.ok) {
      return {
        status: "offline",
        checkedAt,
        localBundleVersion: TAX_MANIFEST_BUNDLE_VERSION,
        updatedSchedules: [],
        message: `Could not reach formula manifest (HTTP ${res.status}). Offline self-checks remain active.`,
      };
    }
    const json = (await res.json()) as {
      schema?: string;
      bundleVersion?: string;
      schedules?: Array<{
        id: string;
        name?: string;
        taxYear?: string;
        scheduleVersion?: string;
        effectiveThrough?: string;
      }>;
    };
    if (json?.schema !== "prowtege-tax-schedules" || !Array.isArray(json.schedules)) {
      return {
        status: "offline",
        checkedAt,
        localBundleVersion: TAX_MANIFEST_BUNDLE_VERSION,
        updatedSchedules: [],
        message: "Remote manifest format unrecognized. Offline self-checks remain active.",
      };
    }

    const updatedSchedules: RemoteTaxCheckResult["updatedSchedules"] = [];
    for (const local of TAX_SCHEDULES) {
      const remote = json.schedules.find((s) => s.id === local.id);
      if (!remote) continue;
      const newerDate =
        typeof remote.effectiveThrough === "string" &&
        remote.effectiveThrough > local.effectiveThrough;
      const newerVer =
        typeof remote.scheduleVersion === "string" &&
        remote.scheduleVersion !== local.scheduleVersion;
      if (newerDate || newerVer) {
        updatedSchedules.push({
          id: local.id,
          name: local.name,
          localYear: local.taxYear,
          remoteYear: remote.taxYear || remote.effectiveThrough || "newer",
          remoteThrough: remote.effectiveThrough || "",
        });
      }
    }

    const remoteBundle = String(json.bundleVersion || TAX_MANIFEST_BUNDLE_VERSION);
    if (updatedSchedules.length > 0 || remoteBundle !== TAX_MANIFEST_BUNDLE_VERSION) {
      return {
        status: "update-available",
        checkedAt,
        localBundleVersion: TAX_MANIFEST_BUNDLE_VERSION,
        remoteBundleVersion: remoteBundle,
        updatedSchedules,
        message:
          updatedSchedules.length > 0
            ? `Newer tax tables published (${remoteBundle}) for ${updatedSchedules.map((u) => `${u.id.toUpperCase()} ${u.remoteYear}`).join(", ")}. Download the latest Prowtege release.`
            : `Newer formula bundle ${remoteBundle} is available on GitHub Releases.`,
      };
    }

    return {
      status: "up-to-date",
      checkedAt,
      localBundleVersion: TAX_MANIFEST_BUNDLE_VERSION,
      remoteBundleVersion: remoteBundle,
      updatedSchedules: [],
      message: `All built-in tax schedules match the latest published bundle (${remoteBundle}).`,
    };
  } catch {
    return {
      status: "offline",
      checkedAt,
      localBundleVersion: TAX_MANIFEST_BUNDLE_VERSION,
      updatedSchedules: [],
      message: "Offline or unreachable — built-in offline formula self-checks are still active.",
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
