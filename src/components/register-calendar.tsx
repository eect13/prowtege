import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Search,
  Trash2,
} from "lucide-react";
import {
  addDays,
  eachDayOfInterval,
  endOfWeek,
  format,
  isValid,
  parseISO,
  startOfWeek,
} from "date-fns";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { CardMoreButton } from "@/components/card-actions";
import { ConfirmDelete } from "@/components/confirm-delete";
import {
  copyMoneyEntries,
  copyText,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";
import { DateInput } from "@/components/date-input";
import { Money } from "@/components/money";
import { useReportViewCount } from "@/components/status-bar";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tip } from "@/components/ui/tooltip";
import { currentMonth, formatDate, todayIso } from "@/lib/finance/format";
import { getFinanceIndex } from "@/lib/finance/index-cache";
import {
  calendarGridRange,
  cashBook,
  cashCalendar,
  cashLineTypeLabel,
  filterCashLines,
  monthLabel,
  rescheduleKind,
  shiftMonth,
  TYPE_FILTERS,
  type CashLine,
  type CashTypeFilter,
} from "@/lib/finance/register";
import { openCashLine } from "@/lib/finance/open-record";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import { isPhoneUi, usePhoneUi } from "@/lib/phone-layout";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";
import { cn } from "@/lib/utils";

type CalendarViewMode = "month" | "week" | "agenda";

const CAL_VIEW_KEY = "prowtege-calendar-view";
const CAL_WEEKENDS_KEY = "prowtege-calendar-hide-weekends";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PILL_CAP = 3;

function readInitialView(): CalendarViewMode {
  const saved = readStoragePref(CAL_VIEW_KEY);
  if (saved === "month" || saved === "week" || saved === "agenda") return saved;
  return isPhoneUi() ? "agenda" : "month";
}

function readHideWeekends(): boolean {
  return readStoragePref(CAL_WEEKENDS_KEY) === "1";
}

function isWeekendIso(iso: string): boolean {
  const parsed = parseISO(iso);
  if (!isValid(parsed)) return false;
  const day = parsed.getDay();
  return day === 0 || day === 6;
}

