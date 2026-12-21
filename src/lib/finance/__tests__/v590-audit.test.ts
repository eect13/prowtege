import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cpaHealthCheck } from "../cpa-check";
import { createSeed } from "../seed";
import {
  auditTaxFormulas,
  checkRemoteTaxScheduleUpdates,
  runFormulaMathSelfCheck,
  TAX_MANIFEST_BUNDLE_VERSION,
  TAX_SCHEDULES,
} from "../tax/registry";

describe("v5.9.0 audit suite: folder restructure, Android release signing/AAB, Tax Disclaimer & Formula Autochecker", () => {
  it("passes live mathematical golden-case self-checks on all 5 regional tax engines", () => {
    for (const schedule of TAX_SCHEDULES) {
      const res = runFormulaMathSelfCheck(schedule.id);
      expect(res.ok, `${schedule.id} failures: ${res.failures.join(", ")}`).toBe(true);
      expect(res.passed).toBe(res.total);
      expect(res.total).toBeGreaterThanOrEqual(2);
    }
  });

  it("keeps public/tax-schedules.json manifest in exact parity with TAX_SCHEDULES", () => {
    const raw = readFileSync(resolve(process.cwd(), "public", "tax-schedules.json"), "utf8");
    const manifest = JSON.parse(raw) as {
      schema: string;
      bundleVersion: string;
      schedules: Array<{
        id: string;
        taxYear: string;
        scheduleVersion: string;
        effectiveFrom: string;
        effectiveThrough: string;
      }>;
    };
    expect(manifest.schema).toBe("prowtege-tax-schedules");
    expect(manifest.bundleVersion).toBe(TAX_MANIFEST_BUNDLE_VERSION);
    expect(manifest.schedules).toHaveLength(TAX_SCHEDULES.length);
    for (const local of TAX_SCHEDULES) {
      const remote = manifest.schedules.find((s) => s.id === local.id);
      expect(remote).toBeDefined();
      expect(remote!.taxYear).toBe(local.taxYear);
      expect(remote!.scheduleVersion).toBe(local.scheduleVersion);
      expect(remote!.effectiveFrom).toBe(local.effectiveFrom);
      expect(remote!.effectiveThrough).toBe(local.effectiveThrough);
    }
  });

  it("detects verified, expiring (<=30d), and outdated tax years accurately and integrates into CPA Health Check", () => {
    const seed = createSeed();

    // Mid-2026: verified
    const mid = auditTaxFormulas(seed, "2026-06-15");
    expect(mid.ok).toBe(true);
    expect(mid.results.find((r) => r.schedule.id === "ph")?.status).toBe("verified");

    // Dec 15, 2026: expiring soon (16 days left) — still valid through 2026-12-31
    const dec = auditTaxFormulas(seed, "2026-12-15");
    expect(dec.ok).toBe(true);
    expect(dec.results.find((r) => r.schedule.id === "ph")?.status).toBe("expiring");
    const cpaDec = cpaHealthCheck(seed, "2026-12-31");
    expect(cpaDec.checks.find((c) => c.id === "tax-formulas")?.status).toBe("ok");
    expect(cpaDec.warnCount).toBe(0);

    // Jan 15, 2027: PH/US/SG outdated while UK (2027-04-05) and AU (2027-06-30) remain verified
    const nextYear = auditTaxFormulas(seed, "2027-01-15");
    expect(nextYear.ok).toBe(false);
    expect(nextYear.outdatedCount).toBe(1); // PH is active on Pacific Harbor
    expect(nextYear.results.find((r) => r.schedule.id === "ph")?.status).toBe("outdated");
    expect(nextYear.results.find((r) => r.schedule.id === "uk")?.status).toBe("verified");
    expect(nextYear.results.find((r) => r.schedule.id === "au")?.status).toBe("verified");

    const cpaNextYear = cpaHealthCheck(seed, "2027-01-15");
    expect(cpaNextYear.checks.find((c) => c.id === "tax-formulas")?.status).toBe("warn");
  });

  it("supports opt-in remote formula update check with up-to-date, update-available, and offline states", async () => {
    const manifestRaw = readFileSync(
      resolve(process.cwd(), "public", "tax-schedules.json"),
      "utf8",
    );

    // 1. Up-to-date
    const upToDate = await checkRemoteTaxScheduleUpdates((async () => ({
      ok: true,
      status: 200,
      json: async () => JSON.parse(manifestRaw),
    })) as unknown as typeof fetch);
    expect(upToDate.status).toBe("up-to-date");
    expect(upToDate.updatedSchedules).toHaveLength(0);

    // 2. Update available (2027.1 published)
    const newer = JSON.parse(manifestRaw);
    newer.bundleVersion = "2027.1";
    newer.schedules[0].taxYear = "2027";
    newer.schedules[0].scheduleVersion = "2027.1";
    newer.schedules[0].effectiveThrough = "2027-12-31";
    const updateAvail = await checkRemoteTaxScheduleUpdates((async () => ({
      ok: true,
      status: 200,
      json: async () => newer,
    })) as unknown as typeof fetch);
    expect(updateAvail.status).toBe("update-available");
    expect(updateAvail.updatedSchedules.some((u) => u.id === "ph" && u.remoteYear === "2027")).toBe(
      true,
    );

    // 3. Offline graceful fallback
    const offline = await checkRemoteTaxScheduleUpdates((async () => {
      throw new Error("Network unreachable");
    }) as unknown as typeof fetch);
    expect(offline.status).toBe("offline");
  });

  it("verifies restructured project layout, permanent Android signing/AAB pipeline, and pruned legacy remnants", () => {
    const root = process.cwd();
    expect(existsSync(resolve(root, "build-windows.bat"))).toBe(true);
    expect(existsSync(resolve(root, "build-android.bat"))).toBe(true);
    expect(existsSync(resolve(root, "scripts", "setup-android-signing.mjs"))).toBe(true);
    expect(existsSync(resolve(root, "docs", "ANDROID-SIGNING.md"))).toBe(true);
    expect(existsSync(resolve(root, "startup.sh"))).toBe(false);
    expect(existsSync(resolve(root, "docs", "BUGS-AND-IMPROVEMENTS.md"))).toBe(false);

    const packSrc = readFileSync(resolve(root, "scripts", "pack-android.mjs"), "utf8");
    expect(packSrc).toContain(".prowtege-signing");
    expect(packSrc).toContain("bundleArm64Release");
    expect(packSrc).toContain("signAabIfNeeded");
    expect(packSrc).toContain("apksigner");

    const tauriConf = JSON.parse(
      readFileSync(resolve(root, "src-tauri", "tauri.conf.json"), "utf8"),
    );
    expect(tauriConf.bundle.homepage).toBe("https://github.com/eect13/prowtege");
  });
});
