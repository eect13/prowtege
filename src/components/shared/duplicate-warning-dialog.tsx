import { useRef } from "react";
import { AlertTriangle } from "lucide-react";
import { Money } from "@/components/money";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate, titleCase } from "@/lib/finance/format";
import { cashLineTypeLabel, type DuplicateMatch } from "@/lib/finance/register";

export function DuplicateWarningDialog({
  match,
  currency,
  onCancel,
  onUseNextNumber,
  onConfirm,
}: {
  match: DuplicateMatch | null;
  currency: string;
  onCancel: () => void;
  onUseNextNumber?: (nextNumber: string) => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  if (!match) return null;

  const { existing, reason, bankName, nextCheckNumber } = match;
  const cents = existing.payment || existing.deposit;
  const heading =
    reason === "check-number"
      ? `Duplicate check ${existing.number} on ${bankName}`
      : reason === "reference-number"
        ? `Duplicate reference ${existing.number} on ${bankName}`
        : `Possible duplicate transaction on ${bankName}`;

  const body =
    reason === "check-number"
      ? `Check ${existing.number} is already recorded on ${bankName}. Review the existing entry before posting another check with the same number.`
      : reason === "reference-number"
        ? `Reference ${existing.number} already exists on ${bankName}. Check whether this receipt was already entered.`
        : `An identical ${cashLineTypeLabel(existing).toLowerCase()} for this bank, date, and amount already exists. Confirm only if you intentionally want two entries.`;

  return (
    <Dialog open={Boolean(match)} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        className="confirm-delete-sheet max-w-md"
        overlayClassName="confirm-delete-overlay"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-warning">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>{heading}</span>
          </DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs">
          <dt className="text-muted-foreground">Date</dt>
          <dd className="font-medium tabular-nums">{formatDate(existing.date)}</dd>
          <dt className="text-muted-foreground">Type</dt>
          <dd className="font-medium">{cashLineTypeLabel(existing)}</dd>
          {existing.number ? (
            <>
              <dt className="text-muted-foreground">Ref / Check #</dt>
              <dd className="font-medium tabular-nums">{existing.number}</dd>
            </>
          ) : null}
          {existing.party ? (
            <>
              <dt className="text-muted-foreground">Payee</dt>
              <dd className="font-medium">{existing.party}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Bank</dt>
          <dd className="font-medium">{bankName}</dd>
          <dt className="text-muted-foreground">Amount</dt>
          <dd className="font-semibold tabular-nums">
            <Money amount={cents} currency={currency} />
          </dd>
          <dt className="text-muted-foreground">Status</dt>
          <dd className="font-medium">
            {titleCase(existing.status)}
            {existing.recon !== "pending" ? ` · ${titleCase(existing.recon)}` : ""}
          </dd>
        </dl>

        <DialogFooter className="flex-wrap gap-2">
          <Button ref={cancelRef} type="button" variant="outline" onClick={onCancel}>
            Go back &amp; edit
          </Button>
          {reason === "check-number" && nextCheckNumber && onUseNextNumber ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => onUseNextNumber(nextCheckNumber)}
            >
              Use next #{nextCheckNumber}
            </Button>
          ) : null}
          <Button type="button" variant="destructive" onClick={onConfirm}>
            Post anyway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
