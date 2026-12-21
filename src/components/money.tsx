import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/finance/format";
import { useMoneyFormatPrefs } from "@/lib/finance/store";
import {
  copyMoneyEntries,
  useContextMenu,
  type ContextMenuEntry,
} from "@/components/context-menu-provider";

export function Money({
  amount,
  currency,
  signed = false,
  className,
  copyable = false,
  copyLabel = "amount",
  extraMenuItems,
}: {
  amount: number;
  currency: string;
  signed?: boolean;
  className?: string;
  copyable?: boolean;
  copyLabel?: string;
  extraMenuItems?: ContextMenuEntry[];
}) {
  const { useThousandSeparators, decimalPlaces } = useMoneyFormatPrefs();
  const { openMenu } = useContextMenu();
  const tone = signed
    ? amount < 0
      ? "text-debit"
      : amount > 0
        ? "text-credit"
        : ""
    : amount < 0
      ? "text-debit"
      : "";
  return (
    <span
      className={cn("tabular-nums tracking-tight", tone, className)}
      onContextMenu={
        copyable
          ? (e) => {
              openMenu(e, [
                ...copyMoneyEntries(amount, currency, copyLabel),
                ...(extraMenuItems && extraMenuItems.length > 0
                  ? (["separator", ...extraMenuItems] as ContextMenuEntry[])
                  : []),
              ]);
            }
          : undefined
      }
    >
      {formatMoney(amount, currency, {
        useThousandSeparators,
        decimalPlaces,
      })}
    </span>
  );
}
