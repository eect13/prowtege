import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Copy, ExternalLink, Search } from "lucide-react";
import { copyMoneyEntries, copyText, useContextMenu } from "@/components/context-menu-provider";
import { Money } from "@/components/money";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate } from "@/lib/finance/format";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import { nativeSearchFts } from "@/lib/finance/native-db";
import {
  cashLineTypeLabel,
  cashRegisterLines,
  filterCashLines,
  TYPE_FILTERS,
  type CashLine,
  type CashTypeFilter,
} from "@/lib/finance/register";
import { openCashLine } from "@/lib/finance/open-record";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { isTauriRuntime } from "@/lib/runtime";
import { findShortcutLabel } from "@/lib/hotkey";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function FindTransaction({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-xl p-0 gap-0 overflow-hidden">
        <DialogHeader className="sr-only">
          <DialogTitle>Find transaction</DialogTitle>
          <DialogDescription>Search checks, receipts, and payments.</DialogDescription>
        </DialogHeader>
        {open ? <FindTransactionBody onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

const RESULT_CAP = 100;

function FindTransactionBody({ onClose }: { onClose: () => void }) {
  const data = useFinanceData();
  const activeCompanyId = useFinanceStore((s) => s.activeCompanyId);
  const { openMenu } = useContextMenu();
  const idx = getFinanceIndex(data);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [type, setType] = useState<CashTypeFilter>("all");
  const [bankId, setBankId] = useState("all");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [ftsIds, setFtsIds] = useState<Set<string> | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const q = deferredQuery.trim();
    if (!q || !isTauriRuntime() || !activeCompanyId) {
      setFtsIds(null);
      return;
    }
    let alive = true;
    void nativeSearchFts(
      activeCompanyId,
      q,
      type === "all" ? "all" : type,
      bankId === "all" ? "all" : bankId,
      RESULT_CAP,
    )
      .then((hits) => {
        if (!alive || !hits) return;
        setFtsIds(new Set(hits.map((h) => `${h.kind}:${h.sourceId}`)));
      })
      .catch(() => {
        if (alive) setFtsIds(null);
      });
    return () => {
      alive = false;
    };
  }, [activeCompanyId, deferredQuery, type, bankId]);

  const raw = useMemo(() => cashRegisterLines(data).filter((l) => l.kind !== "opening"), [data]);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim();
    const byFields = filterCashLines(raw, {
      name: q,
      number: q,
      amount: q,
      type,
      bankId: bankId === "all" ? "" : bankId,
    });
    if (!q) return byFields;
    const byFieldsSet = new Set(byFields);
    const lower = q.toLowerCase().replace(/^#/, "");
    const amountNeedle = lower.replace(/,/g, "");
    return raw.filter((line) => {
      if (type !== "all" && line.kind !== type) return false;
      if (bankId !== "all" && line.bankId !== bankId) return false;
      if (ftsIds?.has(`${line.kind}:${line.sourceId}`)) return true;
      const bank = idx.banksById.get(line.bankId)?.nickname ?? "";
      const hay =
        `${line.party} ${line.memo} ${line.number} ${cashLineTypeLabel(line)} ${bank} ${line.date}`.toLowerCase();
      const cents = line.payment || line.deposit;
      return (
        hay.includes(lower) || String(cents / 100).includes(amountNeedle) || byFieldsSet.has(line)
      );
    });
  }, [raw, deferredQuery, type, bankId, idx, ftsIds]);

  const hasFilter = Boolean(deferredQuery.trim()) || type !== "all" || bankId !== "all";
  const totalMatches = hasFilter ? filtered.length : Math.min(raw.length, 12);
  const results = useMemo(
    () =>
      (hasFilter ? [...filtered] : [...raw])
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
        .slice(0, hasFilter ? RESULT_CAP : 12),
    [hasFilter, filtered, raw],
  );

  useEffect(() => {
    setSelectedIdx(0);
  }, [deferredQuery, type, bankId]);

  function openLine(line: CashLine) {
    openCashLine(line, data);
    onClose();
  }

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border py-3 pr-14 pl-4">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <Input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (results.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && results[selectedIdx]) {
              e.preventDefault();
              openLine(results[selectedIdx]);
            }
          }}
          placeholder="Find a payee, number, amount…"
          aria-label="Find transaction"
          className="h-10 min-h-10 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
        />
      </div>
      <p className="px-4 pb-1 text-xs text-muted-foreground">
        Register only — checks, receipts, transfers, and payments. Not invoices, bills, or people.
      </p>
      <div className="grid grid-cols-2 gap-2 px-4 py-3">
        <Select value={type} onValueChange={(v) => setType(v as CashTypeFilter)}>
          <SelectTrigger className="h-9 min-h-9" aria-label="Type">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            {TYPE_FILTERS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={bankId} onValueChange={setBankId}>
          <SelectTrigger className="h-9 min-h-9" aria-label="Bank">
            <SelectValue placeholder="Bank" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any bank</SelectItem>
            {data.banks.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.nickname}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="max-h-80 overflow-y-auto border-t border-border">
        {results.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            No matching transactions.
          </p>
        ) : (
          <ul>
            {results.map((line, i) => {
              const bank = idx.banksById.get(line.bankId);
              const cents = line.payment || line.deposit;
              return (
                <li key={line.id}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full min-h-11 items-center gap-3 px-4 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      i === selectedIdx && "bg-accent",
                    )}
                    onMouseEnter={() => setSelectedIdx(i)}
                    onClick={() => openLine(line)}
                    onContextMenu={(e) => {
                      openMenu(e, [
                        {
                          label: "Open transaction",
                          icon: <ExternalLink className="size-3.5" />,
                          onSelect: () => openLine(line),
                        },
                        "separator",
                        ...copyMoneyEntries(cents, data.settings.currency),
                        ...(line.party
                          ? [
                              {
                                label: "Copy payee",
                                icon: <Copy className="size-3.5" />,
                                onSelect: () => void copyText(line.party, "payee"),
                              },
                            ]
                          : []),
                        ...(line.number
                          ? [
                              {
                                label: "Copy reference",
                                icon: <Copy className="size-3.5" />,
                                onSelect: () => void copyText(line.number, "reference"),
                              },
                            ]
                          : []),
                      ]);
                    }}
                  >
                    <span className="w-24 shrink-0 text-xs text-muted-foreground">
                      {formatDate(line.date)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{line.party}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {cashLineTypeLabel(line)} {line.number} {bank ? `· ${bank.nickname}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm">
                      {line.payment ? (
                        <Money
                          amount={line.payment}
                          currency={data.settings.currency}
                          className="text-debit"
                        />
                      ) : (
                        <Money
                          amount={line.deposit}
                          currency={data.settings.currency}
                          className="text-credit"
                        />
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="px-4 py-2 text-xs text-muted-foreground">
          {hasFilter
            ? totalMatches > RESULT_CAP
              ? `Showing first ${RESULT_CAP} of ${totalMatches} matches`
              : `${totalMatches} found`
            : "Recent"}{" "}
          · Enter or click to open · right-click for actions
        </p>
      </div>
    </>
  );
}

export function FindButton({ onClick }: { onClick: () => void }) {
  const [chord, setChord] = useState("Ctrl+K");
  useEffect(() => {
    setChord(findShortcutLabel());
  }, []);
  return (
    <>
      <Tip label={`Find transaction (${chord})`}>
        <Button
          variant="outline"
          size="icon"
          className="lg:hidden"
          aria-label="Find transaction"
          data-coach="find-trigger"
          onClick={onClick}
        >
          <Search />
        </Button>
      </Tip>
      <Tip label={`Find transaction (${chord})`}>
        <button
          type="button"
          onClick={onClick}
          data-coach="find-trigger"
          className="hidden h-11 min-h-11 min-w-48 items-center gap-2 rounded-xl bg-muted px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground lg:inline-flex"
        >
          <Search className="size-4 shrink-0" />
          <span className="flex-1 text-left">Find</span>
          <kbd className="rounded-sm bg-card px-1.5 py-0.5 text-xs font-medium">{chord}</kbd>
        </button>
      </Tip>
    </>
  );
}
