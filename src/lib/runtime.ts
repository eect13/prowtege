export type RuntimeKind = "windows" | "macos" | "linux" | "android" | "web";

type TauriGlobalWindow = Window & {
  __TAURI_INTERNALS__?: {
    invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  __TAURI__?: unknown;
};

export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as TauriGlobalWindow;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  return Boolean(w.__TAURI_INTERNALS__?.invoke || w.__TAURI__ || /Tauri/i.test(ua));
}

export function runtimeKind(): RuntimeKind {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent || "";
  if (!isTauriRuntime()) return "web";
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua)) return "windows";
  if (/Mac OS|Macintosh/i.test(ua)) return "macos";
  if (/Linux/i.test(ua)) return "linux";
  return "windows";
}

export function runtimeDevicePhrase(): string {
  switch (runtimeKind()) {
    case "windows":
      return "this Windows app";
    case "macos":
      return "this Mac app";
    case "linux":
      return "this Linux app";
    case "android":
      return "this Android app";
    default:
      return "this browser";
  }
}

export function runtimeAppTitle(): string {
  switch (runtimeKind()) {
    case "windows":
      return "Prowtege Desktop (Windows)";
    case "macos":
      return "Prowtege Desktop (macOS)";
    case "linux":
      return "Prowtege Desktop (Linux)";
    case "android":
      return "Prowtege Android";
    default:
      return "Prowtege Web";
  }
}

export function runtimePlatformTag(): string {
  switch (runtimeKind()) {
    case "windows":
      return "Windows App";
    case "macos":
      return "macOS App";
    case "linux":
      return "Linux App";
    case "android":
      return "Android App";
    default:
      return "Web Browser";
  }
}

export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const w = typeof window !== "undefined" ? (window as TauriGlobalWindow) : null;
  const fn = w?.__TAURI_INTERNALS__?.invoke;
  if (fn) return fn<T>(cmd, args);
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}
