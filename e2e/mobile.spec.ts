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

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test.describe("Prowtege Mobile (390x844)", () => {
  test("boots offline across key phone views without horizontal overflow", async ({ page }) => {
    test.setTimeout(60_000);
    const { externalRequests, pageErrors } = await attachGuards(page);

    for (const route of [
      "/",
      "/register",
      "/invoices",
      "/bills",
      "/banks",
      "/reconcile",
      "/close",
      "/ledger",
      "/employees",
      "/reports",
      "/settings",
    ]) {
      await page.goto(route, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2,
      );
      expect(overflow, `Unexpected mobile horizontal overflow on ${route}`).toBe(false);
    }

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("shows mobile Sort/Filters sheet on Employees and meets >=44px touch targets", async ({
    page,
  }) => {
    const { externalRequests, pageErrors } = await attachGuards(page);

    await page.goto("/employees", { waitUntil: "networkidle" });
    const kpiTops = await page
      .locator("dl.grid-cols-3 > div")
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(kpiTops.length).toBe(3);
    expect(Math.max(...kpiTops) - Math.min(...kpiTops)).toBeLessThanOrEqual(2);
    const firstEmpCard = page.locator(".item-card").first();
    await expect(firstEmpCard.getByRole("button", { name: "Pay", exact: true })).toBeVisible();
    await expect(firstEmpCard.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

    const filtersBtn = page.getByRole("button", { name: /Filters/i });
    await expect(filtersBtn).toBeVisible();
    await expect(filtersBtn).toHaveClass(/justify-center/);
    const viewBtn = page.getByRole("button", { name: /View options/i });
    await expect(viewBtn).toBeVisible();
    await expect(viewBtn).toHaveClass(/justify-center/);

    // Explicit ... More actions menu replaces flaky swipe-to-delete on mobile cards
    const moreCardBtn = page.locator(".card-more-btn").first();
    await expect(moreCardBtn).toBeVisible();
    await moreCardBtn.click();
    await expect(page.locator(".prowtege-context-menu")).toBeVisible();
    await page.keyboard.press("Escape");

    // Sticky Header toggle in mobile View menu
    await viewBtn.click();
    await expect(page.getByText("Alignment")).toBeVisible();
    await expect(page.getByText("Sticky headers")).toBeVisible();
    await page
      .getByRole("group", { name: "Sticky headers" })
      .getByRole("button", { name: "On" })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-sticky-header", "on");
    await page
      .getByRole("group", { name: "Sticky headers" })
      .getByRole("button", { name: "Off" })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-sticky-header", "off");
    await page.keyboard.press("Escape");

    await filtersBtn.click();

    const sortTrigger = page.getByLabel("Sort");
    await expect(sortTrigger).toBeVisible();
    const sortBox = await sortTrigger.boundingBox();
    expect(sortBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");

    // Register-only 3-tab + Post on mobile supports text/letter input in Check # with zero overflow
    await page.goto("/register", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Change global date period" })).toBeVisible();
    await page.getByRole("button", { name: "+ Post" }).click();
    await expect(page.getByRole("tab", { name: "Out", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "In", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Transfer", exact: true })).toBeVisible();
    const postOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(postOverflow).toBe(false);
    const mobileCheckNum = page.getByLabel("Check number");
    if (await mobileCheckNum.isVisible()) {
      await expect(mobileCheckNum).toHaveAttribute("inputmode", "text");
    }
    await page.keyboard.press("Escape");

    // Calendar defaults to Agenda on mobile cleanly without horizontal overflow
    await page.goto("/calendar", { waitUntil: "networkidle" });
    await expect(
      page
        .getByRole("group", { name: "Calendar view mode" })
        .getByRole("button", { name: /agenda/i }),
    ).toHaveAttribute("aria-pressed", "true");
    const calOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(calOverflow).toBe(false);

    await page.goto("/reports", { waitUntil: "networkidle" });
    const firstTab = page.getByRole("tab").first();
    await expect(firstTab).toBeVisible();
    const tabBox = await firstTab.boundingBox();
    expect(tabBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const reportsOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(reportsOverflow).toBe(false);

    // Options Tutorial opens cleanly as Floating Coach Dock on mobile without overflow
    await page.goto("/settings", { waitUntil: "networkidle" });
    await page
      .getByRole("button", { name: /Tutorial & shortcuts/i })
      .first()
      .click();
    await page.getByRole("button", { name: /Start Quick Tour/i }).click();
    await expect(page.getByRole("region", { name: "Interactive Coach Dock" })).toBeVisible();
    await expect(page.getByText(/Quick Tour · Step 1 of 5/i)).toBeVisible();
    const tourOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(tourOverflow).toBe(false);
    await page.keyboard.press("Escape");

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
