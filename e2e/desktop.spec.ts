import { expect, test, type Page } from "@playwright/test";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

function isAllowedOfflineUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) return true;
  try {
    const u = new URL(rawUrl);
    return LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

async function attachGuards(page: Page) {
  const externalRequests: string[] = [];
  const pageErrors: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (!isAllowedOfflineUrl(url)) externalRequests.push(url);
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  return { externalRequests, pageErrors };
}

test.describe("Prowtege Desktop (1440x900)", () => {
  test("boots 100% offline with zero external requests and renders Treasury Desk", async ({
    page,
  }) => {
    const { externalRequests, pageErrors } = await attachGuards(page);
    await page.goto("/", { waitUntil: "networkidle" });

    await expect(page.getByRole("heading", { name: "Treasury desk" })).toBeVisible();
    await expect(page.getByText("Spendable cash", { exact: true })).toBeVisible();
    await expect(page.getByText("Total book cash", { exact: true })).toBeVisible();
    await expect(page.getByText("To collect", { exact: true })).toBeVisible();
    await expect(page.getByText("To pay", { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /cash path/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Banks" })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(overflow).toBe(false);
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("navigates primary desktop routes cleanly without overflow or runtime errors", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { externalRequests, pageErrors } = await attachGuards(page);

    const routes: Array<{ path: string; heading: string | RegExp }> = [
      { path: "/register", heading: "Bank register" },
      { path: "/invoices", heading: "Invoices" },
      { path: "/bills", heading: "Bills" },
      { path: "/checks", heading: "Check register" },
      { path: "/employees", heading: "Employees" },
      { path: "/reports", heading: "Reports" },
      { path: "/reconcile", heading: "Reconcile" },
      { path: "/close", heading: "Close the month" },
      { path: "/settings", heading: "Options" },
    ];

    for (const r of routes) {
      await page.goto(r.path, { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { name: r.heading }).first()).toBeVisible();
      if (r.path === "/register") {
        await expect(page.locator(".register-summary")).toContainText(/line/);
        await expect(page.getByRole("button", { name: /\+?\s*Post/ }).first()).toBeVisible();
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      expect(overflow, `Unexpected horizontal overflow on ${r.path}`).toBe(false);
    }

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("supports Find (Ctrl+K), Checks modal validation guard, and Options controls", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const { externalRequests, pageErrors } = await attachGuards(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Treasury desk" })).toBeVisible();

    // Global Find transaction hotkey
    await page.keyboard.press("Control+k");
    const findInput = page.getByRole("textbox", { name: "Find transaction" });
    await expect(findInput).toBeVisible();
    await findInput.fill("Pacific");
    await page.keyboard.press("Escape");
    await expect(findInput).toBeHidden();

    // Issue check modal should not mark Payee invalid before submit, and supports standalone payees without a vendor
    await page.goto("/checks", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Issue check" }).click();
    const payeeInput = page.getByPlaceholder("Type any payee or pick a vendor");
    await expect(payeeInput).toBeVisible();
    await expect(payeeInput).not.toHaveAttribute("aria-invalid", "true");
    await page.keyboard.press("Escape");

    // Desktop right-click context menu on a register row and suppression on non-input canvas
    await page.goto("/register", { waitUntil: "networkidle" });
    const firstRow = page.locator("tr[data-row-id]").first();
    await expect(firstRow).toBeVisible();
    await firstRow.click({ button: "right" });
    const ctxMenu = page.locator(".prowtege-context-menu");
    await expect(ctxMenu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ctxMenu).toBeHidden();

    // Per-bank Safekeeping (-SK) on Banks & Receipts cleanup (no legacy Safekeep check button)
    await page.goto("/receipts", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Safekeep check" })).toHaveCount(0);

    await page.goto("/banks", { waitUntil: "networkidle" });
    await expect(page.getByText("Spendable cash")).toBeVisible();
    await expect(page.getByText("In safekeeping (-SK)")).toBeVisible();
    await expect(page.locator("td:visible", { hasText: "BDO-SK" }).first()).toBeVisible();

    // 1-click Register drill-down from Banks opens /register?bank=...
    await page.locator("main").getByRole("link", { name: "Register", exact: true }).first().click();
    await expect(page).toHaveURL(/\/register\?bank=/);
    await expect(page.getByRole("heading", { name: "Bank register" })).toBeVisible();

    // Desktop Status Bar & Global Date Period bar visible
    await expect(page.getByRole("contentinfo", { name: "Application status bar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Global date period" })).toBeVisible();

    // Register-only 3-tab + Post launcher (Alt+P, Alt+1..3, alphanumeric Check #, single Date, Tab autofill)
    await page.goto("/register", { waitUntil: "networkidle" });
    await page.keyboard.press("Alt+p");
    await expect(page.getByRole("tab", { name: "Out", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "In", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Transfer", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Invoice / Bill", exact: true })).toHaveCount(0);

    await page.keyboard.press("Alt+2");
    await expect(page.getByRole("tab", { name: "In", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page
      .getByRole("group", { name: "Payment method" })
      .getByRole("button", { name: "Check", exact: true })
      .click();
    await expect(page.getByText(/Hold in safekeeping/i)).toHaveCount(0);

    await page.keyboard.press("Alt+1");
    await expect(page.getByRole("tab", { name: "Out", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const outKindCheck = page.getByRole("button", { name: /^Check\b/i }).first();
    if (await outKindCheck.isVisible()) {
      await outKindCheck.click();
    }
    const checkNumInput = page.getByLabel("Check number");
    await expect(checkNumInput).toHaveAttribute("inputmode", "text");
    await checkNumInput.fill("CHK-2026A");
    await expect(checkNumInput).toHaveValue("CHK-2026A");
    await expect(page.getByRole("button", { name: "Save & Close" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save & New" })).toBeVisible();

    // QuickBooks-style DateInput free-typing (120526 -> 12/05/2026 on Tab) + M start-of-month hotkey
    const postDateInput = page.getByLabel("Date", { exact: true }).first();
    await postDateInput.click();
    await postDateInput.fill("120526");
    await page.keyboard.press("Tab");
    await expect(postDateInput).toHaveValue("12/05/2026");
    await postDateInput.click();
    await page.keyboard.press("m");
    await expect(postDateInput).toHaveValue("12/01/2026");

    // QuickBooks-style Tab autofill selects highlighted Account match without pressing Enter
    const accountInput = page.getByLabel("Account");
    await accountInput.click();
    await accountInput.fill("Rent");
    await page.keyboard.press("Tab");
    await expect(accountInput).not.toHaveValue("Rent");
    await page.keyboard.press("Escape");

    // General Ledger -> Account register running balance view
    await page.goto("/ledger", { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "Account register" }).click();
    await expect(page.getByLabel("Select GL account")).toBeVisible();
    await expect(page.getByText("Opening").first()).toBeVisible();
    await expect(page.getByText("Ending").first()).toBeVisible();

    // Forecast -> Daily Per-Bank Balance Matrix (configurable X days, no confusing Lowest/Day-N-ending rows)
    await page.goto("/forecast", { waitUntil: "networkidle" });
    await expect(page.getByRole("tab", { name: "Daily bank balances" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByText(/Lowest \(min\)/i)).toHaveCount(0);
    const forecastDaysInput = page.getByRole("spinbutton", { name: "Forecast days" });
    await forecastDaysInput.fill("14");
    await forecastDaysInput.press("Enter");
    await expect(page.getByText("Date (14d)")).toBeVisible();

    // Uniform grid columns in Grid view (/invoices)
    await page.goto("/invoices", { waitUntil: "networkidle" });
    const showAllDatesBtn = page.getByRole("button", { name: "Show all dates" });
    if (await showAllDatesBtn.isVisible()) {
      await showAllDatesBtn.click();
    }
    await page.getByRole("button", { name: /View options/i }).click();
    await page
      .getByRole("group", { name: "Layout" })
      .getByRole("button", { name: "Grid cards" })
      .click();
    await page.keyboard.press("Escape");
    const cardWidths = await page
      .locator(".item-card-virt")
      .evaluateAll((els) =>
        els.slice(0, 6).map((el) => Math.round(el.getBoundingClientRect().width)),
      );
    expect(cardWidths.length).toBeGreaterThanOrEqual(3);
    const spread = Math.max(...cardWidths) - Math.min(...cardWidths);
    expect(spread).toBeLessThanOrEqual(2);

    // Configurable drag-free Calendar (Month / Week / Agenda)
    await page.goto("/calendar", { waitUntil: "networkidle" });
    await expect(page.locator('[data-coach="calendar-grid"]')).toBeVisible();
    await expect(page.locator('[draggable="true"]')).toHaveCount(0);
    await page
      .getByRole("group", { name: "Calendar view mode" })
      .getByRole("button", { name: /week/i })
      .click();
    await expect(page.locator('[data-coach="calendar-grid"]')).toBeVisible();
    await page
      .getByRole("group", { name: "Calendar view mode" })
      .getByRole("button", { name: /month/i })
      .click();

    // 2-Pane Options Console + Non-blocking Floating Coach Dock (5-step Quick Tour -> 9-step Full Guide)
    await page.goto("/settings", { waitUntil: "networkidle" });
    await expect(page.getByRole("link", { name: "Options" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.locator("#opt-profile textarea").first()).toBeVisible();

    await page
      .getByRole("button", { name: /Tax & modules/i })
      .first()
      .click();
    await expect(page.getByText(/Tax formula autochecker/i)).toBeVisible();

    await page
      .getByRole("button", { name: /Tutorial & shortcuts/i })
      .first()
      .click();
    await expect(page.locator("#opt-tutorial")).toBeVisible();
    await expect(page.getByText("Alt+1 / 2 / 3")).toBeVisible();

    await page.getByRole("button", { name: /Start Quick Tour/i }).click();
    await expect(page.getByRole("region", { name: "Interactive Coach Dock" })).toBeVisible();
    await expect(page.getByText(/Quick Tour · Step 1 of 5/i)).toBeVisible();
    for (let s = 0; s < 4; s += 1) {
      await page.getByRole("button", { name: /^Next$/i }).click();
    }
    await expect(page.getByText(/Quick Tour · Step 5 of 5/i)).toBeVisible();
    await page.getByRole("button", { name: /Continue: Full Guide/i }).click();
    await expect(page.getByText(/Full Guide · Step 6 of 11/i)).toBeVisible();
    await page.getByRole("button", { name: /Open Calendar/i }).click();
    await expect(page.getByRole("region", { name: "Interactive Coach Dock" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Dark/light toggle in header
    const html = page.locator("html");
    const startedDark = await html.evaluate((el) => el.classList.contains("dark"));
    await page.getByRole("button", { name: /Switch to (dark|light)/i }).click();
    const afterToggle = await html.evaluate((el) => el.classList.contains("dark"));
    expect(afterToggle).not.toBe(startedDark);

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("v5.7.0: DateInput picker works inside modals, + Post -> In defaults to exact deposit, and tables hide/reset columns cleanly", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { externalRequests, pageErrors } = await attachGuards(page);
    await page.goto("/register", { waitUntil: "networkidle" });

    // Modal DateInput: calendar button & Month/Year selects work inside Radix modal dialog without closing modal
    await page.keyboard.press("Alt+p");
    const postDialog = page.getByRole("dialog");
    await expect(postDialog).toBeVisible();
    await postDialog.getByRole("button", { name: "Open calendar" }).first().click();
    const datePop = page.locator(".date-cal-pop[data-date-cal]");
    await expect(datePop).toBeVisible();
    await datePop.getByLabel("Month", { exact: true }).selectOption("11"); // December (open period)
    await datePop.getByLabel("Year", { exact: true }).selectOption("2026");
    await datePop.locator("button", { hasText: /^15$/ }).first().click();
    await expect(datePop).toBeHidden();
    await expect(postDialog).toBeVisible();
    await expect(postDialog.getByLabel("Date", { exact: true }).first()).toHaveValue("12/15/2026");

    // + Post -> In exact deposit default (taxRate 0 -> 1000.00 deposited verbatim)
    await page.keyboard.press("Alt+2");
    await expect(page.getByRole("tab", { name: "In", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await postDialog
      .getByLabel(/Received from/i)
      .first()
      .fill("Exact Deposit Check Co");
    await expect(postDialog.getByRole("switch", { name: /tax/i })).not.toBeChecked();
    await postDialog.getByLabel("Amount", { exact: true }).first().fill("1000");
    await postDialog.getByRole("button", { name: "Save & Close" }).click();
    await expect(postDialog).toBeHidden();
    const regSearch = page.getByRole("textbox", { name: "Search register" });
    await regSearch.fill("Exact Deposit Check Co");
    await expect(
      page.locator("tr[data-row-id]", { hasText: "Exact Deposit Check Co" }).first(),
    ).toContainText("1,000.00");
    await regSearch.fill("");

    // Render-level column hiding + Auto-fit / Reset column widths + Grid hiding chips on /checks
    await page.goto("/checks", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /View options/i }).click();
    const viewPop = page.locator("[data-radix-popper-content-wrapper]");
    await expect(viewPop.getByRole("button", { name: "Auto-fit columns" })).toBeVisible();
    await expect(viewPop.getByRole("button", { name: "Reset column widths" })).toBeVisible();
    await viewPop.getByRole("button", { name: "Hide Bank", exact: true }).click();
    await expect(page.locator('th[data-col="bank"], td[data-col="bank"]')).toHaveCount(0);
    await viewPop.getByRole("button", { name: "Auto-fit columns" }).click();
    await viewPop.getByRole("button", { name: "Reset column widths" }).click();
    await viewPop
      .getByRole("group", { name: "Layout" })
      .getByRole("button", { name: "Grid cards" })
      .click();
    await expect(viewPop.getByRole("button", { name: "Auto-fit columns" })).toHaveCount(0);
    await expect(viewPop.getByRole("button", { name: "Reset column widths" })).toHaveCount(0);
    await viewPop
      .getByRole("group", { name: "Layout" })
      .getByRole("button", { name: "List rows" })
      .click();
    await viewPop.getByRole("button", { name: "Show all", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator('th[data-col="bank"]').first()).toBeVisible();

    // Strict Reconciled Lock (C7): show All dates, open a reconciled transaction, and verify lock
    await page.goto("/register", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Filters/i }).click();
    const filterPop = page.locator("[data-radix-popper-content-wrapper]");
    await filterPop.getByRole("button", { name: "All dates", exact: true }).click();
    await page.keyboard.press("Escape");
    const reconRow = page.locator("tr[data-row-id]", { hasText: /Reconciled/i }).first();
    await expect(reconRow).toBeVisible();
    await reconRow.dblclick();
    const editDlg = page.getByRole("dialog");
    await expect(editDlg).toBeVisible();
    await expect(editDlg.getByLabel("Memo").first()).toBeEnabled();
    await expect(editDlg.getByLabel("Amount").first()).toBeDisabled();
    await page.keyboard.press("Escape");

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("posts and reverses a manual journal entry, persists across reload, and switches Settings hash tabs", async ({
    page,
  }) => {
    const { externalRequests, pageErrors } = await attachGuards(page);

    await page.goto("/ledger", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /New journal/i }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("New manual journal entry")).toBeVisible();

    await dlg.getByLabel("Description").fill("E2E Depreciation Accrual");

    // Pick accounts on lines 1 and 2 via AccountCombo
    await dlg.getByLabel("Line 1 account").click();
    await page.locator("[data-party-list] button").first().click();
    await dlg.getByLabel("Line 1 debit").fill("2500");

    await dlg.getByLabel("Line 2 account").click();
    await page.locator("[data-party-list] button").nth(1).click();
    await dlg.getByLabel("Line 2 credit").fill("2500");

    await dlg.getByRole("button", { name: "Post journal" }).click();
    await expect(dlg).toBeHidden();

    // Verify it appears in the Ledger and persists across a full page reload
    const ledgerSearch = page.getByPlaceholder(/Search/i).first();
    await ledgerSearch.fill("E2E Depreciation Accrual");
    const row = page.locator("tr[data-row-id]", { hasText: "E2E Depreciation Accrual" }).first();
    await expect(row).toBeVisible();

    // Wait for debounced IndexedDB persistence (350ms) to flush before reloading
    await expect(
      page.locator("footer, [role='contentinfo']").getByText(/Saved/i).first(),
    ).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await page
      .getByPlaceholder(/Search/i)
      .first()
      .fill("E2E Depreciation Accrual");
    const persistedRow = page
      .locator("tr[data-row-id]", { hasText: "E2E Depreciation Accrual" })
      .first();
    await expect(persistedRow).toBeVisible();

    // Open in RecordSheet and post a CPA reversing entry
    await persistedRow.dblclick();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("button", { name: "Reverse entry" })).toBeVisible();
    await sheet.getByRole("button", { name: "Reverse entry" }).click();
    await expect(sheet).toBeHidden();

    await page
      .getByPlaceholder(/Search/i)
      .first()
      .fill("Reversal: E2E Depreciation Accrual");
    await expect(
      page.locator("tr[data-row-id]", { hasText: "Reversal: E2E Depreciation Accrual" }).first(),
    ).toBeVisible();

    // Verify status bar #opt-storage link works even when already on /settings
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page.locator('a[href$="#opt-storage"]').first().click();
    await expect(page.locator("#opt-storage")).toBeVisible();

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
