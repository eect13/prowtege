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
  spendableCash,
  trialBalance,
} from "./ledger";
import { reconcileSnapshot, recsForBank } from "./reconcile";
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
  const driftBanks: string[] = [];
  let lateTotalCount = 0;
  for (const bank of data.banks) {
    if (bank.archived && (byBank[bank.id] ?? 0) === 0) continue;
    const snap = reconcileSnapshot(data, bank.id, asOf);
    const glBal = byBank[bank.id] ?? 0;
    if (snap.book !== glBal) {
      driftBanks.push(`${bank.nickname} (book vs GL ${formatMoney(Math.abs(snap.book - glBal), currency)})`);
    }
    const latestThrough = recsForBank(data, bank.id).filter((r) => r.statementDate <= asOf).at(-1);
    const anchorEnding =
      latestThrough && latestThrough.statementDate === asOf
        ? latestThrough.statementEnding
        : bank.lastStatementDate === asOf && typeof bank.lastStatementEnding === "number" && Number.isFinite(bank.lastStatementEnding)
          ? bank.lastStatementEnding
          : null;
    const bankDrift = anchorEnding !== null ? anchorEnding - snap.reconBeg : snap.drift;
    if (bankDrift !== 0) {
      driftBanks.push(`${bank.nickname} (begin drift ${formatMoney(bankDrift, currency)})`);
    }
    const staleCount = snap.uncleared.filter((l) => {
      if (!l.date) return false;
      const ms = Date.parse(asOf) - Date.parse(l.date);
      return Number.isFinite(ms) && ms / 86_400_000 > 90;
    }).length;
    lateTotalCount += staleCount;
  }
  checks.push({
    id: "bank-recon",
    status: driftBanks.length === 0 ? "ok" : "warn",
    title: "Bank book & reconciliation proof",
    detail:
      driftBanks.length === 0
        ? "Every bank's register and GL cash account agree cleanly."
        : `Check ${driftBanks.join("; ")}.`,
    href: "/reconcile",
  });

  // 6. Spendable cash / overdraft warning
  const spendable = spendableCash(data, asOf);
  checks.push({
    id: "spendable",
    status: spendable < 0 ? "warn" : "ok",
    title: "Spendable cash",
    detail:
      spendable < 0
        ? `Operating spendable cash is negative (${formatMoney(spendable, currency)}). Issued pending checks exceed bank cash.`
        : `Operating spendable cash is ${formatMoney(spendable, currency)}.`,
    href: "/register",
  });

  // 7. Unclosed prior fiscal year P&L advisory
  const fyStart = fiscalStartOn(data, asOf);
  const priorEnd = `${Number(fyStart.slice(0, 4)) - 1}${fyStart.slice(4)}`;
  const dPrior = new Date(`${fyStart}T00:00:00Z`);
  dPrior.setUTCDate(dPrior.getUTCDate() - 1);
  const prevFyEnd = Number.isFinite(dPrior.getTime()) ? dPrior.toISOString().slice(0, 10) : priorEnd;
  const priorPl = incomeStatement(data, prevFyEnd, undefined, { excludeClosing: false });
  const hasPriorActivity = priorPl.income !== 0 || priorPl.expense !== 0;
  checks.push({
    id: "fiscal-close",
    status: hasPriorActivity ? "warn" : "ok",
    title: "Prior fiscal year earnings",
    detail: hasPriorActivity
      ? `Prior fiscal year (through ${formatDate(prevFyEnd)}) still holds unclosed net ${formatMoney(priorPl.net, currency)} on 4xxx/5xxx accounts. Post a year-end closing entry in Close.`
      : "No unclosed prior fiscal year P&L balances.",
    href: "/close",
  });

  // 8. 90+ day uncleared items advisory
  if (lateTotalCount > 0) {
    checks.push({
      id: "stale-recon",
      status: "warn",
      title: "Aged uncleared bank items",
      detail: `${lateTotalCount} uncleared bank ${lateTotalCount === 1 ? "item is" : "items are"} older than 90 days as of ${formatDate(asOf)}. Review or void stale checks/deposits in Reconcile.`,
      href: "/reconcile",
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
