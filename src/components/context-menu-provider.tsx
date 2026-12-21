import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronRight,
  Copy,
  Printer,
  Redo2,
  Search,
  Undo2,
  ArrowLeft,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { useFinanceStore } from "@/lib/finance/store";
import { formatMoney } from "@/lib/finance/format";
import { requestPrint } from "@/components/print-preview";
import { cn } from "@/lib/utils";

export type ContextMenuItem = {
  type?: "item";
  id?: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
  checked?: boolean;
  onSelect?: () => void;
  children?: ContextMenuEntry[];
};

export type ContextMenuEntry = "separator" | { type: "label"; label: string } | ContextMenuItem;

type OpenMenuState = {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
};

type ContextMenuApi = {
  openMenu: (
    e: {
      clientX: number;
      clientY: number;
      preventDefault?: () => void;
      stopPropagation?: () => void;
    },
    entries: ContextMenuEntry[],
  ) => void;
  closeMenu: () => void;
};

const ContextMenuCtx = createContext<ContextMenuApi | null>(null);

export const OPEN_FIND_EVENT = "prowtege:open-find";

export function useContextMenu() {
  const ctx = useContext(ContextMenuCtx);
  return (
    ctx ?? {
      openMenu: () => {},
      closeMenu: () => {},
    }
  );
}

export async function copyText(text: string, label?: string): Promise<void> {
  const clean = text ?? "";
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
    } else {
      throw new Error("clipboard unavailable");
    }
  } catch {
    const area = document.createElement("textarea");
    area.value = clean;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
    } finally {
      area.remove();
    }
  }
  toast.success(label ? `Copied ${label}` : "Copied to clipboard");
}

export function copyMoneyEntries(
  amountCents: number,
  currency: string,
  label = "amount",
): ContextMenuEntry[] {
  const formatted = formatMoney(amountCents, currency);
  const raw = (amountCents / 100).toFixed(2);
  return [
    {
      label: `Copy ${label} (${formatted})`,
      icon: <Copy className="size-3.5" />,
      onSelect: () => {
        void copyText(formatted, label);
      },
    },
    {
      label: `Copy raw number (${raw})`,
      icon: <Copy className="size-3.5" />,
      onSelect: () => {
        void copyText(raw, `raw ${label}`);
      },
    },
  ];
}

function isEditableTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest("[contenteditable='true']")) return true;
  if (target instanceof HTMLTextAreaElement) return !target.disabled && !target.readOnly;
  if (target instanceof HTMLInputElement) {
    const t = (target.type || "text").toLowerCase();
    return (
      t !== "checkbox" &&
      t !== "radio" &&
      t !== "button" &&
      t !== "submit" &&
      t !== "reset" &&
      t !== "range" &&
      t !== "file"
    );
  }
  return false;
}

