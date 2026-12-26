import { PartyCombo } from "@/components/party-combo";
import { newId } from "@/lib/finance/ids";
import { useFinanceData, useFinanceStore } from "@/lib/finance/store";
import type { AccountType } from "@/lib/finance/types";
import type { RefObject } from "react";

export function AccountCombo({
  valueId,
  onChoose,
  disabled,
  label = "Account",
  placeholder = "Type an account",
  type = "expense",
  includeBanks = false,
  createType: explicitCreateType,
  invalid,
  id,
  inputRef,
}: {
  valueId: string;
  onChoose: (id: string, name: string) => void;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  type?: AccountType | AccountType[] | "all";
  includeBanks?: boolean;
  createType?: AccountType;
  invalid?: boolean;
  id?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const data = useFinanceData();
  const addAccount = useFinanceStore((s) => s.addAccount);
  const allowed = type === "all" ? null : Array.isArray(type) ? type : [type];
  const archivedBankIds = includeBanks
    ? new Set(data.banks.filter((b) => b.archived).map((b) => b.id))
    : null;
  const accounts = data.accounts.filter(
    (a) =>
      (includeBanks ? !a.bankId || !archivedBankIds?.has(a.bankId) : !a.bankId) &&
      a.code !== "1200" &&
      a.code !== "2000" &&
      (includeBanks || a.code !== "1300") &&
      (!allowed || allowed.includes(a.type)),
  );
  const createType: AccountType =
    explicitCreateType ??
    (type === "all" ? "expense" : Array.isArray(type) ? (type[0] ?? "expense") : type);
  const current = data.accounts.find((a) => a.id === valueId);
  return (
    <PartyCombo
      items={accounts.map((a) => ({ id: a.id, name: `${a.code} · ${a.name}` }))}
      valueId={valueId}
      valueName={current ? `${current.code} · ${current.name}` : ""}
      disabled={disabled}
      inputRef={inputRef}
      placeholder={placeholder}
      label={label}
      invalid={invalid}
      id={id}
      onChoose={onChoose}
      onCreate={(name) => {
        const id = newId();
        addAccount({ id, name, type: createType });
        return { id, name };
      }}
    />
  );
}
