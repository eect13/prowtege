import { useEffect, useState } from "react";
import { LayoutGrid, List } from "lucide-react";
import { Tip } from "@/components/ui/tooltip";
import { defaultListLayout, type PhoneLayout } from "@/lib/phone-layout";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";
import { cn } from "@/lib/utils";

export type ListView = PhoneLayout;

function readListView(storageKey: string): ListView {
  const saved = readStoragePref(storageKey);
  if (saved === "list" || saved === "grid") return saved;
  return defaultListLayout();
}

export function useListView(key: string): [ListView, (next: ListView) => void] {
  const storageKey = `prowtege-${key}-view-v82`;
  const [view, setView] = useState<ListView>(() => readListView(storageKey));
  useEffect(() => {
    setView(readListView(storageKey));
  }, [storageKey]);
  function change(next: ListView) {
    setView(next);
    writeStoragePref(storageKey, next);
  }
  return [view, change];
}

export function ViewToggle({ value, onChange }: { value: ListView; onChange: (v: ListView) => void }) {
  return (
    <div className="inline-flex shrink-0 rounded-xl bg-muted p-1 no-print" role="group" aria-label="List or cards">
      {(
        [
          ["list", List, "List"],
          ["grid", LayoutGrid, "Cards"],
        ] as const
      ).map(([id, Icon, label]) => (
        <Tip key={id} label={`${label} view`}>
          <button
            type="button"
            aria-label={label}
            aria-pressed={value === id}
            className={cn(
              "inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground",
              value === id && "bg-card text-foreground elevation",
            )}
            onClick={() => onChange(id)}
          >
            <Icon className="size-4" />
          </button>
        </Tip>
      ))}
    </div>
  );
}
