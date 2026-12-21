import {
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  isValid,
  parseISO,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from "date-fns";

/** Live prefs synced from FinanceData.settings (default: grouping on, 2 decimals). */
export type MoneyFormatPrefs = {
  useThousandSeparators: boolean;
  decimalPlaces: number;
};

const moneyFormatPrefs: MoneyFormatPrefs = {
  useThousandSeparators: true,
  decimalPlaces: 2,
};

export function clampDecimalPlaces(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 2;
  return Math.min(4, Math.max(0, Math.round(v)));
}

export function setMoneyFormatPrefs(prefs: Partial<MoneyFormatPrefs>): void {
  if (typeof prefs.useThousandSeparators === "boolean") {
    moneyFormatPrefs.useThousandSeparators = prefs.useThousandSeparators;
  }
  if (prefs.decimalPlaces !== undefined) {
    moneyFormatPrefs.decimalPlaces = clampDecimalPlaces(prefs.decimalPlaces);
  }
}

export function getMoneyFormatPrefs(): MoneyFormatPrefs {
  return { ...moneyFormatPrefs };
}

/** Live date display format from Options → Display (typed dates stay MM/DD/YYYY). */
export type DateFormatId = "MDY" | "DMY" | "LONG";

const DATE_PATTERNS: Record<DateFormatId, string> = {
  MDY: "MM/dd/yyyy",
  DMY: "dd/MM/yyyy",
  LONG: "MMM d, yyyy",
};

let dateFormatPref: DateFormatId = "MDY";

export function parseDateFormat(raw: unknown): DateFormatId {
  return raw === "DMY" || raw === "LONG" ? raw : "MDY";
}

export function setDateFormatPref(id: DateFormatId): void {
  dateFormatPref = parseDateFormat(id);
}

export function getDateFormatPref(): DateFormatId {
  return dateFormatPref;
}

export const DATE_FORMAT_OPTIONS: { id: DateFormatId; label: string; sample: string }[] = [
  { id: "MDY", label: "MM/DD/YYYY", sample: "09/30/2026" },
  { id: "DMY", label: "DD/MM/YYYY", sample: "30/09/2026" },
  { id: "LONG", label: "Mon D, YYYY", sample: "Sep 30, 2026" },
];

export type MoneyFormatOpts = Partial<MoneyFormatPrefs>;

function resolvePrefs(opts?: MoneyFormatOpts): MoneyFormatPrefs {
  return {
    useThousandSeparators:
      typeof opts?.useThousandSeparators === "boolean"
        ? opts.useThousandSeparators
        : moneyFormatPrefs.useThousandSeparators,
    decimalPlaces:
      opts?.decimalPlaces !== undefined
        ? clampDecimalPlaces(opts.decimalPlaces)
        : moneyFormatPrefs.decimalPlaces,
  };
}

const MAX_FORMATTERS = 64;
const formatterCache = new Map<string, Intl.NumberFormat | null>();

function getCachedFormatter(
  key: string,
  create: () => Intl.NumberFormat,
): Intl.NumberFormat | null {
  if (formatterCache.has(key)) return formatterCache.get(key) ?? null;
  let fmt: Intl.NumberFormat | null;
  try {
    fmt = create();
  } catch {
    fmt = null;
  }
  if (formatterCache.size >= MAX_FORMATTERS) {
    const oldest = formatterCache.keys().next().value;
    if (oldest !== undefined) formatterCache.delete(oldest);
  }
  formatterCache.set(key, fmt);
  return fmt;
}

function formatPlain(value: number, prefs: MoneyFormatPrefs): string {
  const fmt = getCachedFormatter(
    `plain:${prefs.useThousandSeparators ? 1 : 0}:${prefs.decimalPlaces}`,
    () =>
      new Intl.NumberFormat("en-PH", {
        useGrouping: prefs.useThousandSeparators,
        minimumFractionDigits: prefs.decimalPlaces,
        maximumFractionDigits: prefs.decimalPlaces,
      }),
  );
  if (fmt) return fmt.format(value);
  const fixed = value.toFixed(prefs.decimalPlaces);
  if (!prefs.useThousandSeparators) return fixed;
  const [whole, frac] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac !== undefined ? `${grouped}.${frac}` : grouped;
}

export function formatMoney(amount: number, currency = "PHP", opts?: MoneyFormatOpts): string {
  const prefs = resolvePrefs(opts);
  const value = amount / 100;
  const code = (currency ?? "").trim();
  if (!code) return formatPlain(value, prefs);
  const digits =
    code === "JPY" && opts?.decimalPlaces === undefined && moneyFormatPrefs.decimalPlaces === 2
      ? 0
      : prefs.decimalPlaces;
  const fmt = getCachedFormatter(
    `cur:${code}:${prefs.useThousandSeparators ? 1 : 0}:${digits}`,
    () =>
      new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: code,
        useGrouping: prefs.useThousandSeparators,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
  );
  if (fmt) return fmt.format(value);
  return `${formatPlain(value, { ...prefs, decimalPlaces: digits })} ${code}`;
}

export function formatCompact(amount: number, currency = "PHP", opts?: MoneyFormatOpts): string {
  const prefs = resolvePrefs(opts);
  const value = amount / 100;
  const code = (currency ?? "").trim();
  if (!code) {
    const fmt = getCachedFormatter(
      `compact-plain:${prefs.useThousandSeparators ? 1 : 0}`,
      () =>
        new Intl.NumberFormat("en-PH", {
          notation: "compact",
          useGrouping: prefs.useThousandSeparators,
          maximumFractionDigits: 1,
        }),
    );
    return fmt ? fmt.format(value) : formatPlain(value, { ...prefs, decimalPlaces: 0 });
  }
  const fmt = getCachedFormatter(
    `compact:${code}:${prefs.useThousandSeparators ? 1 : 0}`,
    () =>
      new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: code,
        notation: "compact",
        useGrouping: prefs.useThousandSeparators,
        maximumFractionDigits: 1,
      }),
  );
  return fmt ? fmt.format(value) : formatPlain(value, { ...prefs, decimalPlaces: 0 });
}

