import { endOfMonth, format, parseISO, startOfMonth } from "date-fns";
import { formatDate, todayIso } from "./format";
import { openPayables, openReceivables, trialBalance } from "./ledger";
import { bookBalanceOn, lastReconForBank, reconcileSnapshot } from "./reconcile";
import type { FinanceData, RecurringItem } from "./types";

export interface CloseCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  href?: string;
}

export function monthEndIso(iso = todayIso()): string {
  return format(
    endOfMonth(parseISO(iso.length >= 7 ? `${iso.slice(0, 7)}-01` : iso)),
    "yyyy-MM-dd",
  );
}

export function monthStartIso(iso = todayIso()): string {
  const src = iso.length >= 7 ? `${iso.slice(0, 7)}-01` : iso;
  return format(startOfMonth(parseISO(src)), "yyyy-MM-dd");
}

export function dueRecurring(data: FinanceData, through: string): RecurringItem[] {
  return (data.recurrences ?? [])
    .filter((r) => r.active && r.nextDate <= through)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate) || a.name.localeCompare(b.name));
}

export function closeChecklist(
  data: FinanceData,
  through: string,
): {
  items: CloseCheck[];
  ok: boolean;
  blockers: string[];
  due: RecurringItem[];
} {
  const items: CloseCheck[] = [];
  const live = data.banks.filter((b) => !b.archived);
  for (const bank of live) {
    const snap = reconcileSnapshot(data, bank.id, through);
    const lastRec = snap.latest;
    const last = lastRec?.statementDate ?? "";
    const stamped = (bank.lastStatementDate ?? "").trim();
    const uncleared = snap.uncleared;
    const recd = (last !== "" && last >= through) || (stamped !== "" && stamped >= through);
    const nothing = uncleared.length === 0 && last === "" && stamped === "";
    const book = snap.book;
    const skipEmpty = nothing && book === (bank.openingBalance ?? 0);
    const ok = recd || skipEmpty;
    const latestFinished = last >= stamped ? last : stamped;
    items.push({
      id: `bank-${bank.id}`,
      label: `${bank.nickname} statement`,
      ok,
      detail: recd
        ? `Finished ${formatDate(latestFinished)}`
        : skipEmpty
          ? "No activity — nothing to rec"
          : last
            ? uncleared.length === 0
              ? `No new entries since ${formatDate(last)} — confirm statement through ${formatDate(through)}.`
              : `Last finished ${formatDate(last)}. ${uncleared.length} uncleared.`
            : stamped
              ? `Statements stop at ${formatDate(stamped)}. Finish one through ${formatDate(through)} to close.`
              : uncleared.length === 0
                ? `No uncleared items. Confirm a statement through ${formatDate(through)}.`
                : `${uncleared.length} uncleared. Finish a statement through ${formatDate(through)}.`,
      href: "/reconcile",
    });
  }

  const due = dueRecurring(data, through);
  items.push({
    id: "recurring",
    label: "Recurring",
    ok: due.length === 0,
    detail: due.length === 0 ? "Nothing due" : `${due.map((r) => r.name).join(", ")} due`,
    href: "/settings",
  });

  const tb = trialBalance(data, through);
  const debit = tb.reduce((s, r) => s + r.debit, 0);
  const credit = tb.reduce((s, r) => s + r.credit, 0);
  items.push({
    id: "tb",
    label: "Trial balance",
    ok: debit === credit,
    detail: debit === credit ? "In balance" : "Out of balance",
    href: "/reports",
  });

  const blockers = items.filter((i) => !i.ok).map((i) => `${i.label}: ${i.detail}`);
  return { items, ok: blockers.length === 0, blockers, due };
}

/** One desk sentence. Skip the “cannot close yet” prefix when the blocker already names that date. */
export function deskCloseLine(through: string, blocker: string): string {
  const when = formatDate(through);
  const text = blocker.trim();
  if (!text) return `${when} cannot close yet.`;
  if (text.includes(when)) return text.endsWith(".") ? text : `${text}.`;
  const sentence = text.endsWith(".") ? text : `${text}.`;
  return `${when} cannot close yet. ${sentence}`;
}

export function closeTotals(data: FinanceData, through: string) {
  const banks = data.banks
    .map((b) => ({
      bank: b,
      balance: bookBalanceOn(data, b.id, through),
    }))
    .filter(({ bank, balance }) => !bank.archived || balance !== 0)
    .map(({ bank: b, balance }) => ({
      bankId: b.id,
      nickname: b.nickname,
      balance,
      lastStatementDate: lastReconForBank(data, b.id)?.statementDate ?? b.lastStatementDate ?? "",
    }));
  const tb = trialBalance(data, through);
  return {
    banks,
    ar: openReceivables(data, through),
    ap: openPayables(data, through),
    tbDebit: tb.reduce((s, r) => s + r.debit, 0),
    tbCredit: tb.reduce((s, r) => s + r.credit, 0),
  };
}
