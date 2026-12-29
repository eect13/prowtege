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
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ui/input";
import {
  applyQuickBooksDateKey,
  currentMonth,
  getDateFormatPref,
  isoToTyped,
  todayIso,
  typedToIso,
} from "@/lib/finance/format";
import {
  allowPortaledScroll,
  onViewportChange,
  placeFixedPopover,
  syncVisualViewportCss,
} from "@/lib/place-fixed";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const PICKER_MODAL_MQ =
  "(max-width: 767px), (pointer: coarse), ((orientation: landscape) and (max-height: 540px))";

function usePickerModalMode(): boolean {
  const [modalMode, setModalMode] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(PICKER_MODAL_MQ).matches : false,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(PICKER_MODAL_MQ);
    const sync = () => setModalMode(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return modalMode;
}

function PickerPortal({
  modalMode,
  title,
  anchorEl,
  popRef,
  box,
  allowScrollRef,
  onClose,
  children,
}: {
  modalMode: boolean;
  title: string;
  anchorEl?: HTMLElement | null;
  popRef: RefObject<HTMLDivElement | null>;
  box: { top: number; left: number; width: number; maxHeight: number };
  allowScrollRef?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  void anchorEl;
  void allowScrollRef;
  useEffect(() => syncVisualViewportCss(), []);
  if (modalMode) {
    return createPortal(
      <div
        data-date-cal=""
        className="fixed inset-0 z-[5000] flex items-center justify-center bg-[var(--color-scrim)] p-3 backdrop-blur-[2px]"
        style={{ pointerEvents: "auto" }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={(el) => {
            (popRef as React.RefObject<HTMLDivElement | null>).current = el;
            allowPortaledScroll(el);
          }}
          data-date-cal=""
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="date-cal-modal w-full max-w-[21rem] max-h-[calc(var(--vvh,100dvh)-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover p-4 text-popover-foreground elevation"
          style={{ pointerEvents: "auto" }}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{title}</span>
            <button
              type="button"
              aria-label={`Close ${title}`}
              className="date-cal-close inline-flex size-11 sm:size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={onClose}
            >
              <X className="size-4" />
            </button>
          </div>
          {children}
        </div>
      </div>,
      document.body,
    );
  }
  return createPortal(
    <div
      ref={(el) => {
        (popRef as React.RefObject<HTMLDivElement | null>).current = el;
        allowPortaledScroll(el);
      }}
      className="date-cal-pop"
      data-date-cal=""
      role="dialog"
      aria-label={title}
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
      {children}
    </div>,
    document.body,
  );
}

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
  const focusInput = useCallback(() => {
    const node = inputRef?.current ?? localInputRef.current;
    requestAnimationFrame(() => node?.focus());
  }, [inputRef]);
  const modalMode = usePickerModalMode();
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
  }, [open, focusInput]);

  function openCalendarFromButton() {
    if (disabled) return;
    const node = inputRef?.current ?? localInputRef.current;
    if (modalMode) {
      node?.blur();
      setFocused(false);
    }
    setOpen((v) => {
      const next = !v;
      if (next && !modalMode) {
        requestAnimationFrame(() => {
          popRef.current
            ?.querySelector<HTMLButtonElement>(".date-cal-grid button[tabindex='0']")
            ?.focus();
        });
      }
      return next;
    });
  }

  return (
    <div ref={wrapRef} className="date-input relative isolate w-full">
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
        className={cn("tabular-nums pr-11", className)}
        onFocus={(e) => {
          setFocused(true);
          e.target.select();
        }}
        onClick={() => {
          // On touch / narrow / landscape viewports keep typing & calendar strictly separated so keyboard never collides with calendar.
          if (!disabled && !modalMode) setOpen(true);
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
              popRef.current
                ?.querySelector<HTMLButtonElement>(".date-cal-grid button[tabindex='0']")
                ?.focus();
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
        className="date-input-cal absolute inset-y-0 right-0 z-10 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-60"
        tabIndex={-1}
        disabled={disabled}
        aria-label="Open calendar"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={openCalendarFromButton}
      >
        <Calendar className="size-4 shrink-0" />
      </button>
      {open && !disabled ? (
        <PickerPortal
          modalMode={modalMode}
          title="Choose date"
          anchorEl={wrapRef.current}
          popRef={popRef}
          box={box}
          onClose={() => setOpen(false)}
        >
          <DateCal
            value={value}
            allowEmpty={allowEmpty}
            onPick={(iso, ret) => pick(iso, ret && !modalMode)}
            onClear={allowEmpty ? (ret) => clearDate(ret && !modalMode) : undefined}
            onClose={() => setOpen(false)}
          />
        </PickerPortal>
      ) : null}
    </div>
  );
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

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
          const isFocusable =
            iso === activeIso ||
            (!days.some((d) => format(d, "yyyy-MM-dd") === activeIso) && idx === 0);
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

function formatMonthDisplay(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return idx >= 0 && idx < 12 ? `${MONTH_NAMES[idx]} ${m[1]}` : ym;
}

function parseMonthTyped(raw: string): string | null {
  const t = raw.trim();
  if (!t) return "";
  const isoMatch = /^(\d{4})[-/](\d{1,2})$/.exec(t);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const mo = Number(isoMatch[2]);
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12) return `${y}-${String(mo).padStart(2, "0")}`;
  }
  const mmyyyy = /^(\d{1,2})[-/](\d{4})$/.exec(t);
  if (mmyyyy) {
    const mo = Number(mmyyyy[1]);
    const y = Number(mmyyyy[2]);
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12) return `${y}-${String(mo).padStart(2, "0")}`;
  }
  const digits = t.replace(/\D/g, "");
  if (digits.length === 6) {
    const y = Number(digits.slice(0, 4));
    const mo = Number(digits.slice(4, 6));
    if (y >= 1900 && y <= 2199 && mo >= 1 && mo <= 12) return `${y}-${String(mo).padStart(2, "0")}`;
  }
  const nameMatch = /^([a-zA-Z]+)\s+(\d{4})$/.exec(t);
  if (nameMatch) {
    const short = nameMatch[1].slice(0, 3).toLowerCase();
    const idx = MONTH_NAMES.findIndex((n) => n.toLowerCase() === short);
    const y = Number(nameMatch[2]);
    if (idx >= 0 && y >= 1900 && y <= 2199) return `${y}-${String(idx + 1).padStart(2, "0")}`;
  }
  return null;
}

