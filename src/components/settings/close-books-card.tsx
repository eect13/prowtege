import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDelete } from "@/components/confirm-delete";
import { OptionsDescMore } from "@/components/options-desc-more";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/finance/format";
import { getActiveBooks, useFinanceData, useFinanceStore } from "@/lib/finance/store";

export function OptionsSwitchRow({
  title,
  hint,
  children,
}: {
  title: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="options-switch-row">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="options-switch-control shrink-0">{children}</div>
    </div>
  );
}

export function CloseBooksCard() {
  const data = useFinanceData();
  const reopenBooks = useFinanceStore((s) => s.reopenBooks);
  const updateSettings = useFinanceStore((s) => s.updateSettings);
  const closed = data.settings.closedThrough ?? "";
  const overrideOn = Boolean(data.settings.allowEditClosedPeriods);
  const [reopening, setReopening] = useState(false);
  const [unlocking, setUnlocking] = useState(false);

  return (
    <Card id="opt-close" className="scroll-mt-16">
      <CardHeader>
        <CardTitle>Close the month</CardTitle>
        <OptionsDescMore>
          Rec every bank, post recurring, print the period pack, then lock — on Close. Reopen is a
          dated event.
        </OptionsDescMore>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <Button asChild>
            <Link to="/close">Open close checklist</Link>
          </Button>
          {closed ? (
            <Button variant="outline" onClick={() => setReopening(true)}>
              Reopen
            </Button>
          ) : null}
          <p className="w-full text-sm text-muted-foreground">
            {closed ? `Currently closed through ${formatDate(closed)}.` : "Books are open."}
          </p>
        </div>
        <OptionsSwitchRow
          title="Allow editing closed periods"
          hint="Permits posting, editing, or deleting entries dated on or before Closed through, logging each override in Audit. Reconciled bank statements stay locked until undone."
        >
          <Switch
            checked={overrideOn}
            onCheckedChange={(v) => {
              if (v) {
                setUnlocking(true);
              } else {
                updateSettings({ allowEditClosedPeriods: false });
                toast.message("Closed-period lock restored.");
              }
            }}
          />
        </OptionsSwitchRow>
      </CardContent>
      <ConfirmDelete
        open={reopening}
        title="Reopen the books?"
        body="This is a dated event. Anyone can post into the previously closed period. The close journal stays."
        confirmLabel="Reopen"
        requirePhrase="REOPEN"
        onClose={() => setReopening(false)}
        onConfirm={() => {
          try {
            reopenBooks("Reopened from Settings.");
            const nextClosed = (getActiveBooks().settings.closedThrough ?? "").trim();
            toast.success(
              nextClosed
                ? `Reopened latest close — books remain closed through ${formatDate(nextClosed)}.`
                : "All periods are now open. Reopen is on the audit.",
            );
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not reopen.");
          }
          setReopening(false);
        }}
      />
      <ConfirmDelete
        open={unlocking}
        title="Allow editing closed periods?"
        body={
          closed
            ? `Edits to dates on or before ${formatDate(closed)} will be allowed and logged in Audit. Reconciled bank lines still remain locked until undone in Reconcile.`
            : "Edits to closed periods will be allowed and logged in Audit once a period is closed. Reconciled bank lines still remain locked until undone in Reconcile."
        }
        confirmLabel="Unlock closed periods"
        requirePhrase="UNLOCK"
        onClose={() => setUnlocking(false)}
        onConfirm={() => {
          updateSettings({ allowEditClosedPeriods: true });
          toast.warning("Closed-period override active. Edits are logged in Audit.");
          setUnlocking(false);
        }}
      />
    </Card>
  );
}
