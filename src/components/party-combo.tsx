import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ui/input";
import { ghostSuffixFor, rankComboMatches } from "@/lib/combo-match";
import { cn } from "@/lib/utils";
import { allowPortaledScroll, onViewportChange, placeFixedPopover } from "@/lib/place-fixed";

export function PartyCombo({
  items,
  valueId,
  valueName,
  disabled,
  inputRef,
  placeholder = "Type a name",
  label = "Name",
  onChoose,
  onName,
  onCreate,
  invalid,
  id,
}: {
  items: Array<{ id: string; name: string }>;
  valueId: string;
  valueName: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
  label?: string;
  onChoose: (id: string, name: string) => void;
  onName?: (name: string) => void;
  onCreate?: (name: string) => { id: string; name: string };
  invalid?: boolean;
  id?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const pickedRef = useRef(false);
  const [query, setQuery] = useState(valueName);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [box, setBox] = useState({ top: 0, left: 0, width: 280, maxHeight: 224 });

  useEffect(() => {
    if (!open) setQuery(valueName);
  }, [valueName, open]);

  const q = query.trim();
  const matches = useMemo(() => rankComboMatches(items, q, 12), [items, q]);

  const exact = q ? items.some((item) => item.name.toLowerCase() === q.toLowerCase()) : true;
  const canCreate = Boolean(onCreate && q && !exact);
  const rows = canCreate ? matches.length + 1 : matches.length;
  const activeMatch = hi < matches.length ? matches[hi] : undefined;
  const ghost = open && !disabled ? ghostSuffixFor(query, activeMatch?.name ?? "") : "";

  function pick(pickedId: string, name: string) {
    pickedRef.current = true;
    onChoose(pickedId, name);
    setQuery(name);
    setOpen(false);
  }

  function addNew() {
    if (!onCreate || !q) return;
    pickedRef.current = true;
    const created = onCreate(q);
    pick(created.id, created.name);
  }

  function commitBestMatch(): boolean {
    const dirty = Boolean(q) && (q !== valueName.trim() || !valueId);
    if (!dirty) return false;
    if (onName) {
      const exactMatch = items.find((item) => item.name.toLowerCase() === q.toLowerCase());
      if (exactMatch) {
        pick(exactMatch.id, exactMatch.name);
        return true;
      }
      return false;
    }
    if (activeMatch) {
      pick(activeMatch.id, activeMatch.name);
      return true;
    }
    if (canCreate && hi === matches.length) {
      addNew();
      return true;
    }
    if (matches[0]) {
      pick(matches[0].id, matches[0].name);
      return true;
    }
    return false;
  }

  function layout() {
    const el = wrapRef.current;
    if (!el) return;
    setBox(placeFixedPopover(el.getBoundingClientRect(), { height: 224 }));
  }

  useLayoutEffect(() => {
    if (!open) return;
    layout();
    return onViewportChange(layout);
  }, [open]);

  return (
    <div ref={wrapRef} className="relative w-full min-w-0">
      <div className="relative w-full min-w-0 rounded-xl bg-card">
        {ghost ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 right-0 flex items-center overflow-hidden border border-transparent px-3 text-sm whitespace-pre"
          >
            <span className="invisible">{query}</span>
            <span className="truncate text-muted-foreground/60">{ghost}</span>
          </div>
        ) : null}
        <Input
          ref={inputRef}
          id={id}
          value={open ? query : valueName}
          disabled={disabled}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={placeholder}
          className={cn("bg-transparent", invalid && "border-destructive")}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          onFocus={(e) => {
            pickedRef.current = false;
            setOpen(true);
            setQuery(valueName);
            e.target.select();
          }}
          onBlur={(e) => {
            const rel = e.relatedTarget as HTMLElement | null;
            if (rel?.closest("[data-party-list]")) return;
            if (!pickedRef.current) commitBestMatch();
            window.setTimeout(() => setOpen(false), 120);
          }}
          onChange={(e) => {
            pickedRef.current = false;
            setQuery(e.target.value);
            onName?.(e.target.value);
            setOpen(true);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              return;
            }
            if (e.key === "Tab") {
              if (open) {
                commitBestMatch();
                setOpen(false);
              }
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setHi((n) => (rows > 0 ? Math.min(rows - 1, n + 1) : 0));
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setHi((n) => Math.max(0, n - 1));
              return;
            }
            if (e.key === "Enter" && open) {
              const dirty = Boolean(q) && (q !== valueName.trim() || !valueId);
              if (dirty) {
                if (canCreate && hi === matches.length) {
                  e.preventDefault();
                  e.stopPropagation();
                  addNew();
                  return;
                }
                if (matches[hi]) {
                  e.preventDefault();
                  e.stopPropagation();
                  pick(matches[hi].id, matches[hi].name);
                  return;
                }
              }
              setOpen(false);
            }
          }}
        />
      </div>
      {open && (matches.length > 0 || canCreate)
        ? createPortal(
            <ul
              ref={allowPortaledScroll}
              role="listbox"
              data-party-list
              className="fixed overflow-y-auto overscroll-contain rounded-xl bg-popover p-1 elevation"
              style={{
                top: box.top,
                left: box.left,
                width: box.width,
                maxHeight: box.maxHeight,
                zIndex: 220,
                pointerEvents: "auto",
                boxSizing: "border-box",
              }}
            >
              {matches.map((item, i) => (
                <li key={item.id} role="presentation">
                  <button
                    type="button"
                    role="option"
                    aria-selected={item.id === valueId}
                    tabIndex={-1}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between rounded-md px-3 text-left text-sm",
                      i === hi ? "bg-accent" : "hover:bg-muted",
                      item.id === valueId && "font-medium",
                    )}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(item.id, item.name)}
                  >
                    <span className="truncate">{item.name}</span>
                    {item.id === valueId ? (
                      <span className="ml-2 shrink-0 text-xs text-muted-foreground">Selected</span>
                    ) : null}
                  </button>
                </li>
              ))}
              {canCreate ? (
                <li>
                  <button
                    type="button"
                    tabIndex={-1}
                    className={cn(
                      "flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm font-medium",
                      hi === matches.length ? "bg-accent" : "hover:bg-muted",
                    )}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={addNew}
                  >
                    Quick Add “{q}”
                  </button>
                </li>
              ) : null}
            </ul>,
            document.body,
          )
        : null}
    </div>
  );
}
