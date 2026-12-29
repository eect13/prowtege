import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Building2, ChevronRight, Compass, Upload } from "lucide-react";
import { toast } from "sonner";
import { AppMark } from "@/components/app-mark";
import { hasSeenTutorial, openTutorial } from "@/components/app-tutorial";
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
import { decryptBackupPayload, isEncryptedBackup } from "@/lib/finance/crypto-backup";
import { SAMPLE_COMPANY_ID } from "@/lib/finance/empty-books";
import { useFinanceStore } from "@/lib/finance/store";
import { CURRENCIES } from "@/lib/finance/types";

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

export function WelcomeModal({ onDismiss }: { onDismiss?: () => void }) {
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
    onDismiss?.();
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
      <DialogContent
        className="max-w-[30rem]"
        onOpenAutoFocus={(e) => {
          if (mode === "choose") e.preventDefault();
        }}
      >
        {mode === "choose" ? (
          <>
            <DialogHeader className="items-start px-6 pt-5 pb-4 text-left">
              <div className="flex items-center gap-3 pr-8">
                <AppMark className="size-9 shrink-0" />
                <div className="min-w-0">
                  <DialogTitle className="text-left text-lg leading-snug">
                    Welcome to Prowtege
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-left text-xs leading-relaxed">
                    Local-first double-entry books stored on this device. Choose how you want to
                    begin.
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <div className="grid gap-2">
              <button
                type="button"
                className="group flex items-center gap-3.5 rounded-2xl border border-primary/35 bg-primary/[0.06] px-4 py-3.5 text-left transition-colors hover:border-primary/55 hover:bg-primary/[0.11] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setMode("new")}
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                  <Building2 className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground">Start my own books</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Set your company name, currency, and VAT defaults, then add your first bank.
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
              </button>
              <button
                type="button"
                className="group flex items-center gap-3.5 rounded-2xl border border-border/60 bg-background/40 px-4 py-3.5 text-left transition-colors hover:border-border hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={finish}
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-muted/70 text-foreground">
                  <Compass className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground">
                    Explore 5-year sample company
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Pacific Harbor Trading with banks, vaults, AR/AP, payroll, and closed periods.
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
              </button>
              <button
                type="button"
                className="group flex items-center gap-3.5 rounded-2xl border border-border/60 bg-background/40 px-4 py-3.5 text-left transition-colors hover:border-border hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => fileRef.current?.click()}
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-muted/70 text-foreground">
                  <Upload className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground">
                    Restore from a backup file
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Import a plain or encrypted Prowtege JSON backup from another device.
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/45 pt-3.5 text-xs text-muted-foreground">
              <span>Switch companies or reload the sample anytime.</span>
              <button
                type="button"
                className="font-medium text-foreground underline-offset-4 hover:underline"
                onClick={() => {
                  finish();
                  openTutorial("quick");
                }}
              >
                Take 60s tour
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
            <DialogHeader className="items-start px-6 pt-5 pb-3 text-left">
              <DialogTitle className="text-left">Unlock encrypted backup</DialogTitle>
              <DialogDescription className="text-left">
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
            <DialogHeader className="items-start px-6 pt-5 pb-3 text-left">
              <DialogTitle className="text-left">Set up your company</DialogTitle>
              <DialogDescription className="text-left">
                Your books stay 100% on this device. Edit tax ID, invoice branding, and regional
                modules anytime in Options.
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
