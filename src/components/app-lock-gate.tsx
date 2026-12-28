import { useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isSessionLocked, verifyAndUnlock } from "@/lib/app-lock";

export function AppLockGate({ children }: { children: React.ReactNode }) {
  const [locked, setLocked] = useState(() => isSessionLocked());
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);

  if (!locked) return <>{children}</>;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode) return;
    setBusy(true);
    try {
      const ok = await verifyAndUnlock(passcode);
      if (ok) {
        setPasscode("");
        setLocked(false);
      } else {
        toast.error("Incorrect passcode.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify passcode.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <form
        onSubmit={(e) => void onSubmit(e)}
        className="w-full max-w-sm rounded-2xl border border-border/80 bg-card p-6 shadow-sm grid gap-4"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Lock className="size-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-foreground">Prowtege is locked</h1>
            <p className="text-xs text-muted-foreground">Enter your local passcode to continue.</p>
          </div>
        </div>
        <Input
          type="password"
          autoFocus
          autoComplete="current-password"
          placeholder="Passcode"
          aria-label="App passcode"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
        />
        <Button type="submit" disabled={busy || !passcode}>
          {busy ? "Unlocking…" : "Unlock"}
        </Button>
      </form>
    </div>
  );
}
