import {
  DEFAULT_SETTINGS,
  normalizeRegionalModules,
  normalizeRegisterCols,
  parseForecastDays,
  parseRecon,
  type ReconStatus,
} from "./types";
import { parseDateFormat } from "./format";
import { parseMethod } from "./methods";
import { ensureRegisterOrder } from "./register";
import { capAuditEvents } from "./audit-cap";
import { stripDangerousKeys } from "./schemas";
import type {
  Employee,
  PayType,
  Account,
  AuditEvent,
  Bank,
  Bill,
  CheckRecord,
  CloseSnapshot,
  Customer,
  FinanceData,
  Invoice,
  JournalEntry,
  Receipt,
  ReconStatement,
  Vendor,
} from "./types";

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function normalizeBooks(raw: unknown): FinanceData {
  const safeRaw = raw && typeof raw === "object" ? stripDangerousKeys(raw) : raw;
  const p = (safeRaw && typeof safeRaw === "object" ? safeRaw : {}) as Partial<FinanceData> &
    Record<string, unknown>;
  const rawSettings =
    p.settings && typeof p.settings === "object" && !Array.isArray(p.settings)
      ? (p.settings as unknown as Record<string, unknown>)
      : {};
  const merged = { ...DEFAULT_SETTINGS, ...rawSettings };
  const font = Number(merged.registerFontSize);
  const decimals = Number(merged.decimalPlaces);
  const regional = normalizeRegionalModules(
    merged as unknown as Record<string, unknown>,
    rawSettings,
  );
  const settings = {
    ...merged,
    companyTaxId: typeof merged.companyTaxId === "string" ? merged.companyTaxId : "",
    paymentInstructions:
      typeof merged.paymentInstructions === "string" ? merged.paymentInstructions : "",
    lastBackupExportedAt:
      typeof merged.lastBackupExportedAt === "string" ? merged.lastBackupExportedAt : "",
    registerFontSize: Number.isFinite(font) ? Math.min(18, Math.max(10, Math.round(font))) : 12,
    registerColumns: normalizeRegisterCols(merged.registerColumns),
    closedThrough: typeof merged.closedThrough === "string" ? merged.closedThrough : "",
    allowEditClosedPeriods: Boolean(merged.allowEditClosedPeriods),
    useThousandSeparators: merged.useThousandSeparators !== false,
    decimalPlaces: Number.isFinite(decimals) ? Math.min(4, Math.max(0, Math.round(decimals))) : 2,
    dateFormat: parseDateFormat(merged.dateFormat),
    forecastDays: parseForecastDays(merged.forecastDays),
    ...regional,
  };
  const customers = asArray<Customer>(p.customers).map((c, i) => ({
    ...c,
    sortOrder: typeof c.sortOrder === "number" ? c.sortOrder : i,
  }));
  const vendors = asArray<Vendor>(p.vendors).map((v, i) => ({
    ...v,
    accountNumber: v.accountNumber ?? "",
    sortOrder: typeof v.sortOrder === "number" ? v.sortOrder : i,
  }));
  const invoices = asArray<Invoice>(p.invoices).map((inv, i) => ({
    ...inv,
    lines: Array.isArray(inv.lines) ? inv.lines : [],
    payments: Array.isArray(inv.payments) ? inv.payments : [],
    createdAt: typeof inv.createdAt === "number" ? inv.createdAt : i,
  }));
  const bills = asArray<Bill>(p.bills).map((b, i) => ({
    ...b,
    payments: Array.isArray(b.payments)
      ? b.payments.map((pay) => ({ ...pay, recon: parseRecon(pay.recon) }))
      : [],
    reference: b.reference ?? "",
    memo: b.memo ?? "",
    taxRate: typeof b.taxRate === "number" && Number.isFinite(b.taxRate) ? b.taxRate : 0,
    sortOrder: typeof b.sortOrder === "number" ? b.sortOrder : i,
    createdAt: typeof b.createdAt === "number" ? b.createdAt : i,
  }));
  const paymentIdByJournal = new Map<string, Map<string, string>>();
  for (const inv of invoices) {
    if (!Array.isArray(inv.payments)) continue;
    const m = new Map<string, string>();
    for (const pay of inv.payments) {
      if (pay.journalId && pay.id) m.set(pay.journalId, pay.id);
    }
    paymentIdByJournal.set(inv.id, m);
  }
  const receipts = asArray<Receipt>(p.receipts).map((r, i) => {
    let recon = parseRecon(r.recon);
    // Voided or held (undeposited safekeep) receipts never clear the bank.
    if ((r.status === "void" || r.status === "held") && recon !== "reconciled") recon = "pending";
    const resolvedPaymentId =
      r.paymentId ||
      (r.kind === "payment" && r.invoiceId && r.journalId
        ? paymentIdByJournal.get(r.invoiceId)?.get(r.journalId)
        : undefined);
    return {
      ...r,
      lines: Array.isArray(r.lines) ? r.lines : [],
      receivedFrom: r.receivedFrom ?? "",
      memo: r.memo ?? "",
      method: parseMethod(r.method),
      checkNumber: r.checkNumber ?? "",
      ...(resolvedPaymentId ? { paymentId: resolvedPaymentId } : {}),
      ...(typeof r.postDate === "string" && r.postDate ? { postDate: r.postDate } : {}),
      ...(typeof r.issuingBank === "string" && r.issuingBank ? { issuingBank: r.issuingBank } : {}),
      ...(typeof r.accountId === "string" && r.accountId ? { accountId: r.accountId } : {}),
      ...(typeof r.depositedDate === "string" && r.depositedDate
        ? { depositedDate: r.depositedDate }
        : {}),
      sortOrder: typeof r.sortOrder === "number" ? r.sortOrder : i,
      recon,
      createdAt: typeof r.createdAt === "number" ? r.createdAt : i,
    };
  });
  const checks = asArray<CheckRecord>(p.checks).map((c, i) => {
    let recon = parseRecon(c.recon, c.status === "cleared" ? "cleared" : "pending");
    // Heal legacy Clear-from-Checks that wrote status without recon.
    if (recon !== "reconciled") {
      if (c.status === "cleared") recon = "cleared";
      else if (c.status === "pending") recon = "pending";
    }
    return {
      ...c,
      recon,
      ...(typeof c.taxRate === "number" && Number.isFinite(c.taxRate)
        ? { taxRate: c.taxRate }
        : {}),
      createdAt: typeof c.createdAt === "number" ? c.createdAt : i,
    };
  });
  const banksEarly = asArray<Bank>(p.banks);
  const accountToBankId = new Map<string, string>();
  for (const b of banksEarly) {
    if (b.accountId) accountToBankId.set(b.accountId, b.id);
  }
  const journals = asArray<JournalEntry>(p.journals).map((j, i) => {
    const recon = parseRecon(j.recon);
    let reconByBank: Record<string, ReconStatus> | undefined =
      j.reconByBank && typeof j.reconByBank === "object" && !Array.isArray(j.reconByBank)
        ? { ...j.reconByBank }
        : undefined;
    if (reconByBank) {
      for (const [k, v] of Object.entries(reconByBank)) {
        reconByBank[k] = parseRecon(v);
      }
    }
    // Transfers: ensure every bank leg has its own recon (legacy shared journal.recon → both legs).
    if (j.sourceType === "transfer") {
      const legBanks = new Set<string>();
      for (const line of Array.isArray(j.lines) ? j.lines : []) {
        const bid = accountToBankId.get(line.accountId);
        if (bid) legBanks.add(bid);
      }
      if (legBanks.size > 0) {
        const nextMap: Record<string, ReconStatus> = { ...(reconByBank ?? {}) };
        for (const bid of legBanks) {
          if (!Object.hasOwn(nextMap, bid)) {
            nextMap[bid] = recon;
          }
        }
        reconByBank = nextMap;
      }
    }
    return {
      ...j,
      lines: Array.isArray(j.lines) ? j.lines : [],
      recon,
      ...(reconByBank ? { reconByBank } : {}),
      ...(typeof j.taxRate === "number" && Number.isFinite(j.taxRate)
        ? { taxRate: j.taxRate }
        : {}),
      createdAt: typeof j.createdAt === "number" ? j.createdAt : i,
    };
  });
  const nextNumbers = p.nextNumbers ?? { invoice: 1, check: {}, receipt: 1, bill: 1 };
  const employees = asArray<Employee>((p as any).employees).map((e, i) => {
    const masterOn = e.statutory !== false;
    const rawItems = (e as { statutoryItems?: Partial<Employee["statutoryItems"]> }).statutoryItems;
    const baseItems = masterOn
      ? {
          phSss: true,
          phPhilhealth: true,
          phPagibig: true,
          phBir: true,
          usFit: true,
          usSs: true,
          usMedicare: true,
          ukPaye: true,
          ukNiEe: true,
          ukNiEr: true,
          auPayg: true,
          auMedicare: true,
          auSuper: true,
          sgCpfEe: true,
          sgCpfEr: true,
        }
      : {
          phSss: false,
          phPhilhealth: false,
          phPagibig: false,
          phBir: false,
          usFit: false,
          usSs: false,
          usMedicare: false,
          ukPaye: false,
          ukNiEe: false,
          ukNiEr: false,
          auPayg: false,
          auMedicare: false,
          auSuper: false,
          sgCpfEe: false,
          sgCpfEr: false,
        };
    const statutoryItems =
      rawItems && typeof rawItems === "object"
        ? {
            phSss: rawItems.phSss ?? baseItems.phSss,
            phPhilhealth: rawItems.phPhilhealth ?? baseItems.phPhilhealth,
            phPagibig: rawItems.phPagibig ?? baseItems.phPagibig,
            phBir: rawItems.phBir ?? baseItems.phBir,
            usFit: rawItems.usFit ?? baseItems.usFit,
            usSs: rawItems.usSs ?? baseItems.usSs,
            usMedicare: rawItems.usMedicare ?? baseItems.usMedicare,
            ukPaye: rawItems.ukPaye ?? baseItems.ukPaye,
            ukNiEe: rawItems.ukNiEe ?? baseItems.ukNiEe,
            ukNiEr: rawItems.ukNiEr ?? baseItems.ukNiEr,
            auPayg: rawItems.auPayg ?? baseItems.auPayg,
            auMedicare: rawItems.auMedicare ?? baseItems.auMedicare,
            auSuper: rawItems.auSuper ?? baseItems.auSuper,
            sgCpfEe: rawItems.sgCpfEe ?? baseItems.sgCpfEe,
            sgCpfEr: rawItems.sgCpfEr ?? baseItems.sgCpfEr,
          }
        : baseItems;
    return {
      ...e,
      title: e.title ?? "",
      email: e.email ?? "",
      phone: e.phone ?? "",
      payType: (e.payType === "hourly" ? "hourly" : "salary") as PayType,
      rate: typeof e.rate === "number" ? e.rate : 0,
      bankId: e.bankId ?? "",
      hireDate: e.hireDate ?? "",
      payPeriod: (e.payPeriod === "weekly" ||
      e.payPeriod === "biweekly" ||
      e.payPeriod === "semimonthly" ||
      e.payPeriod === "monthly"
        ? e.payPeriod
        : "monthly") as Employee["payPeriod"],
      statutory: masterOn,
      statutoryItems,
      active: e.active !== false,
      notes: e.notes ?? "",
      sortOrder: typeof e.sortOrder === "number" ? e.sortOrder : i,
    };
  });
  const normalizedBanks = asArray<Bank>(p.banks).map((b) => {
    const isSk =
      Boolean(b.isSafekeeping) || b.id === "bank-safe" || /-sk$/i.test((b.nickname || "").trim());
    return {
      ...b,
      ...(isSk ? { isSafekeeping: true } : {}),
      ...(b.parentBankId ? { parentBankId: b.parentBankId } : {}),
    };
  });
  const anyPayroll =
    settings.modulePhPayroll ||
    settings.modules.usPayroll ||
    settings.modules.ukPaye ||
    settings.modules.auBas ||
    settings.modules.sgCpf;
  const accounts = ensureSystemAccounts(asArray<Account>(p.accounts), {
    phPayroll: settings.modulePhPayroll,
    anyPayroll,
  });
  const registerOrderRaw =
    p.registerOrder && typeof p.registerOrder === "object" && !Array.isArray(p.registerOrder)
      ? (p.registerOrder as Record<string, unknown>)
      : {};
  const registerOrderSeed: Record<string, number> = {};
  for (const [k, v] of Object.entries(registerOrderRaw)) {
    if (typeof v === "number" && Number.isFinite(v)) registerOrderSeed[k] = v;
  }

  const base: FinanceData = {
    settings,
    banks: normalizedBanks,
    accounts,
    customers,
    vendors,
    employees,
    invoices,
    bills,
    receipts,
    checks,
    journals,
    budgetItems: asArray(p.budgetItems),
    recurrences: asArray(p.recurrences),
    reconHistory: asArray<ReconStatement>(p.reconHistory).map((r) => ({
      ...r,
      bookBalance: typeof r.bookBalance === "number" ? r.bookBalance : 0,
      explained: typeof r.explained === "number" ? r.explained : 0,
      outstandingLines: Array.isArray(r.outstandingLines) ? r.outstandingLines : [],
      ditLines: Array.isArray(r.ditLines) ? r.ditLines : [],
      adjustmentLines: Array.isArray(r.adjustmentLines) ? r.adjustmentLines : [],
      unclearedAging: r.unclearedAging ?? { d30: 0, d60: 0, d90: 0, late: 0, lateCount: 0 },
      ...(Array.isArray(r.autoJournalIds)
        ? { autoJournalIds: r.autoJournalIds.filter((id): id is string => typeof id === "string") }
        : {}),
    })),
    closeHistory: asArray<CloseSnapshot>(p.closeHistory).map((s) => ({
      ...s,
      journalId: typeof s.journalId === "string" ? s.journalId : "",
      packetPrinted: Boolean(s.packetPrinted),
    })),
    audit: capAuditEvents(
      asArray<AuditEvent>(p.audit).map((ev) => ({
        ...ev,
        who: ev.who && ev.who.trim() ? ev.who : "this browser",
        old: typeof ev.old === "string" ? ev.old : "",
        new: typeof ev.new === "string" ? ev.new : "",
      })),
    ),
    registerOrder: registerOrderSeed,
    nextNumbers: {
      invoice: nextNumbers.invoice ?? 1,
      check: { ...(nextNumbers.check ?? {}) },
      receipt: nextNumbers.receipt ?? 1,
      bill: nextNumbers.bill ?? 1,
    },
  };
  return { ...base, registerOrder: ensureRegisterOrder(base) };
}