function hasTextSelection(): boolean {
  try {
    return Boolean(window.getSelection()?.toString().trim());
  } catch {
    return false;
  }
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<OpenMenuState | null>(null);

  const closeMenu = useCallback(() => {
    setMenu(null);
  }, []);

  const openMenu = useCallback(
    (
      e: {
        clientX: number;
        clientY: number;
        preventDefault?: () => void;
        stopPropagation?: () => void;
      },
      entries: ContextMenuEntry[],
    ) => {
      e.preventDefault?.();
      e.stopPropagation?.();
      const filtered = normalizeSeparators(entries);
      if (filtered.length === 0) return;
      setMenu({ x: e.clientX, y: e.clientY, entries: filtered });
    },
    [],
  );

  // Global desktop-native context menu fallback:
  // Preserves Cut/Copy/Paste in text inputs and selected text; suppresses raw Edge WebView2 chrome elsewhere.
  useEffect(() => {
    function onGlobalContextMenu(e: globalThis.MouseEvent) {
      if (e.defaultPrevented) return;
      if (isEditableTextTarget(e.target) || hasTextSelection()) return;
      // Do not stack page menu over Radix dropdowns or native overlays unless targeting workspace.
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-radix-popper-content-wrapper], .prowtege-context-menu")) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      const store = useFinanceStore.getState();
      const undoTop = store.undoStack?.at(-1)?.label;
      const redoTop = store.redoStack?.at(-1)?.label;
      const inDialog = Boolean(document.querySelector("[role='dialog']"));
      const items: ContextMenuEntry[] = [
        {
          label: "Back",
          icon: <ArrowLeft className="size-3.5" />,
          disabled: inDialog || window.history.length <= 1,
          onSelect: () => window.history.back(),
        },
        {
          label: "Forward",
          icon: <ArrowRight className="size-3.5" />,
          disabled: inDialog || window.history.length <= 1,
          onSelect: () => window.history.forward(),
        },
        "separator",
        {
          label: undoTop ? `Undo: ${undoTop}` : "Undo",
          icon: <Undo2 className="size-3.5" />,
          shortcut: "Ctrl+Z",
          disabled: !store.undoStack?.length,
          onSelect: () => {
            const label = useFinanceStore.getState().undo();
            if (label) toast.success(`Undid: ${label}`);
          },
        },
        {
          label: redoTop ? `Redo: ${redoTop}` : "Redo",
          icon: <Redo2 className="size-3.5" />,
          shortcut: "Ctrl+Y",
          disabled: !store.redoStack?.length,
          onSelect: () => {
            const label = useFinanceStore.getState().redo();
            if (label) toast.success(`Redid: ${label}`);
          },
        },
        "separator",
        {
          label: "Find transaction…",
          icon: <Search className="size-3.5" />,
          shortcut: "Ctrl+K",
          onSelect: () => window.dispatchEvent(new CustomEvent(OPEN_FIND_EVENT)),
        },
        {
          label: "Print current view",
          icon: <Printer className="size-3.5" />,
          disabled: inDialog,
          onSelect: () => requestPrint(),
        },
      ];
      setMenu({ x: e.clientX, y: e.clientY, entries: items });
    }
    window.addEventListener("contextmenu", onGlobalContextMenu);
    return () => window.removeEventListener("contextmenu", onGlobalContextMenu);
  }, []);

  return (
    <ContextMenuCtx.Provider value={{ openMenu, closeMenu }}>
      {children}
      {menu ? (
        <FloatingContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={closeMenu} />
      ) : null}
    </ContextMenuCtx.Provider>
  );
}