export function CashCalendar() {
  const data = useFinanceData();
  const idx = getFinanceIndex(data);
  const navigate = useNavigate();
  const phone = usePhoneUi();
  const { openMenu } = useContextMenu();
  const rescheduleCashLine = useFinanceStore((s) => s.rescheduleCashLine);
  const setCashRecon = useFinanceStore((s) => s.setCashRecon);
  const removeCashLines = useFinanceStore((s) => s.removeCashLines);

  const [viewMode, setViewMode] = useState<CalendarViewMode>(readInitialView);
  const [hideWeekends, setHideWeekends] = useState<boolean>(readHideWeekends);
  const [showEmptyAgendaDays, setShowEmptyAgendaDays] = useState(false);
  const [month, setMonth] = useState(currentMonth());
  const [picked, setPicked] = useState<string>(todayIso());
  const [query, setQuery] = useState("");
  const [type, setType] = useState<CashTypeFilter>("all");
  const [bankId, setBankId] = useState("all");
  const effectiveBankId =
    bankId === "all" || data.banks.some((b) => b.id === bankId && !b.archived) ? bankId : "all";
  const [movingLine, setMovingLine] = useState<CashLine | null>(null);
  const [moveTargetDate, setMoveTargetDate] = useState(todayIso());
  const [deletingLine, setDeletingLine] = useState<CashLine | null>(null);

  useEffect(() => {
    writeStoragePref(CAL_VIEW_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    writeStoragePref(CAL_WEEKENDS_KEY, hideWeekends ? "1" : "0");
  }, [hideWeekends]);

  const gridRange = useMemo(() => {
    if (viewMode === "week") {
      const anchor = parseISO(picked);
      const validAnchor = isValid(anchor) ? anchor : parseISO(todayIso());
      const s = startOfWeek(validAnchor, { weekStartsOn: 0 });
      const e = endOfWeek(validAnchor, { weekStartsOn: 0 });
      return { from: format(s, "yyyy-MM-dd"), to: format(e, "yyyy-MM-dd") };
    }
    return calendarGridRange(month);
  }, [viewMode, month, picked]);

  const raw = useMemo(
    () =>
      cashBook(data, effectiveBankId === "all" ? undefined : effectiveBankId, {
        dateFrom: gridRange.from,
        dateTo: gridRange.to,
      }).lines,
    [data, effectiveBankId, gridRange],
  );
  const lines = useMemo(
    () => filterCashLines(raw, { type, name: query }).filter((l) => l.kind !== "opening"),
    [raw, type, query],
  );
  useReportViewCount("calendar items", lines.length);

  const days = useMemo(() => cashCalendar(lines, month), [lines, month]);
  const visibleMonthDays = useMemo(
    () => (hideWeekends ? days.filter((d) => !isWeekendIso(d.date)) : days),
    [days, hideWeekends],
  );

  const weekDays = useMemo(() => {
    const start = parseISO(gridRange.from);
    const end = parseISO(gridRange.to);
    const interval = eachDayOfInterval({ start, end });
    const byDate = new Map<string, CashLine[]>();
    for (const line of lines) {
      const arr = byDate.get(line.date) ?? [];
      arr.push(line);
      byDate.set(line.date, arr);
    }
    const today = todayIso();
    return interval
      .map((d) => {
        const iso = format(d, "yyyy-MM-dd");
        return {
          date: iso,
          label: format(d, "EEE"),
          today: iso === today,
          lines: byDate.get(iso) ?? [],
        };
      })
      .filter((d) => !hideWeekends || !isWeekendIso(d.date));
  }, [gridRange, lines, hideWeekends]);

  const agendaDays = useMemo(() => {
    const inMonth = days.filter((d) => d.inMonth);
    return showEmptyAgendaDays ? inMonth : inMonth.filter((d) => d.lines.length > 0);
  }, [days, showEmptyAgendaDays]);

  const selected = days.find((d) => d.date === picked) ?? null;

  function canReschedule(line: CashLine): boolean {
    if (
      !line.reschedulable ||
      line.kind === "opening" ||
      line.recon === "reconciled" ||
      line.status === "void" ||
      line.status === "voided" ||
      line.status === "bounced"
    ) {
      return false;
    }
    return Boolean(rescheduleKind(line.kind));
  }

  function stepPeriod(delta: -1 | 1) {
    if (viewMode === "week") {
      const anchor = parseISO(picked);
      const valid = isValid(anchor) ? anchor : parseISO(todayIso());
      const next = format(addDays(valid, delta * 7), "yyyy-MM-dd");
      setPicked(next);
      setMonth(next.slice(0, 7));
      return;
    }
    const nextMonth = shiftMonth(month, delta);
    setMonth(nextMonth);
    if (picked.slice(0, 7) !== nextMonth) setPicked(`${nextMonth}-01`);
  }

  function headingText(): string {
    if (viewMode === "week") {
      return `${formatDate(gridRange.from)} – ${formatDate(gridRange.to)}`;
    }
    return monthLabel(month);
  }

  function moveLine(line: CashLine, date: string): boolean {
    const kind = rescheduleKind(line.kind);
    if (!kind) return false;
    if (line.recon === "reconciled") {
      toast.error("Reconciled entries cannot be moved — undo that statement in Reconcile first.");
      return false;
    }
    if (!canReschedule(line)) return false;
    if (line.date === date) return true;
    try {
      rescheduleCashLine({ kind, sourceId: line.sourceId, bankId: line.bankId, date });
      setPicked(date);
      if (date.slice(0, 7) !== month) setMonth(date.slice(0, 7));
      if (line.kind === "transfer") {
        toast.success(`Transfer moved to ${formatDate(date)} — both banks.`);
      } else {
        toast.success(`${line.party} moved to ${formatDate(date)}.`);
      }
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not move.");
      return false;
    }
  }

  function lineMenu(e: MouseEvent, line: CashLine) {
    const cents = line.deposit || line.payment;
    const isVoided =
      line.status === "void" || line.status === "voided" || line.status === "bounced";
    const movable = canReschedule(line);
    const items: ContextMenuEntry[] = [
      {
        label: "Open / Edit",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => openCashLine(line, data),
      },
      ...(movable
        ? [
            {
              label: "Move to Today",
              onSelect: () => moveLine(line, todayIso()),
            },
            {
              label: "Move to date…",
              icon: <CalendarDays className="size-3.5" />,
              onSelect: () => {
                setMovingLine(line);
                setMoveTargetDate(line.date || todayIso());
              },
            },
          ]
        : []),
      ...(!isVoided && line.recon !== "reconciled"
        ? [
            {
              label: line.recon === "cleared" ? "Mark Pending" : "Mark Cleared",
              onSelect: () => {
                try {
                  const next = line.recon === "cleared" ? "pending" : "cleared";
                  setCashRecon({
                    kind: line.kind,
                    sourceId: line.sourceId,
                    bankId: line.bankId,
                    recon: next,
                  });
                  toast.success(next === "cleared" ? "Marked cleared." : "Marked pending.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not update status.");
                }
              },
            },
          ]
        : []),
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
      ...(line.reassignable
        ? [
            "separator" as const,
            {
              label: "Delete entry",
              icon: <Trash2 className="size-3.5" />,
              destructive: true,
              onSelect: () => setDeletingLine(line),
            },
          ]
        : []),
    ];
    openMenu(e, items);
  }

  const gridColsStyle =
    viewMode !== "agenda" && hideWeekends
      ? { gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }
      : undefined;
  const headerWeekdays = hideWeekends ? WEEKDAYS.slice(1, 6) : WEEKDAYS;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="cal-toolbar flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-between">
          <div className="flex min-w-0 items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const now = todayIso();
                setMonth(currentMonth());
                setPicked(now);
              }}
            >
              Today
            </Button>
            <Tip label={viewMode === "week" ? "Previous week" : "Previous month"}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={viewMode === "week" ? "Previous week" : "Previous month"}
                onClick={() => stepPeriod(-1)}
              >
                <ChevronLeft />
              </Button>
            </Tip>
            <h2 className="min-w-0 truncate text-center font-display text-lg font-medium tracking-tight sm:min-w-44 sm:text-2xl">
              {headingText()}
            </h2>
            <Tip label={viewMode === "week" ? "Next week" : "Next month"}>
              <Button
                variant="ghost"
                size="icon"
                aria-label={viewMode === "week" ? "Next week" : "Next month"}
                onClick={() => stepPeriod(1)}
              >
                <ChevronRight />
              </Button>
            </Tip>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-end">
            <div
              className="inline-flex h-11 items-center rounded-full bg-muted p-1"
              role="group"
              aria-label="Calendar view mode"
            >
              {(["month", "week", "agenda"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={viewMode === m}
                  onClick={() => setViewMode(m)}
                  className={cn(
                    "min-h-9 rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    viewMode === m
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
            {viewMode !== "agenda" ? (
              <Button
                type="button"
                variant={hideWeekends ? "secondary" : "outline"}
                aria-pressed={hideWeekends}
                onClick={() => setHideWeekends((v) => !v)}
              >
                {hideWeekends ? "5-day (Mon–Fri)" : "7-day"}
              </Button>
            ) : (
              <Button
                type="button"
                variant={showEmptyAgendaDays ? "secondary" : "outline"}
                aria-pressed={showEmptyAgendaDays}
                onClick={() => setShowEmptyAgendaDays((v) => !v)}
              >
                {showEmptyAgendaDays ? "All days" : "Active days"}
              </Button>
            )}
          </div>
        </div>

        <div className="field-grid-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter payee"
              aria-label="Filter calendar"
              className="h-11 min-h-11 pl-9 sm:h-9 sm:min-h-9"
            />
          </div>
          <Select value={type} onValueChange={(v) => setType(v as CashTypeFilter)}>
            <SelectTrigger className="h-11 min-h-11 sm:h-9 sm:min-h-9" aria-label="Filter by type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPE_FILTERS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={effectiveBankId} onValueChange={setBankId}>
            <SelectTrigger className="h-11 min-h-11 sm:h-9 sm:min-h-9" aria-label="Filter by bank">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All banks</SelectItem>
              {data.banks
                .filter((b) => !b.archived)
                .map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.nickname}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {viewMode === "agenda" ? (
        <div className="min-w-0 space-y-3" data-coach="calendar-grid">
          {agendaDays.length === 0 ? (
            <div className="rounded-2xl border border-border/70 bg-card px-4 py-10 text-center text-sm text-muted-foreground">
              No cash activity matching these filters in {monthLabel(month)}.
            </div>
          ) : (
            agendaDays.map((day) => {
              const inflow = day.lines.reduce((s, l) => s + l.deposit, 0);
              const outflow = day.lines.reduce((s, l) => s + l.payment, 0);
              return (
                <div
                  key={day.date}
                  className={cn(
                    "overflow-hidden rounded-2xl border border-border/70 bg-card",
                    day.today && "border-primary/45",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{formatDate(day.date)}</span>
                      <span className="text-xs text-muted-foreground">
                        {format(parseISO(day.date), "EEEE")}
                      </span>
                      {day.today ? (
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          Today
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-3 text-xs tabular-nums">
                      {inflow > 0 ? (
                        <Money
                          amount={inflow}
                          currency={data.settings.currency}
                          className="text-credit font-medium"
                        />
                      ) : null}
                      {outflow > 0 ? (
                        <Money
                          amount={outflow}
                          currency={data.settings.currency}
                          className="text-debit font-medium"
                        />
                      ) : null}
                      <span className="text-muted-foreground">{day.lines.length} items</span>
                    </div>
                  </div>
                  <ul className="divide-y divide-border/50">
                    {day.lines.map((line) => {
                      const bank = idx.banksById.get(line.bankId);
                      const movable = canReschedule(line);
                      return (
                        <li
                          key={line.id}
                          role="button"
                          tabIndex={0}
                          className="flex min-h-12 cursor-pointer items-center gap-2.5 px-4 py-2.5 hover:bg-accent/50"
                          onClick={() => openCashLine(line, data)}
                          onKeyDown={(e) => {
                            if (
                              (e.key === "Enter" || e.key === " ") &&
                              e.target === e.currentTarget
                            ) {
                              e.preventDefault();
                              openCashLine(line, data);
                            }
                          }}
                          onContextMenu={(e) => lineMenu(e, line)}
                        >
                          <span
                            className={cn(
                              "inline-block size-2 shrink-0 rounded-full",
                              line.deposit > 0 ? "bg-credit" : "bg-debit",
                            )}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{line.party}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {cashLineTypeLabel(line)}
                              {line.number ? ` · ${line.number}` : ""}
                              {bank ? ` · ${bank.nickname}` : ""}
                            </p>
                          </div>
                          {line.payment ? (
                            <Money
                              amount={line.payment}
                              currency={data.settings.currency}
                              className="shrink-0 font-medium text-debit tabular-nums"
                            />
                          ) : (
                            <Money
                              amount={line.deposit}
                              currency={data.settings.currency}
                              className="shrink-0 font-medium text-credit tabular-nums"
                            />
                          )}
                          {movable ? (
                            <Tip label="Move to date…">
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                data-row-action-btn
                                className="size-11 shrink-0 sm:size-8"
                                aria-label={`Move ${line.party} to date`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMovingLine(line);
                                  setMoveTargetDate(line.date || todayIso());
                                }}
                              >
                                <CalendarDays className="size-3.5" />
                              </Button>
                            </Tip>
                          ) : null}
                          <CardMoreButton
                            onMenu={(e) => lineMenu(e, line)}
                            label={`Actions for ${line.party}`}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </div>
      ) : viewMode === "week" ? (
        <div
          className={cn(
            "grid min-w-0 gap-3",
            phone ? "grid-cols-1" : hideWeekends ? "grid-cols-5" : "grid-cols-7",
          )}
          data-coach="calendar-grid"
        >
          {weekDays.map((day) => {
            const inflow = day.lines.reduce((s, l) => s + l.deposit, 0);
            const outflow = day.lines.reduce((s, l) => s + l.payment, 0);
            return (
              <div
                key={day.date}
                className={cn(
                  "flex min-h-48 min-w-0 flex-col rounded-2xl border border-border/70 bg-card",
                  day.today && "border-primary/50",
                )}
              >
                <div className="border-b border-border/60 px-3 py-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold">{day.label}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatDate(day.date)}
                    </span>
                  </div>
                  {inflow > 0 || outflow > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] tabular-nums">
                      {inflow > 0 ? (
                        <Money
                          amount={inflow}
                          currency={data.settings.currency}
                          className="text-credit"
                        />
                      ) : null}
                      {outflow > 0 ? (
                        <Money
                          amount={outflow}
                          currency={data.settings.currency}
                          className="text-debit"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-1 flex-col gap-1.5 p-2">
                  {day.lines.length === 0 ? (
                    <p className="py-4 text-center text-xs text-muted-foreground">No cash</p>
                  ) : (
                    day.lines.map((line) => (
                      <div
                        key={line.id}
                        role="button"
                        tabIndex={0}
                        className="group flex items-start justify-between gap-1 rounded-xl border border-border/50 bg-muted/35 p-2 text-xs hover:bg-accent/60"
                        onClick={() => openCashLine(line, data)}
                        onKeyDown={(e) => {
                          if (
                            (e.key === "Enter" || e.key === " ") &&
                            e.target === e.currentTarget
                          ) {
                            e.preventDefault();
                            openCashLine(line, data);
                          }
                        }}
                        onContextMenu={(e) => lineMenu(e, line)}
                      >
                        <div className="min-w-0 flex-1 cursor-pointer">
                          <p className="truncate font-medium">{line.party}</p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {cashLineTypeLabel(line)}
                          </p>
                          {line.payment ? (
                            <Money
                              amount={line.payment}
                              currency={data.settings.currency}
                              className="mt-0.5 block text-debit tabular-nums"
                            />
                          ) : (
                            <Money
                              amount={line.deposit}
                              currency={data.settings.currency}
                              className="mt-0.5 block text-credit tabular-nums"
                            />
                          )}
                        </div>
                        <CardMoreButton
                          onMenu={(e) => lineMenu(e, line)}
                          label={`Actions for ${line.party}`}
                        />
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="workspace-split-cal min-w-0 gap-4">
          <div className="notion-cal min-w-0" data-coach="calendar-grid">
            <div className="notion-cal-weekdays" style={gridColsStyle}>
              {headerWeekdays.map((day) => (
                <span key={day}>
                  <span className="sm:hidden">{day.slice(0, 1)}</span>
                  <span className="hidden sm:inline">{day}</span>
                </span>
              ))}
            </div>
            <div className="notion-cal-days" style={gridColsStyle}>
              {visibleMonthDays.map((day) => {
                const extra = Math.max(0, day.lines.length - PILL_CAP);
                const shown = day.lines.slice(0, PILL_CAP);
                return (
                  <div
                    key={day.date}
                    data-outside={day.inMonth ? undefined : "true"}
                    data-today={day.today ? "true" : undefined}
                    data-active={picked === day.date ? "true" : undefined}
                    className="notion-cal-day"
                    onClick={() => setPicked(day.date)}
                    onContextMenu={(e) => {
                      openMenu(e, [
                        {
                          label: `Select ${formatDate(day.date)}`,
                          onSelect: () => setPicked(day.date),
                        },
                        {
                          label: "Open Register",
                          icon: <ExternalLink className="size-3.5" />,
                          onSelect: () => void navigate({ to: "/register" }),
                        },
                      ]);
                    }}
                  >
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <button
                        type="button"
                        aria-label={`Select ${formatDate(day.date)} (${day.count} items)`}
                        aria-pressed={picked === day.date}
                        className="notion-cal-num rounded px-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPicked(day.date);
                        }}
                      >
                        {Number(day.date.slice(8))}
                      </button>
                      {day.count > 0 ? (
                        <span className="notion-cal-count sm:hidden">{day.count}</span>
                      ) : null}
                    </div>
                    <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden">
                      {shown.map((line) => (
                        <EventPill
                          key={line.id}
                          line={line}
                          canReschedule={canReschedule(line)}
                          currency={data.settings.currency}
                          onOpen={() => openCashLine(line, data)}
                          onContextMenu={(e) => lineMenu(e, line)}
                        />
                      ))}
                      {extra > 0 ? (
                        <span className="notion-cal-more px-1 text-left text-xs font-medium text-muted-foreground">
                          +{extra} more
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <DayPanel
            date={selected?.date ?? picked}
            lines={selected?.lines ?? []}
            currency={data.settings.currency}
            banksById={idx.banksById}
            canReschedule={canReschedule}
            onOpen={(line) => openCashLine(line, data)}
            onContextMenu={lineMenu}
            onMoveToDate={(line) => {
              setMovingLine(line);
              setMoveTargetDate(line.date || todayIso());
            }}
          />
        </div>
      )}

      <Dialog open={Boolean(movingLine)} onOpenChange={(o) => !o && setMovingLine(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Move entry to date</DialogTitle>
            <DialogDescription>
              {movingLine ? `${movingLine.party} · currently ${formatDate(movingLine.date)}` : ""}
            </DialogDescription>
          </DialogHeader>
          <DateInput value={moveTargetDate} onChange={setMoveTargetDate} aria-label="Target date" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setMovingLine(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!movingLine || moveLine(movingLine, moveTargetDate)) {
                  setMovingLine(null);
                }
              }}
            >
              Move entry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDelete
        open={Boolean(deletingLine)}
        onClose={() => setDeletingLine(null)}
        title={`Delete ${deletingLine ? cashLineTypeLabel(deletingLine).toLowerCase() : "entry"}?`}
        body={
          deletingLine
            ? `Permanently delete ${deletingLine.party || "this entry"} (${formatDate(deletingLine.date)}) from the books?`
            : ""
        }
        onConfirm={() => {
          if (!deletingLine) return;
          try {
            removeCashLines([{ kind: deletingLine.kind, sourceId: deletingLine.sourceId }]);
            toast.success("Entry deleted.");
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete.");
          } finally {
            setDeletingLine(null);
          }
        }}
      />
    </div>
  );
}

function EventPill({
  line,
  canReschedule,
  currency,
  onOpen,
  onContextMenu,
}: {
  line: CashLine;
  canReschedule: boolean;
  currency: string;
  onOpen: () => void;
  onContextMenu: (e: MouseEvent) => void;
}) {
  const typeText = cashLineTypeLabel(line);
  const tipLabel = canReschedule
    ? `${line.party} · ${typeText} · Click to edit or right-click to Move to date`
    : line.recon === "reconciled"
      ? `${line.party} · ${typeText} (reconciled — undo in Reconcile before moving)`
      : line.kind === "opening"
        ? `${line.party} · ${typeText} (opening balance cannot be moved)`
        : `${line.party} · ${typeText} (voided — restore before rescheduling)`;
  return (
    <Tip label={tipLabel}>
      <button
        type="button"
        data-dir={line.deposit > 0 ? "in" : "out"}
        className="notion-cal-pill w-full border-0 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        aria-label={`${line.party} ${typeText} ${currency}`}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
        onContextMenu={onContextMenu}
      >
        <span className="min-w-0 flex-1 truncate">{line.party}</span>
      </button>
    </Tip>
  );
}

function DayPanel({
  date,
  lines,
  currency,
  banksById,
  canReschedule,
  onOpen,
  onContextMenu,
  onMoveToDate,
}: {
  date: string | null;
  lines: CashLine[];
  currency: string;
  banksById: Map<string, { id: string; nickname: string }>;
  canReschedule: (line: CashLine) => boolean;
  onOpen: (line: CashLine) => void;
  onContextMenu: (e: MouseEvent, line: CashLine) => void;
  onMoveToDate: (line: CashLine) => void;
}) {
  if (!date) {
    return (
      <div className="rounded-2xl bg-card px-4 py-6 text-center text-sm text-muted-foreground elevation">
        Select a day to see its cash.
      </div>
    );
  }
  const inflow = lines.reduce((s, l) => s + l.deposit, 0);
  const outflow = lines.reduce((s, l) => s + l.payment, 0);
  return (
    <div className="rounded-2xl bg-card elevation lg:sticky lg:top-4">
      <div className="border-b border-border px-4 py-3">
        <p className="font-medium">{formatDate(date)}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {lines.length === 0
            ? "No cash this day"
            : `${lines.length} ${lines.length === 1 ? "entry" : "entries"}`}
          {inflow ? " · in " : ""}
          {inflow ? (
            <Money amount={inflow} currency={currency} className="inline text-credit" />
          ) : null}
          {outflow ? " · out " : ""}
          {outflow ? (
            <Money amount={outflow} currency={currency} className="inline text-debit" />
          ) : null}
        </p>
      </div>
      {lines.length === 0 ? (
        <p className="px-4 py-5 text-center text-sm text-muted-foreground">
          No cash transactions on this day.
        </p>
      ) : (
        <ul className="max-h-[calc(100dvh-8rem)] overflow-y-auto">
          {lines.map((line) => {
            const bank = banksById.get(line.bankId);
            const movable = canReschedule(line);
            return (
              <li key={line.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpen(line);
                    }
                  }}
                  className="flex w-full min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-left hover:bg-accent"
                  onClick={() => onOpen(line)}
                  onContextMenu={(e) => onContextMenu(e, line)}
                >
                  <span
                    className={cn(
                      "inline-block size-2 shrink-0 rounded-full",
                      line.deposit > 0 ? "bg-credit" : "bg-debit",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{line.party}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {cashLineTypeLabel(line)}
                      {line.number ? ` ${line.number}` : ""}
                      {bank ? ` · ${bank.nickname}` : ""}
                    </span>
                  </span>
                  {line.payment ? (
                    <Money
                      amount={line.payment}
                      currency={currency}
                      className="shrink-0 text-debit tabular-nums"
                    />
                  ) : (
                    <Money
                      amount={line.deposit}
                      currency={currency}
                      className="shrink-0 text-credit tabular-nums"
                    />
                  )}
                  {movable ? (
                    <Tip label="Move to date…">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-8 shrink-0"
                        aria-label={`Move ${line.party} to date`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveToDate(line);
                        }}
                      >
                        <CalendarDays className="size-3.5" />
                      </Button>
                    </Tip>
                  ) : null}
                  <CardMoreButton
                    onMenu={(e) => onContextMenu(e, line)}
                    label={`Actions for ${line.party}`}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
