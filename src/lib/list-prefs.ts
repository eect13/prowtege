import { useEffect, useState } from "react";
import { readStoragePref, writeStoragePref } from "./storage-keys";

export type ListAlignMode = "smart" | "center";

const ALIGN_MODE_KEY = "prowtege-list-align-mode";
const ALIGN_MODE_EVENT = "prowtege:list-align-mode";

const STICKY_HEADER_KEY = "prowtege-sticky-header";
const STICKY_HEADER_EVENT = "prowtege:sticky-header";

export function readListAlignMode(): ListAlignMode {
  return readStoragePref(ALIGN_MODE_KEY) === "center" ? "center" : "smart";
}

export function setListAlignMode(mode: ListAlignMode): void {
  writeStoragePref(ALIGN_MODE_KEY, mode);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<ListAlignMode>(ALIGN_MODE_EVENT, { detail: mode }));
  }
}

export function useListAlignMode(): [ListAlignMode, (mode: ListAlignMode) => void] {
  const [mode, setMode] = useState<ListAlignMode>(readListAlignMode);
  useEffect(() => {
    const onChange = () => setMode(readListAlignMode());
    window.addEventListener(ALIGN_MODE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(ALIGN_MODE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return [mode, setListAlignMode];
}

function defaultStickyHeader(): boolean {
  if (typeof window === "undefined") return true;
  return !window.matchMedia("(max-width: 767px), ((hover: none) and (pointer: coarse))").matches;
}

export function applyStickyHeaderAttr(on: boolean): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.stickyHeader = on ? "on" : "off";
}

export function readStickyHeader(): boolean {
  const raw = readStoragePref(STICKY_HEADER_KEY);
  if (raw === "on" || raw === "true") return true;
  if (raw === "off" || raw === "false") return false;
  return defaultStickyHeader();
}

export function setStickyHeader(on: boolean): void {
  writeStoragePref(STICKY_HEADER_KEY, on ? "on" : "off");
  applyStickyHeaderAttr(on);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<boolean>(STICKY_HEADER_EVENT, { detail: on }));
  }
}

export function useStickyHeader(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(readStickyHeader);
  useEffect(() => {
    const sync = () => {
      const next = readStickyHeader();
      setOn(next);
      applyStickyHeaderAttr(next);
    };
    sync();
    window.addEventListener(STICKY_HEADER_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(STICKY_HEADER_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return [on, setStickyHeader];
}
