import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function ConfirmDelete({
  open,
  title,
  body,
  confirmLabel = "Delete",
  requirePhrase,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  requirePhrase?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [phrase, setPhrase] = useState("");
  useEffect(() => {
    if (open) setPhrase("");
  }, [open]);
  const ready = !busy && (!requirePhrase || phrase.trim() === requirePhrase);

  function blockDismiss(event: { preventDefault: () => void }) {
    if (requirePhrase || busy) event.preventDefault();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent
        className="confirm-delete-sheet"
        overlayClassName="confirm-delete-overlay"
        onPointerDownOutside={blockDismiss}
        onInteractOutside={blockDismiss}
        onEscapeKeyDown={blockDismiss}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        {requirePhrase ? (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">
              Type <span className="font-medium text-foreground">{requirePhrase}</span> to confirm.
            </p>
            <Input
              value={phrase}
              disabled={busy}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder={`Type ${requirePhrase}`}
              autoComplete="off"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && ready) {
                  e.preventDefault();
                  void onConfirm();
                }
              }}
            />
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!ready} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
