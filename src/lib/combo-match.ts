export interface ComboItem {
  id: string;
  name: string;
}

/**
 * Score and sort combo items QuickBooks-style:
 * 0 = exact match
 * 1 = whole label starts with query
 * 2 = segment after " · " (e.g. account name after code) starts with query
 * 3 = any word in label starts with query
 * 4 = substring match anywhere
 */
export function comboMatchRank(name: string, needle: string): number {
  const q = needle.trim().toLowerCase();
  if (!q) return 0;
  const lower = name.toLowerCase();
  if (lower === q) return 0;
  if (lower.startsWith(q)) return 1;
  const dotIdx = lower.indexOf("·");
  if (dotIdx !== -1) {
    const afterDot = lower.slice(dotIdx + 1).trimStart();
    if (afterDot.startsWith(q)) return 2;
  }
  const words = lower.split(/[\s\-·/()]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(q))) return 3;
  if (lower.includes(q)) return 4;
  return -1;
}

export function rankComboMatches<T extends ComboItem>(items: T[], query: string, limit = 12): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, limit);
  const scored: Array<{ item: T; rank: number; index: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const rank = comboMatchRank(items[i].name, q);
    if (rank >= 0) {
      scored.push({ item: items[i], rank, index: i });
    }
  }
  scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.item);
}

/**
 * Compute inline QuickBooks-style ghost completion suffix when user's typed text
 * is an unambiguous prefix of the top highlighted item.
 */
export function ghostSuffixFor(query: string, topName: string): string {
  if (!query || !topName) return "";
  if (query.trim().length === 0) return "";
  const lowerQ = query.toLowerCase();
  const lowerTop = topName.toLowerCase();
  if (lowerTop.startsWith(lowerQ) && topName.length > query.length) {
    return topName.slice(query.length);
  }
  return "";
}
