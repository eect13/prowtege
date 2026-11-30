import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isValid,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ui/input";
import { applyQuickBooksDateKey, getDateFormatPref, isoToTyped, todayIso, typedToIso } from "@/lib/finance/format";
import { onViewportChange, placeFixedPopover } from "@/lib/place-fixed";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function isoDate(value: string): Date | null {
  if (!value) return null;
  const date = parseISO(value);
  return isValid(date) ? date : null;
}

export function DateInput({
  value,
  onChange,
  allowEmpty = false,
  disabled,
  className,
  id,
  name,
  tabIndex,
  inputRef,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (iso: string) => void;
  allowEmpty?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  name?: string;
  tabIndex?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  "aria-label"?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement>(null);
  const focusInput = () => {
    const node = inputRef?.current ?? localInputRef.current;
    requestAnimationFrame(() => node?.focus());
  };
  const [text, setText] = useState(() => isoToTyped(value));
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState({ top: 0, left: 0, width: 280, maxHeight: 320 });

  useEffect(() => {
    if (!focused) setText(isoToTyped(value));
  }, [value, focused]);

  function commit(raw: string) {
    const iso = typedToIso(raw);
    if (iso === "") {
      if (allowEmpty) {
        onChange("");
        setText("");
        return;
      }
      setText(isoToTyped(value));
      return;
    }
    if (!iso) {
      setText(isoToTyped(value));
      return;
    }
    onChange(iso);
    setText(isoToTyped(iso));
  }

  function pick(iso: string, returnFocus = false) {
    onChange(iso);
    setText(isoToTyped(iso));
    setOpen(false);
    if (returnFocus) focusInput();
  }

  function clearDate(returnFocus = false) {
    onChange("");
    setText("");
    setOpen(false);
    if (returnFocus) focusInput();
  }

  function layout() {
    const el = wrapRef.current;
    if (!el) return;
    setBox(placeFixedPopover(el.getBoundingClientRect(), { width: 292, height: 344 }));
  }

  useLayoutEffect(() => {
    if (!open) return;
    layout();
    return onViewportChange(layout);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function down(e: PointerEvent) {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      focusInput();
    }
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="date-input relative w-full">
      <Input
        ref={inputRef ?? localInputRef}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={getDateFormatPref() === "DMY" ? "DD/MM/YYYY" : "MM/DD/YYYY"}
        disabled={disabled}
        tabIndex={tabIndex}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        value={text}
        className={cn("tabular-nums pr-10", className)}
        onFocus={(e) => {
          setFocused(true);
          e.target.select();
        }}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
        onChange={(e) => {
          // Free-typing QuickBooks buffer: don't rewrite `/` mid-keystroke; format cleanly on Tab/Enter/Blur.
          const next = e.target.value.replace(/[^\d/.-]/g, "");
          setText(next);
        }}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && popRef.current?.contains(next)) return;
          setFocused(false);
          commit(text);
        }}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            commit(text);
            setOpen(false);
            return;
          }
          if (e.key === "Enter") {
            const iso = typedToIso(text);
            setOpen(false);
            if (iso && iso !== value) {
              e.preventDefault();
              onChange(iso);
              setText(isoToTyped(iso));
              return;
            }
            commit(text);
            return;
          }
          if (e.metaKey || e.ctrlKey || e.altKey || disabled) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            requestAnimationFrame(() => {
              popRef.current?.querySelector<HTMLButtonElement>(".date-cal-grid button[tabindex='0']")?.focus();
            });
            return;
          }
          const isDashSeparator =
            e.key === "-" &&
            text.length > 0 &&
            text !== isoToTyped(value) &&
            !(e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === text.length);
          if (isDashSeparator) return;
          const quickIso = applyQuickBooksDateKey(typedToIso(text) || value || todayIso(), e.key);
          if (quickIso) {
            e.preventDefault();
            pick(quickIso);
          }
        }}
      />
      <button
        type="button"
        className="date-input-cal absolute inset-y-0 right-0 z-10 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-60"
        tabIndex={-1}
        disabled={disabled}
        aria-label="Open calendar"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => {
            const next = !v;
            if (next) {
              requestAnimationFrame(() => {
                popRef.current?.querySelector<HTMLButtonElement>(".date-cal-grid button[tabindex='0']")?.focus();
              });
            }
            return next;
          });
        }}
      >
        <Calendar className="size-4 shrink-0" />
      </button>
      {open && !disabled
        ? createPortal(
            <div
              ref={popRef}
              className="date-cal-pop"
              data-date-cal=""
              role="dialog"
              aria-label="Choose date"
              style={{
                top: box.top,
                left: box.left,
                width: box.width,
                maxHeight: box.maxHeight,
                zIndex: 5000,
                boxSizing: "border-box",
                overflow: "auto",
                pointerEvents: "auto",
              }}
            >
              <DateCal
                value={value}
                allowEmpty={allowEmpty}
                onPick={pick}
                onClear={allowEmpty ? clearDate : undefined}
                onClose={() => setOpen(false)}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function DateCal({
  value,
  allowEmpty,
  onPick,
  onClear,
  onClose,
}: {
  value: string;
  allowEmpty?: boolean;
  onPick: (iso: string, returnFocus?: boolean) => void;
  onClear?: (returnFocus?: boolean) => void;
  onClose: () => void;
}) {
  const selected = isoDate(value);
  const today = parseISO(todayIso());
  const [month, setMonth] = useState(() => selected ?? today);
  const [activeIso, setActiveIso] = useState(() => format(selected ?? today, "yyyy-MM-dd"));
  const dayBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn: 0 });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 0 });
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd });

  const viewYear = month.getFullYear();
  const curYear = today.getFullYear();
  const minYear = Math.min(curYear - 10, viewYear - 5);
  const maxYear = Math.max(curYear + 5, viewYear + 5);
  const years = Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i);

  useEffect(() => {
    const next = isoDate(value);
    if (next) {
      setMonth(next);
      setActiveIso(format(next, "yyyy-MM-dd"));
    }
  }, [value]);

  function moveActive(nextDate: Date) {
    const iso = format(nextDate, "yyyy-MM-dd");
    setActiveIso(iso);
    if (!isSameMonth(nextDate, month)) {
      setMonth(startOfMonth(nextDate));
    } else {
      dayBtnRefs.current.get(iso)?.focus();
    }
    requestAnimationFrame(() => {
      dayBtnRefs.current.get(iso)?.focus();
    });
  }

  return (
    <div className="date-cal">
      <div className="date-cal-head">
        <button
          type="button"
          aria-label="Previous month"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMonth((m) => subMonths(m, 1))}
        >
          <ChevronLeft className="size-4" />
        </button>
        <div className="flex min-w-0 items-center gap-1">
          <select
            aria-label="Month"
            value={month.getMonth()}
            className="h-7 rounded-md border border-input bg-background px-1.5 text-xs font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            onChange={(e) => {
              const nextMonth = new Date(month.getFullYear(), Number(e.target.value), 1);
              setMonth(nextMonth);
              setActiveIso(format(nextMonth, "yyyy-MM-dd"));
            }}
          >
            {MONTH_NAMES.map((name, idx) => (
              <option key={name} value={idx}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Year"
            value={viewYear}
            className="h-7 rounded-md border border-input bg-background px-1.5 text-xs font-medium text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            onChange={(e) => {
              const nextMonth = new Date(Number(e.target.value), mGetMonth(month), 1);
              setMonth(nextMonth);
              setActiveIso(format(nextMonth, "yyyy-MM-dd"));
            }}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          aria-label="Next month"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMonth((m) => addMonths(m, 1))}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="date-cal-week">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="date-cal-grid" role="grid" aria-label="Calendar dates">
        {days.map((day, idx) => {
          const iso = format(day, "yyyy-MM-dd");
          const isFocusable = iso === activeIso || (!days.some((d) => format(d, "yyyy-MM-dd") === activeIso) && idx === 0);
          return (
            <button
              key={iso}
              ref={(el) => {
                if (el) dayBtnRefs.current.set(iso, el);
                else dayBtnRefs.current.delete(iso);
              }}
              type="button"
              tabIndex={isFocusable ? 0 : -1}
              aria-label={format(day, "MMMM d, yyyy")}
              aria-selected={Boolean(selected && isSameDay(day, selected))}
              data-outside={isSameMonth(day, month) ? undefined : "true"}
              data-today={isSameDay(day, today) ? "true" : undefined}
              data-selected={selected && isSameDay(day, selected) ? "true" : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(iso, true)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  moveActive(addDays(day, -1));
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  moveActive(addDays(day, 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  moveActive(addDays(day, -7));
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  moveActive(addDays(day, 7));
                } else if (e.key === "PageUp") {
                  e.preventDefault();
                  moveActive(subMonths(day, 1));
                } else if (e.key === "PageDown") {
                  e.preventDefault();
                  moveActive(addMonths(day, 1));
                } else if (e.key === "Home") {
                  e.preventDefault();
                  moveActive(startOfWeek(day, { weekStartsOn: 0 }));
                } else if (e.key === "End") {
                  e.preventDefault();
                  moveActive(endOfWeek(day, { weekStartsOn: 0 }));
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onClose();
                }
              }}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
      <div className="date-cal-foot mt-2 flex gap-1.5">
        <button
          type="button"
          className="date-cal-today mt-0 flex-1"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(todayIso(), true)}
        >
          Today
        </button>
        {allowEmpty && onClear ? (
          <button
            type="button"
            className="date-cal-today mt-0 flex-1"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onClear(true)}
          >
            Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}

function mGetMonth(date: Date): number {
  return date.getMonth();
}
