import { APP_VERSION } from "@/lib/version";

export const RELEASES_API_URL = "https://api.github.com/repos/eect13/prowtege/releases/latest";
export const RELEASES_PAGE_URL = "https://github.com/eect13/prowtege/releases/latest";

export type UpdateCheckResult =
  | { status: "up-to-date"; current: string; latest: string; url: string; message: string }
  | { status: "update-available"; current: string; latest: string; url: string; message: string }
  | { status: "error"; current: string; message: string };

export function compareSemver(a: string, b: string): number {
  const pa = a
    .replace(/^v/i, "")
    .split(/[^0-9]+/)
    .map((n) => Number(n) || 0);
  const pb = b
    .replace(/^v/i, "")
    .split(/[^0-9]+/)
    .map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Explicit opt-in update check against GitHub Releases.
 * Never runs automatically on startup or in the background.
 */
export async function checkForAppUpdate(
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateCheckResult> {
  const current = APP_VERSION;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetchImpl(RELEASES_API_URL, {
        headers: { Accept: "application/vnd.github+json" },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        return {
          status: "error",
          current,
          message: `Could not check GitHub Releases (HTTP ${res.status}).`,
        };
      }
      const json = (await res.json()) as { tag_name?: string; html_url?: string };
      const latest = String(json.tag_name ?? "")
        .replace(/^v/i, "")
        .trim();
      const url =
        typeof json.html_url === "string" && json.html_url.startsWith("https://github.com/")
          ? json.html_url
          : RELEASES_PAGE_URL;
      if (!latest) {
        return {
          status: "error",
          current,
          message: "GitHub Releases returned an unreadable version tag.",
        };
      }
      if (compareSemver(latest, current) > 0) {
        return {
          status: "update-available",
          current,
          latest,
          url,
          message: `Update available: v${latest} (you are running v${current}).`,
        };
      }
      return {
        status: "up-to-date",
        current,
        latest,
        url,
        message: `You are up to date (v${current}).`,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === "AbortError"
        ? "Update check timed out (you may be offline)."
        : "Offline or unreachable — Prowtege works 100% offline; retry when connected.";
    return { status: "error", current, message: msg };
  }
}
