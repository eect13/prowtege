import { useEffect, useState } from "react";
import { defaultListLayout, type PhoneLayout } from "@/lib/phone-layout";
import { readStoragePref, writeStoragePref } from "@/lib/storage-keys";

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