export function MonthInput({
  value,
  onChange,
  allowEmpty = false,
  disabled,
  className,
  id,
  name,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (ym: string) => void;
  allowEmpty?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  name?: string;
  "aria-label"?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const modalMode = usePickerModalMode();
  const [text, setText] = useState(() => (value ? formatMonthDisplay(value) : ""));
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState({ top: 0, left: 0, width: 280, maxHeight: 280 });

  const curYm = currentMonth();
  const initialYear = Number((value || curYm).slice(0, 4)) || new Date().getFullYear();
  const [viewYear, setViewYear] = useState(initialYear);

  useEffect(() => {
    if (!focused) setText(value ? formatMonthDisplay(value) : "");
    const y = Number((value || curYm).slice(0, 4));
    if (Number.isFinite(y) && y >= 1900) setViewYear(y);
  }, [value, focused, curYm]);

  function commit(raw: string) {
    const ym = parseMonthTyped(raw);
    if (ym === "") {
      if (allowEmpty) {
        onChange("");
        setText("");
        return;
      }
      setText(value ? formatMonthDisplay(value) : "");
      return;
    }
    if (!ym) {
      setText(value ? formatMonthDisplay(value) : "");
      return;
    }
    onChange(ym);
    setText(formatMonthDisplay(ym));
  }

  function pick(ym: string) {
    onChange(ym);
    setText(formatMonthDisplay(ym));
    setOpen(false);
    if (!modalMode) requestAnimationFrame(() => inputRef.current?.focus());
  }

  useLayoutEffect(() => {
    if (!open || modalMode) return;
    const layout = () => {
      const el = wrapRef.current;
      if (el) setBox(placeFixedPopover(el.getBoundingClientRect(), { width: 272, height: 276 }));
    };
    layout();
    return onViewportChange(layout);
  }, [open, modalMode]);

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
    }
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 16 }, (_, i) => Math.min(thisYear - 5, viewYear - 3) + i);

  return (
    <div ref={wrapRef} className="date-input relative isolate w-full">
      <Input
        ref={inputRef}
        id={id}
        name={name}
        type="text"
        autoComplete="off"
        spellCheck={false}
        placeholder="YYYY-MM"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        value={text}
        className={cn("tabular-nums pr-11", className)}
        onFocus={(e) => {
          setFocused(true);
          setText(value || "");
          e.target.select();
        }}
        onClick={() => {
          if (!disabled && !modalMode) setOpen(true);
        }}
        onChange={(e) => setText(e.target.value)}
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
          } else if (e.key === "Enter") {
            commit(text);
            setOpen(false);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      />
      <button
        type="button"
        className="date-input-cal absolute inset-y-0 right-0 z-10 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-60"
        tabIndex={-1}
        disabled={disabled}
        aria-label="Choose month"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (disabled) return;
          if (modalMode) {
            inputRef.current?.blur();
            setFocused(false);
          }
          setOpen((v) => !v);
        }}
      >
        <Calendar className="size-4 shrink-0" />
      </button>
      {open && !disabled ? (
        <PickerPortal
          modalMode={modalMode}
          title="Choose month"
          anchorEl={wrapRef.current}
          popRef={popRef}
          box={box}
          onClose={() => setOpen(false)}
        >
          <div className="date-cal">
            <div className="date-cal-head">
              <button
                type="button"
                aria-label="Previous year"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setViewYear((y) => y - 1)}
              >
                <ChevronLeft className="size-4" />
              </button>
              <select
                aria-label="Year"
                value={viewYear}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs font-medium text-foreground tabular-nums"
                onChange={(e) => setViewYear(Number(e.target.value))}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Next year"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setViewYear((y) => y + 1)}
              >
                <ChevronRight className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5 py-1" role="grid" aria-label="Months">
              {MONTH_NAMES.map((label, idx) => {
                const ym = `${viewYear}-${String(idx + 1).padStart(2, "0")}`;
                const selected = ym === value;
                const isCur = ym === curYm;
                return (
                  <button
                    key={ym}
                    type="button"
                    aria-selected={selected}
                    data-selected={selected ? "true" : undefined}
                    data-today={isCur ? "true" : undefined}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(ym)}
                    className={cn(
                      "min-h-10 rounded-lg text-sm font-medium transition-colors",
                      selected
                        ? "bg-primary text-primary-foreground"
                        : isCur
                          ? "border border-border hover:bg-accent"
                          : "hover:bg-accent",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="date-cal-foot mt-2 flex gap-1.5">
              <button
                type="button"
                className="date-cal-today mt-0 flex-1"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(curYm)}
              >
                This month
              </button>
              {allowEmpty ? (
                <button
                  type="button"
                  className="date-cal-today mt-0 flex-1"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange("");
                    setText("");
                    setOpen(false);
                  }}
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>
        </PickerPortal>
      ) : null}
    </div>
  );
}
