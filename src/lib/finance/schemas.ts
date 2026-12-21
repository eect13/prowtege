import { z } from "zod";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Recursively clone JSON-compatible values while stripping dangerous prototype-pollution keys.
 */
export function stripDangerousKeys<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    out[k] = stripDangerousKeys(v);
  }
  return out as T;
}

const PlainObjectSchema = z.custom<Record<string, unknown>>(
  (val) => typeof val === "object" && val !== null && !Array.isArray(val),
  { message: "Expected a JSON object" },
);

const ObjectArraySchema = z.array(PlainObjectSchema);

const BOOKS_ARRAY_FIELDS = [
  "banks",
  "accounts",
  "customers",
  "vendors",
  "employees",
  "invoices",
  "bills",
  "receipts",
  "checks",
  "journals",
  "budgetItems",
  "recurrences",
  "reconHistory",
  "closeHistory",
  "audit",
] as const;

const RECOGNIZED_BOOKS_CORE_KEYS = [
  "settings",
  "banks",
  "accounts",
  "customers",
  "vendors",
  "employees",
  "invoices",
  "bills",
  "receipts",
  "checks",
  "journals",
] as const;

export const FinanceDataEnvelopeSchema = z
  .looseObject({
    settings: PlainObjectSchema.optional(),
    banks: ObjectArraySchema.optional(),
    accounts: ObjectArraySchema.optional(),
    customers: ObjectArraySchema.optional(),
    vendors: ObjectArraySchema.optional(),
    employees: ObjectArraySchema.optional(),
    invoices: ObjectArraySchema.optional(),
    bills: ObjectArraySchema.optional(),
    receipts: ObjectArraySchema.optional(),
    checks: ObjectArraySchema.optional(),
    journals: ObjectArraySchema.optional(),
    budgetItems: ObjectArraySchema.optional(),
    recurrences: ObjectArraySchema.optional(),
    reconHistory: ObjectArraySchema.optional(),
    closeHistory: ObjectArraySchema.optional(),
    audit: ObjectArraySchema.optional(),
    registerOrder: PlainObjectSchema.optional(),
    nextNumbers: PlainObjectSchema.optional(),
  })
  .refine((obj) => RECOGNIZED_BOOKS_CORE_KEYS.some((key) => obj[key] !== undefined), {
    message: "Missing company ledger structure",
  });

export const COMPANY_FILE_KINDS = ["finance-manager-company", "prowtege-company"] as const;
export const WORKSPACE_BACKUP_KINDS = [
  "finance-manager-backup",
  "prowtege-backup",
  "finance-manager-all-books",
  "prowtege-all-books",
] as const;
export const YEAR_ARCHIVE_KINDS = [
  "finance-manager-year",
  "prowtege-year",
  "finance-manager-year-archive",
  "prowtege-year-archive",
] as const;

const CompanyWrapperSchema = z.looseObject({
  kind: z.enum(COMPANY_FILE_KINDS),
  version: z.number().optional(),
  savedAt: z.string().optional(),
  books: FinanceDataEnvelopeSchema,
});

const LegacyDataWrapperSchema = z.looseObject({
  kind: z.enum(["finance-manager-backup", "prowtege-backup"]).optional(),
  version: z.number().optional(),
  exportedAt: z.string().optional(),
  data: FinanceDataEnvelopeSchema,
});

const WorkspaceBackupSchema = z
  .looseObject({
    kind: z.enum(WORKSPACE_BACKUP_KINDS).optional(),
    version: z.number().optional(),
    companies: z.record(z.string().min(1), FinanceDataEnvelopeSchema),
    companyOrder: z.array(z.string()).optional(),
    activeCompanyId: z.string().optional(),
  })
  .refine((obj) => Object.keys(obj.companies).length > 0, {
    message: "Backup has no companies.",
  })
  .refine(
    (obj) =>
      obj.kind !== undefined ||
      (!("settings" in obj) && !("banks" in obj) && BOOKS_ARRAY_FIELDS.every((k) => !(k in obj))),
    { message: "Ambiguous workspace backup structure." },
  );

export const YearArchiveSchema = z.looseObject({
  kind: z.enum(YEAR_ARCHIVE_KINDS),
  version: z.number().optional(),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Packed year file has no valid through date."),
  condensedJournalId: z.string().optional(),
  condensedJournalIds: z.array(z.string()).optional(),
  savedAt: z.string().optional(),
  companyName: z.string().optional(),
  invoices: ObjectArraySchema.optional(),
  bills: ObjectArraySchema.optional(),
  receipts: ObjectArraySchema.optional(),
  checks: ObjectArraySchema.optional(),
  journals: ObjectArraySchema.optional(),
  reconHistory: ObjectArraySchema.optional(),
});

export type ValidatedBackupInput =
  | { type: "company"; books: Record<string, unknown> }
  | {
      type: "workspace";
      companies: Record<string, Record<string, unknown>>;
      companyOrder?: string[];
      activeCompanyId?: string;
    };

export function validateBackupJson(raw: unknown): ValidatedBackupInput {
  const clean = stripDangerousKeys(raw);
  if (!clean || typeof clean !== "object" || Array.isArray(clean)) {
    throw new Error("That file is not a valid Prowtege backup.");
  }
  const companyWrap = CompanyWrapperSchema.safeParse(clean);
  if (companyWrap.success) {
    return { type: "company", books: companyWrap.data.books as Record<string, unknown> };
  }
  const workspace = WorkspaceBackupSchema.safeParse(clean);
  if (workspace.success) {
    return {
      type: "workspace",
      companies: workspace.data.companies as Record<string, Record<string, unknown>>,
      companyOrder: workspace.data.companyOrder,
      activeCompanyId: workspace.data.activeCompanyId,
    };
  }
  const rawRecord = clean as Record<string, unknown>;
  if ("kind" in rawRecord && typeof rawRecord.kind === "string") {
    if (
      (WORKSPACE_BACKUP_KINDS as readonly string[]).includes(rawRecord.kind) &&
      (!rawRecord.companies ||
        typeof rawRecord.companies !== "object" ||
        Object.keys(rawRecord.companies as object).length === 0)
    ) {
      throw new Error("Backup has no companies.");
    }
    if ((COMPANY_FILE_KINDS as readonly string[]).includes(rawRecord.kind)) {
      throw new Error("That company backup file is damaged or incomplete.");
    }
  }
  const dataWrap = LegacyDataWrapperSchema.safeParse(clean);
  if (dataWrap.success && !("books" in rawRecord)) {
    return { type: "company", books: dataWrap.data.data as Record<string, unknown> };
  }
  const rawBooks = FinanceDataEnvelopeSchema.safeParse(clean);
  if (rawBooks.success) {
    return { type: "company", books: rawBooks.data as Record<string, unknown> };
  }
  throw new Error("That file is not a valid Prowtege backup.");
}

export function validateYearArchiveJson(raw: unknown) {
  const clean = stripDangerousKeys(raw);
  if (!clean || typeof clean !== "object" || Array.isArray(clean)) {
    throw new Error("That is not a packed year file.");
  }
  const obj = clean as Record<string, unknown>;
  if (
    typeof obj.kind !== "string" ||
    !(YEAR_ARCHIVE_KINDS as readonly string[]).includes(obj.kind)
  ) {
    throw new Error("That is not a packed year file.");
  }
  if (typeof obj.through !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(obj.through)) {
    throw new Error("Packed year file has no through date.");
  }
  const parsed = YearArchiveSchema.safeParse(clean);
  if (!parsed.success) {
    throw new Error("That packed year file has invalid data.");
  }
  return parsed.data;
}
