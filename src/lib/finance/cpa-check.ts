import { formatDate, formatMoney, todayIso } from "./format";
import {
  balanceSheet,
  bookByBankId,
  findAccount,
  accountBalance,
  fiscalStartOn,
  incomeStatement,
  openPayables,
  openReceivables,
  pendingChecksTotal,
  spendableCash,
  trialBalance,
} from "./ledger";
import { reconcileSnapshot, recsForBank } from "./reconcile";
import { auditTaxFormulas } from "./tax/registry";
import type { FinanceData } from "./types";

export interface CpaCheckItem {
  id: string;
  status: "ok" | "warn" | "error";
  title: string;
  detail: string;
  diffCents?: number;
  href?: string;
}

export interface CpaHealthReport {
  ok: boolean;
  errorCount: number;
  warnCount: number;
  checks: CpaCheckItem[];
}

export function cpaHealthCheck(data: FinanceData, asOf = todayIso()): CpaHealthReport {
  const currency = data.settings.currency;
  const checks: CpaCheckItem[] = [];

  // 1. Trial Balance equality
  const tb = trialBalance(data, asOf);
  const tbDebit = tb.reduce((s, r) => s + r.debit, 0);
  const tbCredit = tb.reduce((s, r) => s + r.credit, 0);
  const tbDiff = tbDebit - tbCredit;
  checks.push({
    id: "tb",
    status: tbDiff === 0 ? "ok" : "error",
    title: "Trial balance",
    detail:
      tbDiff === 0
        ? `Debits equal credits (${formatMoney(tbDebit, currency)}).`
        : `Out of balance by ${formatMoney(Math.abs(tbDiff), currency)}.`,
    diffCents: tbDiff !== 0 ? tbDiff : undefined,
    href: "/ledger",
  });

  // 2. Balance Sheet equation
  const bs = balanceSheet(data, asOf);
  const bsDiff = bs.totalAssets - bs.totalLiabilitiesAndEquity;
  checks.push({
    id: "bs",
    status: bs.balanced ? "ok" : "error",
    title: "Balance sheet equation",
    detail: bs.balanced
      ? `Assets equal Liabilities + Equity (${formatMoney(bs.totalAssets, currency)}).`
      : `Assets differ from Liabilities + Equity by ${formatMoney(Math.abs(bsDiff), currency)}.`,
    diffCents: bs.balanced ? undefined : bsDiff,
    href: "/reports",
  });

  // 3. AR Subledger vs GL 1200
  const arGlAcct = findAccount(data, "1200");
  const arGl = arGlAcct ? accountBalance(data, arGlAcct.id, asOf) : 0;
  const arSub = openReceivables(data, asOf);
  const arDiff = arGl - arSub;
  checks.push({
    id: "ar-tie",
    status: arDiff === 0 ? "ok" : "error",
    title: "AR subledger vs GL 1200",
    detail:
      arDiff === 0
        ? `Open customer invoices match GL 1200 (${formatMoney(arSub, currency)}).`
        : `GL 1200 (${formatMoney(arGl, currency)}) differs from open invoices (${formatMoney(arSub, currency)}) by ${formatMoney(Math.abs(arDiff), currency)}.`,
    diffCents: arDiff !== 0 ? arDiff : undefined,
    href: "/invoices",
  });

  // 4. AP Subledger vs GL 2000
  const apGlAcct = findAccount(data, "2000");
  const apGl = apGlAcct ? accountBalance(data, apGlAcct.id, asOf) : 0;
  const apSub = openPayables(data, asOf);
  const apDiff = apGl - apSub;
  checks.push({
    id: "ap-tie",
    status: apDiff === 0 ? "ok" : "error",
    title: "AP subledger vs GL 2000",
    detail:
      apDiff === 0
        ? `Open vendor bills match GL 2000 (${formatMoney(apSub, currency)}).`
        : `GL 2000 (${formatMoney(apGl, currency)}) differs from open bills (${formatMoney(apSub, currency)}) by ${formatMoney(Math.abs(apDiff), currency)}.`,
    diffCents: apDiff !== 0 ? apDiff : undefined,
    href: "/bills",
  });

  // 5. Bank Book Cash vs Reconcile Snapshot Book Balance
  const byBank = bookByBankId(data, asOf);
  const bookErrors: string[] = [];
  const driftWarnings: string[] = [];
  let lateTotalCount = 0;
  for (const bank of data.banks) {
    if (bank.archived && (byBank[bank.id] ?? 0) === 0) continue;
    const snap = reconcileSnapshot(data, bank.id, asOf);
    const glBal = byBank[bank.id] ?? 0;
    if (snap.book !== glBal) {
      bookErrors.push(
        `${bank.nickname} (book vs GL ${formatMoney(Math.abs(snap.book - glBal), currency)})`,
      );
    }
    const latestThrough = recsForBank(data, bank.id)
      .filter((r) => r.statementDate <= asOf)
      .at(-1);
    const anchorEnding =
      latestThrough && latestThrough.statementDate === asOf
        ? latestThrough.statementEnding
        : bank.lastStatementDate === asOf &&
            typeof bank.lastStatementEnding === "number" &&
            Number.isFinite(bank.lastStatementEnding)
          ? bank.lastStatementEnding
          : null;
    const bankDrift = anchorEnding !== null ? anchorEnding - snap.reconBeg : snap.drift;
    if (bankDrift !== 0) {
      driftWarnings.push(`${bank.nickname} (begin drift ${formatMoney(bankDrift, currency)})`);
    }
    const staleCount = snap.uncleared.filter((l) => {
      if (!l.date) return false;
      const ms = Date.parse(asOf) - Date.parse(l.date);
      return Number.isFinite(ms) && ms / 86_400_000 > 90;
    }).length;
    lateTotalCount += staleCount;
  }
  const allBankIssues = [...bookErrors, ...driftWarnings];
  checks.push({
    id: "bank-recon",
    status: bookErrors.length > 0 ? "error" : driftWarnings.length > 0 ? "warn" : "ok",
    title: "Bank book & reconciliation proof",
    detail:
      allBankIssues.length === 0
        ? "Every bank's register and GL cash account agree cleanly."
        : `Check ${allBankIssues.join("; ")}.`,
    href: "/reconcile",
  });

  // 6. Spendable cash / overdraft warning
  const spendable = spendableCash(data, asOf);
  const pendingOut =
    spendable < 0
      ? pendingChecksTotal(data, undefined, { activeOnly: true, excludeSafekeeping: true, asOf })
      : 0;
  checks.push({
    id: "spendable",
    status: spendable < 0 ? "warn" : "ok",
    title: "Spendable cash",
    detail:
      spendable < 0
        ? pendingOut > 0
          ? `Operating spendable cash is negative (${formatMoney(spendable, currency)}) with ${formatMoney(pendingOut, currency)} in pending checks.`
          : `Operating spendable cash is negative (${formatMoney(spendable, currency)}). Review bank outflows and transfers in Register.`
        : `Operating spendable cash is ${formatMoney(spendable, currency)}.`,
    href: "/register",
  });

  // 7. Unclosed prior fiscal year P&L advisory
  const fyStart = fiscalStartOn(data, asOf);
  const priorEnd = `${Number(fyStart.slice(0, 4)) - 1}${fyStart.slice(4)}`;
  const dPrior = new Date(`${fyStart}T00:00:00Z`);
  dPrior.setUTCDate(dPrior.getUTCDate() - 1);
  const prevFyEnd = Number.isFinite(dPrior.getTime())
    ? dPrior.toISOString().slice(0, 10)
    : priorEnd;
  const priorPl = incomeStatement(data, prevFyEnd, undefined, { excludeClosing: false });
  const hasPriorActivity =
    priorPl.byAccount.length > 0 || priorPl.income !== 0 || priorPl.expense !== 0;
  checks.push({
    id: "fiscal-close",
    status: hasPriorActivity ? "warn" : "ok",
    title: "Prior fiscal year earnings",
    detail: hasPriorActivity
      ? `Prior fiscal year (through ${formatDate(prevFyEnd)}) still holds unclosed net ${formatMoney(priorPl.net, currency)} on 4xxx/5xxx accounts. Post a year-end closing entry in Close.`
      : "No unclosed prior fiscal year P&L balances.",
    href: "/close",
  });

  // 8. Individual journal & account reference integrity
  const accountIds = new Set(data.accounts.map((a) => a.id));
  const journalIds = new Set(data.journals.map((j) => j.id));
  const seenCodes = new Map<string, string>();
  const duplicateCodes: string[] = [];
  for (const a of data.accounts) {
    if (!a.code) continue;
    const prev = seenCodes.get(a.code);
    if (prev) duplicateCodes.push(a.code);
    else seenCodes.set(a.code, a.id);
  }
  const seenBankAccts = new Set<string>();
  let sharedBankAcctCount = 0;
  for (const b of data.banks) {
    if (!b.accountId) continue;
    if (seenBankAccts.has(b.accountId)) sharedBankAcctCount += 1;
    else seenBankAccts.add(b.accountId);
  }
  let unbalancedJournals = 0;
  let orphanedAccountLines = 0;
  for (const j of data.journals) {
    if (asOf && j.date && j.date > asOf) continue;
    let dSum = 0;
    let cSum = 0;
    for (const l of j.lines) {
      if (!accountIds.has(l.accountId)) orphanedAccountLines += 1;
      if (
        !Number.isSafeInteger(l.debit) ||
        !Number.isSafeInteger(l.credit) ||
        l.debit < 0 ||
        l.credit < 0
      ) {
        unbalancedJournals += 1;
        dSum = -1;
        break;
      }
      dSum += l.debit;
      cSum += l.credit;
    }
    if (dSum >= 0 && dSum !== cSum) unbalancedJournals += 1;
  }
  let missingDocJournals = 0;
  for (const inv of data.invoices) {
    if (inv.status !== "draft" && inv.journalId && !journalIds.has(inv.journalId))
      missingDocJournals += 1;
  }
  for (const bill of data.bills) {
    if (bill.journalId && !journalIds.has(bill.journalId)) missingDocJournals += 1;
  }
  for (const chk of data.checks) {
    if (chk.journalId && !journalIds.has(chk.journalId)) missingDocJournals += 1;
  }
  for (const r of data.receipts) {
    if (r.status !== "held" && r.journalId && !journalIds.has(r.journalId)) missingDocJournals += 1;
  }
  const integrityIssues: string[] = [];
  if (unbalancedJournals > 0) integrityIssues.push(`${unbalancedJournals} unbalanced journal(s)`);
  if (orphanedAccountLines > 0)
    integrityIssues.push(`${orphanedAccountLines} line(s) pointing to missing accounts`);
  if (duplicateCodes.length > 0)
    integrityIssues.push(`duplicate account code(s): ${[...new Set(duplicateCodes)].join(", ")}`);
  if (sharedBankAcctCount > 0)
    integrityIssues.push(`${sharedBankAcctCount} bank(s) sharing a GL cash account`);
  if (missingDocJournals > 0)
    integrityIssues.push(`${missingDocJournals} posted document(s) missing a GL journal`);
  checks.push({
    id: "ledger-integrity",
    status: integrityIssues.length === 0 ? "ok" : "error",
    title: "Journal & chart integrity",
    detail:
      integrityIssues.length === 0
        ? "All journals balance individually and every account/document link is intact."
        : `Found ${integrityIssues.join("; ")}.`,
    href: "/ledger",
  });

  // 9. 90+ day uncleared items advisory
  if (lateTotalCount > 0) {
    checks.push({
      id: "stale-recon",
      status: "warn",
      title: "Aged uncleared bank items",
      detail: `${lateTotalCount} uncleared bank ${lateTotalCount === 1 ? "item is" : "items are"} older than 90 days as of ${formatDate(asOf)}. Review or void stale checks/deposits in Reconcile.`,
      href: "/reconcile",
    });
  }

  // 10. Active closed-period override advisory
  if (data.settings.closedThrough && data.settings.allowEditClosedPeriods) {
    checks.push({
      id: "closed-override",
      status: "warn",
      title: "Closed-period override active",
      detail: `Editing dates on or before ${formatDate(data.settings.closedThrough)} is unlocked in Options. Re-lock when adjustments are complete.`,
      href: "/settings",
    });
  }

  // 11. Active tax & payroll formula autochecker (math self-check + effective-year freshness)
  const taxAudit = auditTaxFormulas(data, asOf);
  if (taxAudit.activeCount > 0) {
    const activeTax = taxAudit.results.filter((r) => r.active);
    const failed = activeTax.filter((r) => r.status === "error");
    const outdated = activeTax.filter((r) => r.status === "outdated");
    checks.push({
      id: "tax-formulas",
      status: failed.length > 0 ? "error" : outdated.length > 0 ? "warn" : "ok",
      title: "Tax & payroll formula schedule",
      detail:
        failed.length > 0
          ? failed.map((r) => `${r.schedule.name}: ${r.detail}`).join(" ")
          : outdated.length > 0
            ? outdated
                .map(
                  (r) =>
                    `${r.schedule.name} (${r.schedule.taxYear}) ended ${formatDate(r.schedule.effectiveThrough)}.`,
                )
                .join(" ") + " Review in Options → Tax & modules or verify rates with your CPA."
            : `Active statutory schedules verified (${activeTax.map((r) => `${r.schedule.id.toUpperCase()} ${r.schedule.taxYear}`).join(", ")}). Estimates only — verify filings with your CPA.`,
      href: "/settings",
    });
  }

  const errorCount = checks.filter((c) => c.status === "error").length;
  const warnCount = checks.filter((c) => c.status === "warn").length;
  return {
    ok: errorCount === 0,
    errorCount,
    warnCount,
    checks,
  };
}