/** Display dates using Options → Display (default MM/DD/YYYY, e.g. 09/30/2026). */
export function formatDate(iso: string): string {
  if (!iso) return "—";
  const date = parseISO(iso);
  if (!isValid(date)) return iso;
  return format(date, DATE_PATTERNS[dateFormatPref]);
}

/** Register / phone / party tables — same numeric date as the rest of the books. */
export function formatRegisterDate(iso: string, _today = todayIso()): string {
  return formatDate(iso);
}

export function formatWeekday(iso: string): string {
  if (!iso) return "";
  const date = parseISO(iso);
  if (!isValid(date)) return "";
  return format(date, "EEEE");
}

export function formatShortDate(iso: string): string {
  if (!iso) return "—";
  const date = parseISO(iso);
  if (!isValid(date)) return iso;
  return format(date, "MMM d");
}

export function formatMonth(iso: string): string {
  const date = parseISO(`${iso}-01`);
  if (!isValid(date)) return iso;
  return format(date, "MMMM yyyy");
}

export function formatGeneratedAt(at = new Date()): string {
  return format(at, `${DATE_PATTERNS[dateFormatPref]} 'at' HH:mm:ss`);
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function currentMonth(): string {
  return todayIso().slice(0, 7);
}

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function daysInMonth(year: number, month1Based: number): number {
  if (month1Based === 2 && isLeapYear(year)) return 29;
  return MONTH_DAYS[Math.min(11, Math.max(0, month1Based - 1))];
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(Date.UTC(y, m - 1, d + days));
  if (y < 100) date.setUTCFullYear(y);
  return date.toISOString().slice(0, 10);
}

/**
 * Perpetual month stepper: advances +1 calendar month from `iso` (`YYYY-MM-DD`) and clamps
 * the intended `anchorDayOfMonth` (1–31) against the true days of the target month (e.g. Feb 28
 * in common years, Feb 29 in leap years), snapping back to 29/30/31 on subsequent 30/31-day months.
 */
export function stepMonthAnchored(iso: string, anchorDayOfMonth: number): string {
  const mIso = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || "").trim());
  const y0 = mIso ? Number(mIso[1]) : Number(todayIso().slice(0, 4));
  const m0 = mIso ? Number(mIso[2]) : Number(todayIso().slice(5, 7));
  const fallbackDay = mIso ? Number(mIso[3]) : 1;
  const anchor = Math.min(31, Math.max(1, Math.round(anchorDayOfMonth || fallbackDay) || 1));
  const nextYear = m0 === 12 ? y0 + 1 : y0;
  const nextMonth = m0 === 12 ? 1 : m0 + 1;
  const nextDay = Math.min(anchor, daysInMonth(nextYear, nextMonth));
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-${String(nextDay).padStart(2, "0")}`;
}

/** Derive an invoice/bill due date from an ISO issue date and a party terms string (e.g. "Net 30", "2/10 Net 30", "EOM", "Net EOM", "COD"). */
export function dueDateFromTerms(issueDateIso: string, terms?: string): string {
  const mIso = /^(\d{4})-(\d{2})-(\d{2})$/.exec((issueDateIso || "").trim());
  if (!mIso) return issueDateIso;
  const raw = (terms ?? "").trim();
  if (!raw || /^(cod|due on receipt|cash|immediate|upon receipt)$/i.test(raw)) return issueDateIso;
  if (/^net\s*eom$/i.test(raw)) {
    const y0 = Number(mIso[1]);
    const m0 = Number(mIso[2]);
    const ny = m0 === 12 ? y0 + 1 : y0;
    const nm = m0 === 12 ? 1 : m0 + 1;
    return `${String(ny).padStart(4, "0")}-${String(nm).padStart(2, "0")}-${String(daysInMonth(ny, nm)).padStart(2, "0")}`;
  }
  if (/^(eom|end of month)$/i.test(raw)) {
    const y0 = Number(mIso[1]);
    const m0 = Number(mIso[2]);
    return `${String(y0).padStart(4, "0")}-${String(m0).padStart(2, "0")}-${String(daysInMonth(y0, m0)).padStart(2, "0")}`;
  }
  const netMatch =
    /net\s*(\d{1,3})/i.exec(raw) ??
    /^\s*(\d{1,3})\s*(?:days?|d)?\s*$/i.exec(raw) ??
    /(\d{1,3})\s*days?\b/i.exec(raw);
  if (netMatch) {
    const days = Math.max(0, Math.min(3650, Number(netMatch[1]) || 0));
    return addDaysIso(issueDateIso, days);
  }
  return issueDateIso;
}

export function parseAmountToCents(raw: string | null | undefined): number {
  let cleaned = String(raw ?? "").trim();
  if (!cleaned) return 0;
  cleaned = cleaned.replace(/[\s\u00a0]/g, "");
  cleaned = cleaned.replace(/[₱$€£¥]/g, "");
  let neg = false;
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    neg = true;
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned.endsWith("-")) {
    neg = true;
    cleaned = cleaned.slice(0, -1);
  }
  if (cleaned.startsWith("-")) {
    neg = true;
    cleaned = cleaned.slice(1);
  }
  if (cleaned.startsWith("+")) cleaned = cleaned.slice(1);
  cleaned = cleaned.replace(/,/g, "");
  if (!cleaned) return 0;
  const match = /^(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!match || (!match[1] && !match[2])) {
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) * (neg ? -1 : 1);
  }
  const whole = Number(match[1] || "0");
  const rawFrac = match[2] ?? "";
  const frac2 = rawFrac.padEnd(2, "0").slice(0, 2);
  const carry = rawFrac.length >= 3 && rawFrac[2] >= "5" ? 1 : 0;
  const cents = whole * 100 + Number(frac2) + carry;
  return neg ? -cents : cents;
}

export type StrictAmountResult = { ok: true; cents: number } | { ok: false; error: string };

/** Strict money parser that rejects empty strings, invalid text, and disallowed signs/zero. */
export function parseStrictAmountCents(
  raw: string | null | undefined,
  opts?: { allowZero?: boolean; allowNegative?: boolean },
): StrictAmountResult {
  let cleaned = String(raw ?? "").trim();
  if (!cleaned) return { ok: false, error: "Enter an amount." };
  cleaned = cleaned.replace(/[\s\u00a0]/g, "");
  cleaned = cleaned.replace(/[₱$€£¥]/g, "");
  let neg = false;
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    neg = true;
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned.endsWith("-")) {
    neg = true;
    cleaned = cleaned.slice(0, -1);
  }
  if (cleaned.startsWith("-")) {
    neg = true;
    cleaned = cleaned.slice(1);
  }
  if (cleaned.startsWith("+")) cleaned = cleaned.slice(1);
  cleaned = cleaned.replace(/,/g, "");
  if (!cleaned) return { ok: false, error: "Enter a valid number." };
  const match = /^(\d+)(?:\.(\d*))?$|^()\.(\d+)$/.exec(cleaned);
  if (!match) return { ok: false, error: "Enter a valid number." };
  const whole = Number((match[1] ?? "0") || "0");
  const rawFrac = match[2] ?? match[4] ?? "";
  if (!Number.isSafeInteger(whole)) return { ok: false, error: "Amount is too large." };
  const frac2 = rawFrac.padEnd(2, "0").slice(0, 2);
  const carry = rawFrac.length >= 3 && rawFrac[2] >= "5" ? 1 : 0;
  let cents = whole * 100 + Number(frac2) + carry;
  if (!Number.isSafeInteger(cents)) return { ok: false, error: "Amount is too large." };
  if (neg && cents > 0) cents = -cents;
  if (cents < 0 && !opts?.allowNegative) return { ok: false, error: "Amount cannot be negative." };
  if (cents === 0 && !opts?.allowZero)
    return { ok: false, error: "Amount must be greater than zero." };
  return { ok: true, cents };
}

export function titleCase(value: string): string {
  return String(value ?? "")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function isoToTyped(iso: string): string {
  if (!iso) return "";
  const date = parseISO(iso);
  if (!isValid(date)) return iso;
  return format(date, dateFormatPref === "DMY" ? "dd/MM/yyyy" : "MM/dd/yyyy");
}

/**
 * Compact typing like QuickBooks: 09131992, 091392, 91326, 0913.
 * A typed "/" is a field separator, so 1/2/26 is January 2 — not the digit
 * string 1226 (December 26). Five digits stay the parser's M/DD/YY reading
 * (11226 is 1/12/26, not 11/22/6). The mask never paints month 13.
 */
export function maskTypedDate(raw: string): string {
  const dmy = dateFormatPref === "DMY";
  const today = todayIso();
  if (raw.includes("/")) return maskExplicitSlashes(raw, dmy, today);
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  return maskDigitGroups(digits, dmy, today);
}

/** Groupings that mirror typedToIso's digit readings, preferred reading first. */
function candidateMasks(digits: string): string[] {
  const n = digits.length;
  const out: string[] = [];
  const add = (parts: string[]) => {
    if (parts.length < 2 || parts.some((part) => part.length === 0)) return;
    out.push(parts.join("/"));
  };
  if (n === 3) {
    add([digits[0] ?? "", digits.slice(1)]);
  } else if (n === 4) {
    add([digits.slice(0, 2), digits.slice(2)]);
    add([digits[0] ?? "", digits.slice(1, 3), digits.slice(3)]);
    add([digits[0] ?? "", digits.slice(1)]);
  } else if (n === 5) {
    // Ambiguous five-digit strings are M/DD/YY (DMY: D/MM/YY). No second reading.
    add([digits[0] ?? "", digits.slice(1, 3), digits.slice(3)]);
  } else if (n === 6) {
    add([digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]);
    add([digits[0] ?? "", digits.slice(1, 3), digits.slice(3)]);
  } else if (n === 7) {
    add([digits[0] ?? "", digits.slice(1, 3), digits.slice(3)]);
  } else if (n === 8) {
    add([digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]);
    add([digits[0] ?? "", digits.slice(1, 3), digits.slice(3)]);
  }
  return out;
}

function maskMonth(mask: string, dmy: boolean): number | null {
  const fields = mask.split("/");
  const month = dmy ? fields[1] : fields[0];
  if (!month) return null;
  return Number(month);
}

function maskDigitGroups(digits: string, dmy: boolean, today: string): string {
  if (!digits) return "";
  if (digits.length <= 2) return digits;
  const target = isoFromDigits(digits, today, dmy);
  for (const mask of candidateMasks(digits)) {
    const month = maskMonth(mask, dmy);
    if (month !== null && month > 12) continue;
    if (isoFromSlashed(mask, today, dmy) === target) return mask;
  }
  return digits;
}

function maskExplicitSlashes(raw: string, dmy: boolean, today: string): string {
  const cleaned = raw
    .replace(/[^\d/]/g, "")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+/, "");
  if (!cleaned) return "";
  const trailing = cleaned.endsWith("/");
  const body = trailing ? cleaned.slice(0, -1) : cleaned;
  if (!body) return trailing ? "/" : "";
  const bits = body.split("/");
  const parts = bits.slice(0, 3);
  if (bits.length > 3) parts[2] = `${parts[2] ?? ""}${bits.slice(3).join("")}`;
  const monthStr = dmy ? (parts[1] ?? "") : (parts[0] ?? "");
  if (monthStr !== "" && Number(monthStr) > 12) {
    return maskDigitGroups(cleaned.replace(/\D/g, "").slice(0, 8), dmy, today);
  }
  const masked = parts.join("/");
  return trailing ? `${masked}/` : masked;
}

function expandYear(yy: number, today: string): number {
  const nowY = Number(today.slice(0, 4)) || new Date().getFullYear();
  const as20 = 2000 + yy;
  const as19 = 1900 + yy;
  if (as20 <= nowY + 1 && as20 >= nowY - 80) return as20;
  return as19;
}

function isoFromParts(year: number, month: number, day: number): string {
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return "";
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = parseISO(iso);
  if (!isValid(date)) return "";
  if (date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day)
    return "";
  return iso;
}

function yearFromTyped(ys: string, today: string): number {
  if (!/^\d+$/.test(ys) || ys.length > 4) return 0;
  if (ys.length === 4) return Number(ys);
  return expandYear(Number(ys), today);
}

/** Honor "/" as month/day/year separators (MDY unless DMY). */
function isoFromSlashed(raw: string, today: string, dmy: boolean): string {
  let cleaned = raw
    .trim()
    .replace(/[^\d/]/g, "")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+/, "");
  if (cleaned.endsWith("/")) cleaned = cleaned.slice(0, -1);
  if (!cleaned) return "";
  const parts = cleaned.split("/");
  if (parts.some((part) => part.length === 0)) return "";
  const nowY = Number(today.slice(0, 4));
  const nowM = Number(today.slice(5, 7));
  if (parts.length === 1) {
    if (parts[0].length > 2) return "";
    return isoFromParts(nowY, nowM, Number(parts[0]));
  }
  if (parts.length === 2) {
    const [a, b] = parts;
    if (!a || !b || a.length > 2 || b.length > 2) return "";
    return dmy
      ? isoFromParts(nowY, Number(b), Number(a))
      : isoFromParts(nowY, Number(a), Number(b));
  }
  if (parts.length === 3) {
    const [a, b, ys] = parts;
    if (!a || !b || !ys || a.length > 2 || b.length > 2) return "";
    const year = yearFromTyped(ys, today);
    return dmy
      ? isoFromParts(year, Number(b), Number(a))
      : isoFromParts(year, Number(a), Number(b));
  }
  return "";
}

function isoFromDigits(digits: string, today: string, dmy: boolean): string {
  if (!digits) return "";
  const nowY = Number(today.slice(0, 4));
  const nowM = Number(today.slice(5, 7));
  const fromMdy = (a: number, b: number, year: number) =>
    dmy ? isoFromParts(year, b, a) : isoFromParts(year, a, b);

  if (digits.length === 3) {
    return fromMdy(Number(digits[0]), Number(digits.slice(1)), nowY);
  }
  if (digits.length === 4) {
    const twoTwo = fromMdy(Number(digits.slice(0, 2)), Number(digits.slice(2, 4)), nowY);
    if (twoTwo) return twoTwo;
    return fromMdy(Number(digits[0]), Number(digits.slice(1)), nowY);
  }
  if (digits.length === 5) {
    return fromMdy(
      Number(digits[0]),
      Number(digits.slice(1, 3)),
      expandYear(Number(digits.slice(3)), today),
    );
  }
  if (digits.length === 6) {
    const compact = fromMdy(
      Number(digits.slice(0, 2)),
      Number(digits.slice(2, 4)),
      expandYear(Number(digits.slice(4)), today),
    );
    if (compact) return compact;
    return fromMdy(
      Number(digits[0]),
      Number(digits.slice(1, 3)),
      expandYear(Number(digits.slice(3)), today),
    );
  }
  if (digits.length === 7) {
    return fromMdy(Number(digits[0]), Number(digits.slice(1, 3)), Number(digits.slice(3)));
  }
  if (digits.length === 8) {
    return fromMdy(Number(digits.slice(0, 2)), Number(digits.slice(2, 4)), Number(digits.slice(4)));
  }
  if (digits.length === 1 || digits.length === 2) {
    const day = Number(digits);
    return isoFromParts(nowY, nowM, day);
  }
  return "";
}

/**
 * QuickBooks Desktop date shortcuts:
 * - T = today
 * - + / - = next / previous day
 * - W / K = start / end of weeK (Sunday / Saturday)
 * - M / H = start / end of montH
 * - Y / R = start / end of yeaR
 */
export function applyQuickBooksDateKey(
  currentIso: string,
  key: string,
  today = todayIso(),
): string | null {
  const baseStr =
    /^\d{4}-\d{2}-\d{2}$/.test(currentIso) && isValid(parseISO(currentIso)) ? currentIso : today;
  const baseDate = parseISO(baseStr);
  const k = key.toLowerCase();
  if (k === "t") return today;
  if (key === "+" || key === "=") return addDaysIso(baseStr, 1);
  if (key === "-" || key === "_") return addDaysIso(baseStr, -1);
  if (k === "w") return format(startOfWeek(baseDate, { weekStartsOn: 0 }), "yyyy-MM-dd");
  if (k === "k") return format(endOfWeek(baseDate, { weekStartsOn: 0 }), "yyyy-MM-dd");
  if (k === "m") return format(startOfMonth(baseDate), "yyyy-MM-dd");
  if (k === "h") return format(endOfMonth(baseDate), "yyyy-MM-dd");
  if (k === "y") return format(startOfYear(baseDate), "yyyy-MM-dd");
  if (k === "r") return format(endOfYear(baseDate), "yyyy-MM-dd");
  return null;
}

export function typedToIso(raw: string, today = todayIso()): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && isValid(parseISO(trimmed))) return trimmed;
  const normalized = trimmed.replace(/[-.]+/g, "/");
  const dmy = dateFormatPref === "DMY";
  if (normalized.includes("/")) return isoFromSlashed(normalized, today, dmy);
  return isoFromDigits(normalized.replace(/\D/g, ""), today, dmy);
}
