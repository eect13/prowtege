import { useState, useTransition } from "react";
import { usePhoneUi } from "@/lib/phone-layout";
import { useSyncBusyStatus } from "@/components/status-bar";
import { Check, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { countryTaxPackForCurrency, CURRENCIES } from "@/lib/finance/types";
import { formatDate, todayIso } from "@/lib/finance/format";
import { useFinanceStore } from "@/lib/finance/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";

export function CompanySwitcher({ className }: { className?: string } = {}) {
  const { order, companies, activeId, switchCompany, addCompany } = useFinanceStore(
    useShallow((s) => ({
      order: s.companyOrder,
      companies: s.companies,
      activeId: s.activeCompanyId,
      switchCompany: s.switchCompany,
      addCompany: s.addCompany,
    })),
  );
  const [newOpen, setNewOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [switching, startSwitch] = useTransition();
  useSyncBusyStatus(switching, "Switching company…");
  const phone = usePhoneUi();
  const active = companies[activeId];
  const name = active?.settings.companyName ?? "Company";

  function pick(id: string) {
    setPickerOpen(false);
    startSwitch(() => {
      switchCompany(id);
    });
  }

  const trigger = (
    <button
      type="button"
      className={cn(
        "company-switcher-trigger flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-xl px-2.5 text-left hover:bg-accent",
        "relative touch-manipulation",
        className,
      )}
      aria-label={`Switch company (current: ${name})`}
      onClick={phone ? () => setPickerOpen(true) : undefined}
    >
      <span className="company-switcher-name min-w-0 flex-1 truncate text-sm font-medium leading-tight">
        {name}
      </span>
      <span className="company-switcher-date hidden shrink-0 whitespace-nowrap text-xs text-muted-foreground xl:inline">
        {formatDate(todayIso())}
      </span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const list = (
    <div className="grid gap-1">
      {order.map((id) => {
        const label = companies[id]?.settings.companyName ?? "Company";
        const on = id === activeId;
        return (
          <button
            key={id}
            type="button"
            className={cn(
              "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm",
              on ? "bg-accent text-foreground" : "hover:bg-muted",
            )}
            onClick={() => pick(id)}
          >
            <Check className={cn("size-4 shrink-0", on ? "opacity-100" : "opacity-0")} />
            <span className="min-w-0 flex-1 truncate">
              {label}
              {id === SAMPLE_COMPANY_ID ? (
                <span className="text-muted-foreground"> · sample</span>
              ) : null}
            </span>
          </button>
        );
      })}
      <Button
        variant="outline"
        className="mt-1 w-full"
        onClick={() => {
          setPickerOpen(false);
          setNewOpen(true);
        }}
      >
        New company
      </Button>
    </div>
  );

  return (
    <>
      {phone ? (
        <>
          {trigger}
          <Sheet open={pickerOpen} onOpenChange={setPickerOpen}>
            <SheetContent side="bottom" className="px-4">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-base font-semibold">Switch company</p>
                  <p className="text-xs text-muted-foreground">
                    Pick which company&apos;s books to open.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="-mr-2 shrink-0"
                  onClick={() => setPickerOpen(false)}
                >
                  Done
                </Button>
              </div>
              <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pt-1 pb-2">{list}</div>
            </SheetContent>
          </Sheet>
        </>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56 z-[300]">
            <DropdownMenuLabel>Companies</DropdownMenuLabel>
            {order.map((id) => {
              const label = companies[id]?.settings.companyName ?? "Company";
              const on = id === activeId;
              return (
                <DropdownMenuItem key={id} onClick={() => switchCompany(id)}>
                  <Check className={cn("size-4", on ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 truncate">
                    {label}
                    {id === SAMPLE_COMPANY_ID ? (
                      <span className="text-muted-foreground"> · sample</span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setNewOpen(true)}>New company</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <NewCompanyDialog open={newOpen} onClose={() => setNewOpen(false)} onCreate={addCompany} />
    </>
  );
}

export function NewCompanyDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (
    name: string,
    opts?: { currency?: string; taxEnabled?: boolean; defaultTaxRate?: number },
  ) => string;
}) {
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("PHP");
  const [taxEnabled, setTaxEnabled] = useState(true);
  const [defaultTaxRate, setDefaultTaxRate] = useState("12");

  function handleCurrencyChange(nextCurrency: string) {
    setCurrency(nextCurrency);
    const pack = countryTaxPackForCurrency(nextCurrency);
    if (pack) {
      setTaxEnabled(pack.taxEnabled);
      setDefaultTaxRate(String(pack.defaultTaxRate));
    }
  }

  function create() {
    if (!name.trim()) return;
    const rate = Math.max(0, Number(defaultTaxRate) || 0);
    const id = onCreate(name, { currency, taxEnabled, defaultTaxRate: rate });
    if (id) toast.success("Blank books. Add a bank to begin.");
    setName("");
    setCurrency("PHP");
    setTaxEnabled(true);
    setDefaultTaxRate("12");
    onClose();
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New company</DialogTitle>
          <DialogDescription>
            Starts a blank set of books with matching currency and VAT/tax defaults. The Pacific
            Harbor sample stays unless you remove it in Settings.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Company name</span>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Company name"
              aria-label="Company name"
              onKeyDown={(e) => {
                if (e.key === "Enter") create();
              }}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Home currency</span>
              <Select value={currency} onValueChange={handleCurrencyChange}>
                <SelectTrigger aria-label="Home currency">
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
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Default tax %</span>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.5"
                value={defaultTaxRate}
                onChange={(e) => setDefaultTaxRate(e.target.value)}
                disabled={!taxEnabled}
                aria-label="Default tax percent"
              />
            </label>
          </div>
          <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2">
            <div>
              <p className="text-sm font-medium">Enable VAT / sales tax</p>
              <p className="text-xs text-muted-foreground">
                Auto-filled from currency pack; adjust anytime in Options.
              </p>
            </div>
            <Switch
              checked={taxEnabled}
              onCheckedChange={setTaxEnabled}
              aria-label="Enable VAT or sales tax"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={create} disabled={!name.trim()}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
