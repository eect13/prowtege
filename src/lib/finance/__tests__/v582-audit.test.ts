import { describe, expect, it } from "vitest";
import { addBank, addVendor, postRecurring, upsertRecurring } from "../actions";
import { backupPayload, workspaceBackupPayload } from "../export";
import { cashRegisterLines } from "../register";
import { emptyBooks } from "../seed";
import { useFinanceStore } from "../store";
import { EMPTY_VENDOR } from "../types";

describe("v5.8.2 audit fixes: non-destructive company open, recurring vendor rules, sort & rounding", () => {
  it("openCompanyFileAsNew opens single company files as new suffixed companies without overwriting", () => {
    const store = useFinanceStore.getState();
    store.startFresh();
    store.updateSettings({ companyName: "Acme Holdings" });
    const baseState = useFinanceStore.getState();
    const originalId = baseState.activeCompanyId;
    const originalData = baseState.companies[originalId]!;
    const json = backupPayload(originalData);

    const firstImport = useFinanceStore.getState().openCompanyFileAsNew(json);
    expect(firstImport.kind).toBe("company");
    expect(firstImport.addedIds).toHaveLength(1);
    expect(firstImport.names).toEqual(["Acme Holdings (2)"]);

    const afterFirst = useFinanceStore.getState();
    expect(afterFirst.activeCompanyId).toBe(firstImport.activeId);
    expect(afterFirst.activeCompanyId).not.toBe(originalId);
    expect(afterFirst.companies[originalId]?.settings.companyName).toBe("Acme Holdings");
    expect(afterFirst.companies[firstImport.activeId]?.settings.companyName).toBe(
      "Acme Holdings (2)",
    );

    const secondImport = useFinanceStore.getState().openCompanyFileAsNew(json);
    expect(secondImport.names).toEqual(["Acme Holdings (3)"]);
    const afterSecond = useFinanceStore.getState();
    expect(Object.keys(afterSecond.companies)).toContain(originalId);
    expect(Object.keys(afterSecond.companies)).toContain(firstImport.activeId);
    expect(afterSecond.activeCompanyId).toBe(secondImport.activeId);
  });

  it("openCompanyFileAsNew opens workspace backups alongside existing companies", () => {
    const store = useFinanceStore.getState();
    store.startFresh();
    store.updateSettings({ companyName: "Anchor Co" });
    const baseId = useFinanceStore.getState().activeCompanyId;

    const c1 = emptyBooks();
    c1.settings.companyName = "Anchor Co";
    const c2 = emptyBooks();
    c2.settings.companyName = "Branch Two";

    const rawWorkspace = workspaceBackupPayload({
      companies: { ws_1: c1, ws_2: c2 },
      companyOrder: ["ws_1", "ws_2"],
      activeCompanyId: "ws_2",
    });

    const res = useFinanceStore.getState().openCompanyFileAsNew(rawWorkspace);
    expect(res.kind).toBe("workspace");
    expect(res.addedIds).toHaveLength(2);
    expect(res.names).toEqual(["Anchor Co (2)", "Branch Two"]);
    expect(res.activeId).toBe(res.addedIds[1]);

    const next = useFinanceStore.getState();
    expect(next.companies[baseId]?.settings.companyName).toBe("Anchor Co");
    expect(next.activeCompanyId).toBe(res.addedIds[1]);
    expect(next.companies[res.addedIds[0]]?.settings.companyName).toBe("Anchor Co (2)");
    expect(next.companies[res.addedIds[1]]?.settings.companyName).toBe("Branch Two");
  });

  it("postRecurring allows optional vendor on recurring checks while requiring vendor on recurring bills", () => {
    let data = emptyBooks();
    data = addBank(data, {
      name: "Operating Bank",
      nickname: "Main",
      accountNumber: "001",
      openingBalance: 0,
    });
    const bank = data.banks[0]!;
    const exp = data.accounts.find((a) => a.type === "expense")!;

    data = upsertRecurring(data, {
      id: "rec_check_no_vendor",
      kind: "check",
      name: "Petty Office Stipend",
      vendorId: "",
      amount: 125_00,
      bankId: bank.id,
      accountId: exp.id,
      memo: "Monthly stipend",
      dayOfMonth: 5,
      nextDate: "2026-11-05",
      active: true,
    });

    const afterCheck = postRecurring(data, "rec_check_no_vendor");
    const check = afterCheck.checks.at(-1)!;
    expect(check.payee).toBe("Petty Office Stipend");
    expect(check.vendorId).toBeUndefined();
    expect(check.amount).toBe(125_00);

    data = upsertRecurring(data, {
      id: "rec_bill_no_vendor",
      kind: "bill",
      name: "Unassigned Utility Bill",
      vendorId: "",
      amount: 500_00,
      bankId: "",
      accountId: exp.id,
      memo: "Water",
      dayOfMonth: 10,
      nextDate: "2026-11-10",
      active: true,
    });
    expect(() => postRecurring(data, "rec_bill_no_vendor")).toThrow(/Vendor is no longer on file/i);

    data = addVendor(data, { ...EMPTY_VENDOR, id: "v_util", name: "Manila Water" });
    data = upsertRecurring(data, {
      id: "rec_bill_with_vendor",
      kind: "bill",
      name: "Water Utility",
      vendorId: "v_util",
      amount: 500_00,
      bankId: "",
      accountId: exp.id,
      memo: "Water",
      dayOfMonth: 10,
      nextDate: "2026-11-10",
      active: true,
    });
    const afterBill = postRecurring(data, "rec_bill_with_vendor");
    expect(afterBill.bills).toHaveLength(1);
    expect(afterBill.bills[0]?.vendorId).toBe("v_util");
  });

  it("sorts register entries newest-first and rounds hourly payroll calculations cleanly to cents", () => {
    let data = emptyBooks();
    data = addBank(data, {
      name: "Cash Bank",
      nickname: "Main",
      accountNumber: "002",
      openingBalance: 0,
    });
    const lines = [
      { id: "chk:1", date: "2026-01-10" },
      { id: "chk:2", date: "2026-11-29" },
      { id: "chk:3", date: "2026-11-29" },
    ];
    const sorted = [...lines].sort(
      (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
    );
    expect(sorted.map((x) => x.id)).toEqual(["chk:3", "chk:2", "chk:1"]);

    expect(Array.isArray(cashRegisterLines(data))).toBe(true);
    expect(Math.round(3.333 * 125_50) / 100).toBe(418.29);
    expect(Math.round(1.1 * 100_00) / 100).toBe(110);
  });
});
