import { Plus, Scale, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AccountCombo } from "@/components/account-combo";
import { DateInput } from "@/components/date-input";
import { Field } from "@/components/field";
import { Money } from "@/components/money";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatMoney, parseAmountToCents, todayIso } from "@/lib/finance/format";
import { newId } from "@/lib/finance/ids";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";

interface DraftLine {
  id: string;
  accountId: string;
  debitText: string;
  creditText: string;
  memo: string;
}

function makeBlankLine(): DraftLine {
  return { id: newId(), accountId: "", debitText: "", creditText: "", memo: "" };
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function ManualJournalDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = useFinanceData();
  const addManualJournal = useFinanceStore((s) => s.addManualJournal);
  const currency = data.settings.currency;

  const [date, setDate] = useState(() => todayIso());
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() => [makeBlankLine(), makeBlankLine()]);
  const [error, setError] = useState("");

  function resetForm() {
    setDate(todayIso());
    setDescription("");
    setLines([makeBlankLine(), makeBlankLine()]);
    setError("");
  }

  useEffect(() => {
    if (open) {
      setDate(todayIso());
      setDescription("");
      setLines([makeBlankLine(), makeBlankLine()]);
      setError("");
    }
  }, [open]);

  function handleClose() {
    onClose();
  }

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const line of lines) {
      const d = Math.max(0, parseAmountToCents(line.debitText));
      const c = Math.max(0, parseAmountToCents(line.creditText));
      debit += d;
      credit += c;
    }
    return { debit, credit, diff: debit - credit };
  }, [lines]);

  const balanced = totals.debit > 0 && totals.debit === totals.credit;

  function updateLine(id: string, patch: Partial<DraftLine>) {
    setError("");
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function removeLine(id: string) {
    setError("");
    setLines((prev) => (prev.length <= 2 ? prev : prev.filter((l) => l.id !== id)));
  }

  function fillBalanceDifference() {
    if (totals.diff === 0) return;
    const needed = Math.abs(totals.diff);
    const needCredit = totals.diff > 0;
    const target = [...lines]
      .reverse()
      .find((l) => parseAmountToCents(l.debitText) === 0 && parseAmountToCents(l.creditText) === 0);
    if (target) {
      updateLine(target.id, {
        debitText: needCredit ? "" : centsToInput(needed),
        creditText: needCredit ? centsToInput(needed) : "",
      });
    } else {
      const next = makeBlankLine();
      if (needCredit) next.creditText = centsToInput(needed);
      else next.debitText = centsToInput(needed);
      setLines((prev) => [...prev, next]);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    const activeLines = lines
      .map((l) => ({
        accountId: l.accountId,
        debit: Math.max(0, parseAmountToCents(l.debitText)),
        credit: Math.max(0, parseAmountToCents(l.creditText)),
        memo: l.memo.trim(),
      }))
      .filter((l) => l.accountId || l.debit > 0 || l.credit > 0 || l.memo);

    if (!description.trim()) {
      setError("Enter a description for the journal entry.");
      return;
    }
    if (activeLines.length < 2) {
      setError("Add at least two balanced lines.");
      return;
    }
    if (activeLines.some((l) => !l.accountId)) {
      setError("Pick an account on every filled line.");
      return;
    }
    if (activeLines.some((l) => l.debit === 0 && l.credit === 0)) {
      setError("Enter a debit or credit amount on every line.");
      return;
    }
    if (!balanced) {
      setError(
        `Entry is out of balance by ${formatMoney(Math.abs(totals.diff), currency)}. Debits must equal credits.`,
      );
      return;
    }

    try {
      addManualJournal({
        date: date || todayIso(),
        description: description.trim(),
        lines: activeLines,
      });
      toast.success(`Posted manual journal (${formatMoney(totals.debit, currency)}).`);
      resetForm();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not post journal entry.";
      setError(msg);
      toast.error(msg);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
        else resetForm();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New manual journal entry</DialogTitle>
          <DialogDescription>
            Post balanced multi-line entries for depreciation, owner equity, loan splits, accruals,
            or tax remittances. Direct posting to AR (1200) and AP (2000) is disabled to keep
            subledgers in sync.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-[170px_1fr]">
            <Field label="Date">
              <DateInput value={date} onChange={setDate} />
            </Field>
            <Field label="Description">
              <Input
                value={description}
                onChange={(e) => {
                  setError("");
                  setDescription(e.target.value);
                }}
                placeholder="e.g. Monthly depreciation, BIR 2550Q VAT remittance, owner draw"
              />
            </Field>
          </div>

          <div className="grid gap-2.5">
            <div className="hidden sm:grid sm:grid-cols-[1fr_112px_112px_32px] gap-2 px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <span>Account &amp; line memo</span>
              <span className="text-right">Debit</span>
              <span className="text-right">Credit</span>
              <span />
            </div>

            {lines.map((line, idx) => (
              <div
                key={line.id}
                className="rounded-xl border border-border/80 bg-card/40 p-2.5 sm:border-0 sm:bg-transparent sm:p-0 grid gap-2 sm:grid-cols-[1fr_112px_112px_32px] sm:items-start"
              >
                <div className="grid gap-1.5">
                  <AccountCombo
                    valueId={line.accountId}
                    onChoose={(id) => updateLine(line.id, { accountId: id })}
                    type="all"
                    includeBanks
                    label={`Line ${idx + 1} account`}
                    placeholder="Pick account (code or name)"
                  />
                  <Input
                    value={line.memo}
                    onChange={(e) => updateLine(line.id, { memo: e.target.value })}
                    placeholder="Line memo (optional)"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <div>
                    <span className="mb-1 block text-[11px] text-muted-foreground sm:hidden">
                      Debit
                    </span>
                    <Input
                      inputMode="decimal"
                      className="text-right tabular-nums"
                      placeholder="0.00"
                      aria-label={`Line ${idx + 1} debit`}
                      value={line.debitText}
                      onChange={(e) =>
                        updateLine(line.id, {
                          debitText: e.target.value,
                          ...(e.target.value.trim() ? { creditText: "" } : {}),
                        })
                      }
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-[11px] text-muted-foreground sm:hidden">
                      Credit
                    </span>
                    <Input
                      inputMode="decimal"
                      className="text-right tabular-nums"
                      placeholder="0.00"
                      aria-label={`Line ${idx + 1} credit`}
                      value={line.creditText}
                      onChange={(e) =>
                        updateLine(line.id, {
                          creditText: e.target.value,
                          ...(e.target.value.trim() ? { debitText: "" } : {}),
                        })
                      }
                    />
                  </div>
                </div>
                <div className="flex justify-end sm:pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 sm:h-8 sm:w-8 text-muted-foreground hover:text-destructive"
                    disabled={lines.length <= 2}
                    aria-label={`Remove line ${idx + 1}`}
                    onClick={() => removeLine(line.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((prev) => [...prev, makeBlankLine()])}
              >
                <Plus className="size-3.5" />
                Add line
              </Button>

              {totals.diff !== 0 ? (
                <Button type="button" variant="ghost" size="sm" onClick={fillBalanceDifference}>
                  <Scale className="size-3.5" />
                  Fill {totals.diff > 0 ? "credit" : "debit"} difference (
                  <Money amount={Math.abs(totals.diff)} currency={currency} />)
                </Button>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="flex flex-wrap items-center gap-4 tabular-nums">
              <div>
                <span className="text-xs text-muted-foreground mr-1.5">Debits</span>
                <span className="font-medium">
                  <Money amount={totals.debit} currency={currency} />
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground mr-1.5">Credits</span>
                <span className="font-medium">
                  <Money amount={totals.credit} currency={currency} />
                </span>
              </div>
            </div>
            {balanced ? (
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Balanced
              </span>
            ) : totals.debit === 0 && totals.credit === 0 ? (
              <span className="text-xs text-muted-foreground">Enter debit and credit amounts</span>
            ) : (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                Off by <Money amount={Math.abs(totals.diff)} currency={currency} />
              </span>
            )}
          </div>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!balanced || !description.trim()}>
              Post journal entry
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