function normalizeSeparators(entries: ContextMenuEntry[]): ContextMenuEntry[] {
  const out: ContextMenuEntry[] = [];
  for (const item of entries) {
    if (item === "separator") {
      if (out.length === 0 || out[out.length - 1] === "separator") continue;
      out.push(item);
    } else {
      out.push(item);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "separator") out.pop();
  return out;
}

function isActionable(entry: ContextMenuEntry): entry is ContextMenuItem {
  return entry !== "separator" && entry.type !== "label" && !entry.disabled;
}

function FloatingContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [activeIdx, setActiveIdx] = useState<number>(() => entries.findIndex(isActionable));
  const [subIdx, setSubIdx] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
    setPos({ left, top });
    el.focus({ preventScroll: true });
  }, [x, y, entries]);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (menuRef.current?.contains(e.target as Node)) return;
      onClose();
    }
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    function onScroll() {
      onClose();
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  function moveFocus(delta: 1 | -1) {
    const len = entries.length;
    if (len === 0) return;
    let i = activeIdx < 0 ? (delta > 0 ? -1 : len) : activeIdx;
    for (let step = 0; step < len; step += 1) {
      i = (i + delta + len) % len;
      if (isActionable(entries[i])) {
        setActiveIdx(i);
        setSubIdx(null);
        return;
      }
    }
  }

  function trigger(entry: ContextMenuItem) {
    if (entry.disabled) return;
    if (entry.children && entry.children.length > 0) {
      const idx = entries.indexOf(entry);
      if (idx >= 0) setSubIdx((prev) => (prev === idx ? null : idx));
      return;
    }
    onClose();
    entry.onSelect?.();
  }

  const subEntry = subIdx != null ? entries[subIdx] : undefined;
  const subItems =
    subEntry && subEntry !== "separator" && subEntry.type !== "label" && subEntry.children
      ? normalizeSeparators(subEntry.children)
      : null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      data-context-menu="true"
      className="prowtege-context-menu fixed max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain min-w-52 max-w-[min(20rem,calc(100vw-16px))] rounded-xl border border-border bg-popover p-1 text-popover-foreground elevation outline-none"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e: MouseEvent) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveFocus(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          moveFocus(-1);
        } else if (e.key === "ArrowRight") {
          const cur = entries[activeIdx];
          if (cur && cur !== "separator" && cur.type !== "label" && cur.children?.length) {
            e.preventDefault();
            setSubIdx(activeIdx);
          }
        } else if (e.key === "ArrowLeft") {
          if (subIdx != null) {
            e.preventDefault();
            setSubIdx(null);
          }
        } else if (e.key === "Enter" || e.key === " ") {
          const cur = entries[activeIdx];
          if (cur && isActionable(cur)) {
            e.preventDefault();
            trigger(cur);
          }
        }
      }}
    >
      {entries.map((entry, idx) => {
        if (entry === "separator") {
          return <div key={`sep-${idx}`} role="separator" className="-mx-1 my-1 h-px bg-border" />;
        }
        if (entry.type === "label") {
          return (
            <div
              key={`lbl-${idx}`}
              className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground"
            >
              {entry.label}
            </div>
          );
        }
        const active = idx === activeIdx;
        const hasSub = Boolean(entry.children && entry.children.length > 0);
        return (
          <div key={entry.id ?? `${entry.label}-${idx}`} data-ctx-row={idx} className="relative">
            <button
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              aria-haspopup={hasSub ? "menu" : undefined}
              aria-expanded={hasSub ? subIdx === idx : undefined}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none transition-colors",
                active && !entry.disabled && "bg-accent text-accent-foreground",
                entry.destructive && "text-destructive",
                entry.disabled && "pointer-events-none opacity-45",
              )}
              onPointerEnter={() => {
                setActiveIdx(idx);
                setSubIdx(hasSub ? idx : null);
              }}
              onClick={(e) => {
                e.stopPropagation();
                trigger(entry);
              }}
            >
              {entry.icon ? (
                <span className="flex size-4 shrink-0 items-center justify-center opacity-80">
                  {entry.icon}
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.checked ? <Check className="ml-2 size-3.5 shrink-0" /> : null}
              {entry.shortcut ? (
                <span className="ml-3 shrink-0 text-[11px] text-muted-foreground">
                  {entry.shortcut}
                </span>
              ) : null}
              {hasSub ? <ChevronRight className="ml-1 size-3.5 shrink-0 opacity-70" /> : null}
            </button>
            {hasSub && subIdx === idx && subItems && subItems.length > 0 ? (
              <SubMenu parentRef={menuRef} rowIndex={idx} entries={subItems} onClose={onClose} />
            ) : null}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

function SubMenu({
  parentRef,
  rowIndex,
  entries,
  onClose,
}: {
  parentRef: React.RefObject<HTMLDivElement | null>;
  rowIndex: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}) {
  const subRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    const parent = parentRef.current;
    const sub = subRef.current;
    if (!parent || !sub) return;
    const pRect = parent.getBoundingClientRect();
    const sRect = sub.getBoundingClientRect();
    const rowEl = parent.querySelector(`[data-ctx-row="${rowIndex}"]`) as HTMLElement | null;
    const rowTop = rowEl ? rowEl.getBoundingClientRect().top : pRect.top;
    const pad = 8;
    const rightSpace = window.innerWidth - pRect.right - pad;
    const left =
      rightSpace >= sRect.width || pRect.left < sRect.width + pad
        ? Math.min(pRect.right - 2, window.innerWidth - sRect.width - pad)
        : Math.max(pad, pRect.left - sRect.width + 2);
    const top = Math.max(pad, Math.min(rowTop - 4, window.innerHeight - sRect.height - pad));
    setCoords({ left, top });
  }, [parentRef, rowIndex, entries]);

  return (
    <div
      ref={subRef}
      role="menu"
      className="prowtege-context-menu fixed max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain min-w-44 max-w-[min(18rem,calc(100vw-16px))] rounded-xl border border-border bg-popover p-1 text-popover-foreground elevation"
      style={{ left: coords.left, top: coords.top }}
    >
      {entries.map((entry, idx) => {
        if (entry === "separator") {
          return <div key={`s-${idx}`} role="separator" className="-mx-1 my-1 h-px bg-border" />;
        }
        if (entry.type === "label") {
          return (
            <div
              key={`sl-${idx}`}
              className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground"
            >
              {entry.label}
            </div>
          );
        }
        return (
          <button
            key={entry.id ?? `${entry.label}-${idx}`}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground",
              entry.destructive && "text-destructive",
              entry.disabled && "pointer-events-none opacity-45",
            )}
            onClick={(e) => {
              e.stopPropagation();
              if (entry.disabled) return;
              onClose();
              entry.onSelect?.();
            }}
          >
            {entry.icon ? (
              <span className="flex size-4 shrink-0 items-center justify-center opacity-80">
                {entry.icon}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            {entry.checked ? <Check className="ml-2 size-3.5 shrink-0" /> : null}
          </button>
        );
      })}
    </div>
  );
}
