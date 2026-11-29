import { existsSync } from "node:fs";
import { chromium, defineConfig } from "@playwright/test";

function resolveChannel(): "msedge" | "chrome" | undefined {
  if (process.env.CI || existsSync(chromium.executablePath())) return undefined;
  if (process.platform === "win32") {
    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    if (existsSync(edge)) return "msedge";
    const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    if (existsSync(chrome)) return "chrome";
  }
  return undefined;
}

const channel = resolveChannel();

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:8081",
    viewport: { width: 1440, height: 900 },
    ...(channel ? { channel } : {}),
    trace: "retain-on-failure",
  },
  webServer: {
    command: process.platform === "win32" ? "npm.cmd run preview" : "npm run preview",
    url: "http://127.0.0.1:8081",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
