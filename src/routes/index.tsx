import type { ReactNode } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { useReportViewCount } from "@/components/status-bar";
import { hasSeenTutorial, markTutorialSeen, openTutorial } from "@/components/app-tutorial";
import { hasCompletedWelcome, WelcomeModal } from "@/components/welcome-modal";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { Money } from "@/components/money";
import { Sparkline } from "@/components/sparkline";
import { BillBadge, CheckBadge, InvoiceBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { projectedCash, cashForecast, forecastAsOf } from "@/lib/finance/forecast";
import { formatDate, todayIso } from "@/lib/finance/format";
import {
  billBalance,
  cashByBankId,
  invoiceBalance,
  openPayables,
  openReceivables,
  pendingChecksTotal,
} from "@/lib/finance/ledger";
import { openProps, openTxn } from "@/lib/finance/open-record";
import { closeChecklist, deskCloseLine, monthEndIso } from "@/lib/finance/close";
import { cpaHealthCheck } from "@/lib/finance/cpa-check";
import { FORECAST_DAY_OPTIONS, parseForecastDays } from "@/lib/finance/types";
import { FilterPills } from "@/components/filter-pills";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";

export const Route = createFileRoute("/")({
  component: Desk,
});

function Desk() {
  const data = useFinanceData();
  const navigate = useNavigate();
  const { openMenu } = useContextMenu();
  const postDueRecurring = useFinanceStore((s) => s.postDueRecurring);
  const setCheckStatus = useFinanceStore((s) => s.setCheckStatus);
  const voidInvoice = useFinanceStore((s) => s.voidInvoice);
  const voidBill = useFinanceStore((s) => s.voidBill);
  const { settings, banks, customers, vendors, invoices, bills, checks } = data;

  const today = todayIso();
  const byBank = useMemo(() => cashByBankId(data, today), [data, today]);
  const { book, spendable, safekeeping } = useMemo(() => {
    let total = 0;
    let spend = 0;
    let sk = 0;
    for (const amount of Object.values(byBank)) total += amount;
    for (const bank of banks) {
      if (bank.archived) continue;
      const bal = byBank[bank.id] ?? 0;
      if (bank.isSafekeeping) sk += bal;
      else spend += bal;
    }
    return { book: total, spendable: spend, safekeeping: sk };
  }, [byBank, banks]);
  const pending = useMemo(
    () =>
      pendingChecksTotal(data, undefined, {
        activeOnly: true,
        excludeSafekeeping: true,
        asOf: today,
      }),
    [data, today],
  );
  const inBank = spendable + pending;
  const receivables = useMemo(() => openReceivables(data), [data]);
  const payables = useMemo(() => openPayables(data), [data]);
  const projected = useMemo(() => projectedCash(data), [data]);
  const days = parseForecastDays(settings.forecastDays);
  const updateSettings = useFinanceStore((s) => s.updateSettings);
  const points = useMemo(() => cashForecast(data, days, forecastAsOf(data)), [days, data]);
  const spark = useMemo(() => points.map((p) => p.cash), [points]);
  const sparkDates = useMemo(() => points.map((p) => p.date), [points]);
  const in90 = points[points.length - 1]?.cash ?? projected;

  const openInvoiceCount = useMemo(
    () =>
      invoices.filter(
        (i) =>
          i.status !== "paid" &&
          i.status !== "void" &&
          i.status !== "draft" &&
          invoiceBalance(data, i.id) > 0,
      ).length,
    [data, invoices],
  );

  const overdue = useMemo(() => {
    return invoices
      .filter((i) => {
        if (i.status === "paid" || i.status === "void" || i.status === "draft") return false;
        return i.dueDate < today && invoiceBalance(data, i.id) > 0;
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [data, invoices, today]);
  const pendingList = useMemo(() => {
    const excludedBankIds = new Set(
      banks.filter((b) => b.archived || b.isSafekeeping).map((b) => b.id),
    );
    return [...checks]
      .filter((c) => c.status === "pending" && !excludedBankIds.has(c.bankId))
      .sort((a, b) => a.issueDate.localeCompare(b.issueDate));
  }, [banks, checks]);
  const openBills = useMemo(
    () =>
      [...bills]
        .filter((b) => b.status === "open" || b.status === "partial")
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [bills],
  );

  const through = monthEndIso();
  const deferredData = useDeferredValue(data);
  const close = useMemo(() => closeChecklist(deferredData, through), [deferredData, through]);
  const [cpaErrorCount, setCpaErrorCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      setCpaErrorCount(cpaHealthCheck(data, today).errorCount);
    };
    const ric = typeof window !== "undefined" ? window.requestIdleCallback : undefined;
    if (ric) {
      const id = ric(run, { timeout: 600 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback?.(id);
      };
    }
    const timer = setTimeout(run, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [data, today]);
  const liveBanks = useMemo(() => banks.filter((b) => !b.archived), [banks]);
  useReportViewCount("active banks", liveBanks.length);
  const [welcomeDone, setWelcomeDone] = useState(
    () =>
      (typeof navigator !== "undefined" && Boolean(navigator.webdriver)) ||
      hasCompletedWelcome() ||
      hasSeenTutorial(),
  );
  const [showTourBanner, setShowTourBanner] = useState(
    () => typeof navigator !== "undefined" && !navigator.webdriver && !hasSeenTutorial(),
  );
  const dueLabel =
    close.due.length === 0
      ? ""
      : close.due.length === 1
        ? `Post ${close.due[0].name}`
        : `Post ${close.due.length} due`;

  return (
    <AppShell
      title="Treasury desk"
      description="Cash across banks, money still to collect, and bills still to pay. Tap a bank or line to open it."
    >
      <WelcomeModal onDismiss={() => setWelcomeDone(true)} />
      {welcomeDone && showTourBanner ? (
        <div className="no-print mb-4 flex flex-col gap-3 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-medium text-foreground">New to Prowtege?</p>
            <p className="text-xs text-muted-foreground">
              Take a 60-second 5-step tour (or continue to learn more). Replay anytime from Options
              → Tutorial.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setShowTourBanner(false);
                openTutorial("quick");
              }}
            >
              Start Tour
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                markTutorialSeen();
                setShowTourBanner(false);
              }}
            >
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}
      {cpaErrorCount > 0 ? (
        <div className="no-print mb-4 flex flex-col gap-2 rounded-2xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 font-medium text-destructive">
            CPA check flagged {cpaErrorCount}{" "}
            {cpaErrorCount === 1 ? "accounting issue" : "accounting issues"} needing review.
          </p>
          <Button asChild size="sm" variant="outline" className="shrink-0">
            <Link to="/reports">Review CPA check</Link>
          </Button>
        </div>
      ) : null}
      {!close.ok ? (
        <div className="close-banner mb-4 flex flex-col gap-3 rounded-2xl bg-card px-4 py-3 text-sm elevation sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 leading-snug">
            {deskCloseLine(through, close.blockers[0] ?? "")}{" "}
            <Link to="/close" className="font-medium underline underline-offset-2">
              Open the checklist
            </Link>
            .
          </p>
          {close.due.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              onClick={() => {
                try {
                  const posted = postDueRecurring(through);
                  if (posted.length === 0) {
                    toast.message("Nothing due.");
                    return;
                  }
                  const unique = [...new Set(posted.map((p) => p.name))];
                  toast.success(
                    unique.length === 1 && posted.length === 1
                      ? `Posted ${unique[0]}.`
                      : `Posted ${posted.length} (${unique.join(", ")}).`,
                  );
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not post.");
                }
              }}
            >
              {dueLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
      <section className="desk-stats">
        <Stat
          label="Spendable cash"
          hint={
            spendable < 0
              ? "Overdrawn across liquid accounts"
              : safekeeping !== 0
                ? "Liquid book cash (excl. safekeeping)"
                : "Available to spend today"
          }
        >
          <Money
            amount={spendable}
            currency={settings.currency}
            signed
            className="stat-value"
            copyable
            copyLabel="spendable cash"
            extraMenuItems={[
              {
                label: "Open Register",
                icon: <ExternalLink className="size-3.5" />,
                onSelect: () => void navigate({ to: "/register" }),
              },
            ]}
          />
          {pendingList.length > 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Est. bank (incl. {pendingList.length} pending{" "}
              {pendingList.length === 1 ? "check" : "checks"}):{" "}
              <Money
                amount={inBank}
                currency={settings.currency}
                signed
                className="inline font-medium text-foreground"
              />
            </p>
          ) : null}
        </Stat>
        <Stat
          label="Total book cash"
          hint={
            safekeeping !== 0
              ? `Includes ${liveBanks.filter((b) => b.isSafekeeping).length} SK safekeeping`
              : `Across ${liveBanks.length} active ${liveBanks.length === 1 ? "bank" : "banks"}`
          }
        >
          <Money
            amount={book}
            currency={settings.currency}
            className="stat-value"
            copyable
            copyLabel="book cash"
            extraMenuItems={[
              {
                label: "Open Banks",
                icon: <ExternalLink className="size-3.5" />,
                onSelect: () => void navigate({ to: "/banks" }),
              },
            ]}
          />
          {safekeeping !== 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              In safekeeping:{" "}
              <Money
                amount={safekeeping}
                currency={settings.currency}
                className="inline font-medium text-foreground"
              />
            </p>
          ) : null}
        </Stat>
        <Stat
          label="To collect"
          hint={
            overdue.length > 0
              ? `${openInvoiceCount} open · ${overdue.length} overdue`
              : `${openInvoiceCount} open ${openInvoiceCount === 1 ? "invoice" : "invoices"}`
          }
        >
          <Money
            amount={receivables}
            currency={settings.currency}
            className="stat-value"
            copyable
            copyLabel="receivables"
            extraMenuItems={[
              {
                label: "Open Invoices",
                icon: <ExternalLink className="size-3.5" />,
                onSelect: () => void navigate({ to: "/invoices" }),
              },
            ]}
          />
        </Stat>
        <Stat
          label="To pay"
          hint={`${openBills.length} open ${openBills.length === 1 ? "bill" : "bills"}`}
        >
          <Money
            amount={payables}
            currency={settings.currency}
            className="stat-value"
            copyable
            copyLabel="payables"
            extraMenuItems={[
              {
                label: "Open Bills",
                icon: <ExternalLink className="size-3.5" />,
                onSelect: () => void navigate({ to: "/bills" }),
              },
            ]}
          />
        </Stat>
      </section>

      <Card className="mt-3">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:gap-6 sm:p-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="eyebrow">{days}-day cash</p>
              <FilterPills
                label="Forecast days"
                value={String(days)}
                onChange={(v) => updateSettings({ forecastDays: parseForecastDays(v) })}
                options={FORECAST_DAY_OPTIONS.map((n) => ({ id: String(n), label: `${n}d` }))}
              />
            </div>
            <Sparkline
              values={spark}
              dates={sparkDates}
              currency={settings.currency}
              className="mt-2 h-12 w-full"
              label={`${days}-day cash path`}
            />
          </div>
          <div className="shrink-0 sm:text-right">
            <p className="text-xs text-muted-foreground">In {days} days</p>
            <Money amount={in90} currency={settings.currency} className="text-lg font-medium" />
            <p className="mt-1 text-xs text-muted-foreground">
              If all open AR/AP settle:{" "}
              <Money
                amount={projected}
                currency={settings.currency}
                className="inline font-medium text-foreground"
              />
            </p>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Banks</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border/60">
          {liveBanks.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-2 py-2 sm:flex-row sm:items-center">
              <p className="text-sm text-muted-foreground">
                No banks yet. Add your first operating bank account to start recording cash flow.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void navigate({ to: "/banks" })}
              >
                Add bank
              </Button>
            </div>
          ) : null}
          {liveBanks.map((bank) => (
            <div
              key={bank.id}
              {...openProps("bank", bank.id, { click: true })}
              onContextMenu={(e) => {
                openMenu(e, [
                  {
                    label: "Open bank details",
                    icon: <ExternalLink className="size-3.5" />,
                    onSelect: () => openTxn("bank", bank.id),
                  },
                  { label: "Open Banks page", onSelect: () => void navigate({ to: "/banks" }) },
                  {
                    label: "Reconcile",
                    onSelect: () => void navigate({ to: "/reconcile", search: { bank: bank.id } }),
                  },
                  "separator",
                  ...copyMoneyEntries(
                    byBank[bank.id] ?? 0,
                    settings.currency,
                    `${bank.nickname} balance`,
                  ),
                  {
                    label: "Copy account #",
                    icon: <Copy className="size-3.5" />,
                    onSelect: () => void copyText(bank.accountNumber, "account number"),
                  },
                ]);
              }}
              className="desk-row desk-bank-row rounded-lg px-2 py-2.5 touch-manipulation hover:bg-muted/50"
            >
              <div className="desk-row-copy">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <span>{bank.nickname}</span>
                  {bank.isSafekeeping ? (
                    <span
                      title="Safekeeping vault (held or undeposited funds)"
                      className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold text-primary"
                    >
                      SK
                    </span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {bank.name} · {bank.accountNumber}
                </p>
              </div>
              <Money
                amount={byBank[bank.id] ?? 0}
                currency={settings.currency}
                className="shrink-0 text-sm font-medium"
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <section className="desk-trio mt-4">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 min-w-0">
            <CardTitle className="min-w-0 truncate">Pending checks</CardTitle>
            <Link
              to="/checks"
              className="shrink-0 text-sm text-muted-foreground hover:text-foreground"
            >
              Checks
            </Link>
          </CardHeader>
          <CardContent className="flex flex-col gap-1">
            {pendingList.length === 0 ? (
              <p className="text-sm text-muted-foreground">No outstanding checks.</p>
            ) : (
              pendingList.slice(0, 5).map((check) => (
                <div
                  key={check.id}
                  className="desk-row touch-manipulation"
                  {...openProps("check", check.id, { click: true })}
                  onContextMenu={(e) => {
                    const items: ContextMenuEntry[] = [
                      {
                        label: "Open check",
                        icon: <ExternalLink className="size-3.5" />,
                        onSelect: () => openTxn("check", check.id),
                      },
                      {
                        label: "Mark Cleared",
                        onSelect: () => {
                          try {
                            setCheckStatus(check.id, "cleared");
                            toast.success(`Check #${check.checkNumber} cleared.`);
                          } catch (err) {
                            toast.error(
                              err instanceof Error ? err.message : "Could not update check.",
                            );
                          }
                        },
                      },
                      {
                        label: "Mark Voided",
                        destructive: true,
                        onSelect: () => {
                          try {
                            setCheckStatus(check.id, "voided");
                            toast.success(`Check #${check.checkNumber} voided.`);
                          } catch (err) {
                            toast.error(
                              err instanceof Error ? err.message : "Could not void check.",
                            );
                          }
                        },
                      },
                      "separator",
                      ...copyMoneyEntries(check.amount, settings.currency, "check amount"),
                      {
                        label: "Copy check #",
                        icon: <Copy className="size-3.5" />,
                        onSelect: () => void copyText(check.checkNumber, "check number"),
                      },
                    ];
                    openMenu(e, items);
                  }}
                >
                  <div className="desk-row-copy">
                    <p className="text-sm font-medium">{check.payee}</p>
                    <p className="text-xs text-muted-foreground">
                      #{check.checkNumber} · {formatDate(check.issueDate)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Money amount={check.amount} currency={settings.currency} className="text-sm" />
                    <CheckBadge status={check.status} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 min-w-0">
            <CardTitle className="min-w-0 truncate">Overdue invoices</CardTitle>
            <Link
              to="/invoices"
              className="shrink-0 text-sm text-muted-foreground hover:text-foreground"
            >
              All invoices
            </Link>
          </CardHeader>
          <CardContent className="flex flex-col gap-1">
            {overdue.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing overdue. Good books.</p>
            ) : (
              overdue.slice(0, 5).map((inv) => {
                const customer = customers.find((c) => c.id === inv.customerId);
                return (
                  <div
                    key={inv.id}
                    className="desk-row touch-manipulation"
                    {...openProps("invoice", inv.id, { click: true })}
                    onContextMenu={(e) => {
                      openMenu(e, [
                        {
                          label: "Open / Collect",
                          icon: <ExternalLink className="size-3.5" />,
                          onSelect: () => openTxn("invoice", inv.id),
                        },
                        {
                          label: "Print",
                          onSelect: () =>
                            void navigate({
                              to: "/print/$invoiceId",
                              params: { invoiceId: inv.id },
                            }),
                        },
                        {
                          label: "Void invoice",
                          destructive: true,
                          onSelect: () => {
                            try {
                              voidInvoice(inv.id);
                              toast.success("Invoice voided.");
                            } catch (err) {
                              toast.error(
                                err instanceof Error ? err.message : "Could not void invoice.",
                              );
                            }
                          },
                        },
                        "separator",
                        ...copyMoneyEntries(
                          invoiceBalance(data, inv.id),
                          settings.currency,
                          "balance due",
                        ),
                        {
                          label: "Copy invoice #",
                          icon: <Copy className="size-3.5" />,
                          onSelect: () => void copyText(inv.number, "invoice number"),
                        },
                      ]);
                    }}
                  >
                    <div className="desk-row-copy">
                      <p className="text-sm font-medium">{customer?.name ?? inv.number}</p>
                      <p className="text-xs text-muted-foreground">
                        {inv.number} · due {formatDate(inv.dueDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Money
                        amount={invoiceBalance(data, inv.id)}
                        currency={settings.currency}
                        className="text-sm"
                      />
                      <InvoiceBadge status={inv.status} overdue />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 min-w-0">
            <CardTitle className="min-w-0 truncate">Open bills</CardTitle>
            <Link
              to="/bills"
              className="shrink-0 text-sm text-muted-foreground hover:text-foreground"
            >
              All bills
            </Link>
          </CardHeader>
          <CardContent className="flex flex-col gap-1">
            {openBills.length === 0 ? (
              <p className="text-sm text-muted-foreground">No vendor bills waiting.</p>
            ) : (
              openBills.slice(0, 5).map((bill) => {
                const vendor = vendors.find((v) => v.id === bill.vendorId);
                const overdueBill = bill.dueDate < todayIso();
                return (
                  <div
                    key={bill.id}
                    className="desk-row touch-manipulation"
                    {...openProps("bill", bill.id, { click: true })}
                    onContextMenu={(e) => {
                      openMenu(e, [
                        {
                          label: "Open / Pay",
                          icon: <ExternalLink className="size-3.5" />,
                          onSelect: () => openTxn("bill", bill.id),
                        },
                        {
                          label: "Void bill",
                          destructive: true,
                          onSelect: () => {
                            try {
                              voidBill(bill.id);
                              toast.success("Bill voided.");
                            } catch (err) {
                              toast.error(
                                err instanceof Error ? err.message : "Could not void bill.",
                              );
                            }
                          },
                        },
                        "separator",
                        ...copyMoneyEntries(billBalance(bill), settings.currency, "bill balance"),
                        {
                          label: "Copy bill #",
                          icon: <Copy className="size-3.5" />,
                          onSelect: () => void copyText(bill.number, "bill number"),
                        },
                      ]);
                    }}
                  >
                    <div className="desk-row-copy">
                      <p className="text-sm font-medium">{vendor?.name ?? bill.number}</p>
                      <p className="text-xs text-muted-foreground">
                        {bill.number} · due {formatDate(bill.dueDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Money
                        amount={billBalance(bill)}
                        currency={settings.currency}
                        className="text-sm"
                      />
                      <BillBadge status={bill.status} overdue={overdueBill} />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </section>
    </AppShell>
  );
}

function Stat({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <p className="eyebrow">{label}</p>
        <div>{children}</div>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}