export function ensureSystemAccounts(
  accounts: Account[],
  opts: boolean | { phPayroll: boolean; anyPayroll?: boolean },
): Account[] {
  const phPayrollModule = typeof opts === "boolean" ? opts : opts.phPayroll;
  const anyPayrollModule =
    typeof opts === "boolean" ? opts : Boolean(opts.anyPayroll || opts.phPayroll);
  let next = accounts;
  if (!next.some((a) => a.code === "3100")) {
    next = [
      ...next,
      { id: "acct-3100", code: "3100", name: "Retained Earnings", type: "equity", system: true },
    ];
  }
  if (!next.some((a) => a.code === "2200")) {
    next = [
      ...next,
      {
        id: "acct-2200",
        code: "2200",
        name: "Output VAT Payable",
        type: "liability",
        system: true,
      },
    ];
  }
  if (!next.some((a) => a.code === "1300")) {
    next = [
      ...next,
      { id: "acct-1300", code: "1300", name: "Input VAT Receivable", type: "asset", system: true },
    ];
  }
  if (!next.some((a) => a.code === "2210")) {
    next = [
      ...next,
      {
        id: "acct-2210",
        code: "2210",
        name: "Payroll Withholdings",
        type: "liability",
        system: true,
      },
    ];
  }
  // Payroll payables & employer contribution expense — only ensure when enabled.
  if (phPayrollModule) {
    if (!next.some((a) => a.code === "2211")) {
      next = [
        ...next,
        { id: "acct-2211", code: "2211", name: "SSS Payable", type: "liability", system: true },
      ];
    }
    if (!next.some((a) => a.code === "2212")) {
      next = [
        ...next,
        {
          id: "acct-2212",
          code: "2212",
          name: "PhilHealth Payable",
          type: "liability",
          system: true,
        },
      ];
    }
    if (!next.some((a) => a.code === "2213")) {
      next = [
        ...next,
        {
          id: "acct-2213",
          code: "2213",
          name: "Pag-IBIG Payable",
          type: "liability",
          system: true,
        },
      ];
    }
  }
  if (anyPayrollModule) {
    if (!next.some((a) => a.code === "2214")) {
      next = [
        ...next,
        {
          id: "acct-2214",
          code: "2214",
          name: "Withholding Tax Payable",
          type: "liability",
          system: true,
        },
      ];
    }
    if (!next.some((a) => a.code === "5310")) {
      next = [
        ...next,
        {
          id: "acct-5310",
          code: "5310",
          name: "Employer contributions",
          type: "expense",
          system: true,
        },
      ];
    }
  }
  return next;
}
