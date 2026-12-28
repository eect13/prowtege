import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Building2, Compass, Upload } from "lucide-react";
import { toast } from "sonner";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SAMPLE_COMPANY_ID } from "@/lib/finance/empty-books";
import { decryptBackupPayload, isEncryptedBackup } from "@/lib/finance/crypto-backup";
import { useFinanceStore } from "@/lib/finance/store";
import { CURRENCIES } from "@/lib/finance/types";
import { hasSeenTutorial } from "@/components/app-tutorial";

const WELCOME_KEY = "prowtege-welcome-v1";

export function hasCompletedWelcome(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(WELCOME_KEY) === "1";
  } catch {
    return true;
  }
}

export function markWelcomeCompleted(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(WELCOME_KEY, "1");
  } catch {
    /* ignore storage quota/privacy errors */
  }
}

export function WelcomeModal() {
  const navigate = useNavigate();
  const hydrated = useFinanceStore((s) => s.hydrated);
  const companyOrder = useFinanceStore((s) => s.companyOrder);
  const activeCompanyId = useFinanceStore((s) => s.activeCompanyId);
  const addCompany = useFinanceStore((s) => s.addCompany);
  const importBackup = useFinanceStore((s) => s.importBackup);

  const [dismissed, setDismissed] = useState(
    () =>
      (typeof navigator !== "undefined" && Boolean(navigator.webdriver)) ||
      hasCompletedWelcome() ||
      hasSeenTutorial(),
  );
  const [mode, setMode] = useState<"choose" | "new" | "unlock">("choose");
  const [companyName, setCompanyName] = useState("");
  const [currency, setCurrency] = useState("PHP");
  const [taxEnabled, setTaxEnabled] = useState(true);
  const [encRaw, setEncRaw] = useState("");
  const [encPass, setEncPass] = useState("");
  const [encBusy, setEncBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const shouldShow =
    hydrated && !dismissed && companyOrder.length === 1 && activeCompanyId === SAMPLE_COMPANY_ID;

  function finish() {
    markWelcomeCompleted();
    setDismissed(true);
  }

  function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    const clean = companyName.trim();
    if (!clean) {
      toast.error("Enter your company name.");
      return;
    }
    try {
      addCompany(clean, {
        currency,
        taxEnabled,
      });
      finish();
      toast.success(`Created "${clean}". Add your first bank account to begin.`);
      void navigate({ to: "/banks" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create company.");
    }
  }

  return (
    <Dialog
      open={shouldShow}
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <DialogContent className="max-w-lg">
        {mode === "choose" ? (
          <>
            <DialogHeader>
              <DialogTitle>Welcome to Prowtege</DialogTitle>
              <DialogDescription>
                100% local, offline double-entry accounting. Choose how you want to start — you can
                always switch companies or reload the sample later from the top switcher.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2.5">
              <button
                type="button"
                className="flex items-start gap-3 rounded-xl border border-primary/35 bg-primary/5 p-3.5 text-left transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setMode("new")}
              >
                <Building2 className="mt-0.5 size-5 shrink-0 text-primary" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">Start my own books</p>
                  <p className="text-xs text-muted-foreground">
                    Create a clean company with your name, currency, and tax setup, then add your
                    first bank.
                  </p>
                </div>
              </button>
              <button
                type="button"
                className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={finish}
              >
                <Compass className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    Explore 5-year sample (Pacific Harbor Trading)
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Browse realistic banks, safekeeping vaults, AR/AP, payroll, reconciliations, and
                    period closes.
                  </p>
                </div>
              </button>
              <button
                type="button"
                className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => fileRef.current?.click()}
              >
                <Upload className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    Restore from a backup.json file
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Import an existing Prowtege company or workspace backup from another device.
                  </p>
                </div>
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json,text/plain"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                try {
                  const text = await file.text();
                  if (isEncryptedBackup(text)) {
                    setEncRaw(text);
                    setEncPass("");
                    setMode("unlock");
                    return;
                  }
                  const res = importBackup(text);
                  finish();
                  toast.success(
                    res === "workspace"
                      ? "Workspace restored from backup."
                      : "Company books restored from backup.",
                  );
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not read backup file.");
                }
              }}
            />
          </>
        ) : mode === "unlock" ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setEncBusy(true);
              try {
                const plain = await decryptBackupPayload(encRaw, encPass);
                const res = importBackup(plain);
                finish();
                toast.success(
                  res === "workspace"
                    ? "Encrypted workspace restored."
                    : "Encrypted company books restored.",
                );
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not decrypt backup.");
              } finally {
                setEncBusy(false);
              }
            }}
            className="grid gap-4"
          >
            <DialogHeader>
              <DialogTitle>Unlock encrypted backup</DialogTitle>
              <DialogDescription>
                Enter the passphrase used when this AES-256-GCM backup was exported.
              </DialogDescription>
            </DialogHeader>
            <Input
              type="password"
              autoFocus
              placeholder="Backup passphrase"
              value={encPass}
              onChange={(e) => setEncPass(e.target.value)}
            />
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setMode("choose")}>
                Back
              </Button>
              <Button type="submit" disabled={encBusy || !encPass}>
                {encBusy ? "Decrypting…" : "Unlock & restore"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form onSubmit={handleCreateCompany} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Set up your company</DialogTitle>
              <DialogDescription>
                Your books stay 100% on this device. You can edit tax ID, invoice branding, and
                regional modules anytime in Options.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <label htmlFor="welcome-co-name" className="text-xs font-medium text-foreground">
                  Company name
                </label>
                <Input
                  id="welcome-co-name"
                  autoFocus
                  placeholder="e.g. Solstice Roastery Corp."
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="welcome-co-curr" className="text-xs font-medium text-foreground">
                  Home currency
                </label>
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger id="welcome-co-curr">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} — {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2.5 text-sm">
                <div>
                  <p className="font-medium text-foreground">Enable VAT / sales tax</p>
                  <p className="text-xs text-muted-foreground">
                    Automatically track Output VAT (2200) and Input VAT (1300).
                  </p>
                </div>
                <Switch checked={taxEnabled} onCheckedChange={setTaxEnabled} />
              </label>
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setMode("choose")}>
                Back
              </Button>
              <Button type="submit">Create &amp; add first bank</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
