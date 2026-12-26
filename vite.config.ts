import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

function quietRolldownChecks() {
  return {
    pluginTimings: false as const,
  };
}

/** Split vendor + finance chunks for fast startup across desktop and web. */
function appManualChunks(id: string): string | undefined {
  const norm = id.replace(/\\/g, "/");
  // Let lazy-loaded 5-year sample seed, regional tax packs, and FX split into on-demand chunks.
  if (
    norm.endsWith("/src/lib/finance/seed.ts") ||
    norm.includes("/src/lib/finance/tax/") ||
    norm.endsWith("/src/lib/finance/fx.ts")
  ) {
    return undefined;
  }
  if (norm.includes("/src/lib/finance/")) return "finance";
  if (!norm.includes("node_modules")) return undefined;
  if (norm.includes("/react-dom/") || norm.includes("/react/") || norm.includes("/scheduler/")) {
    return "vendor-react";
  }
  if (norm.includes("/@tanstack/")) return "vendor-tanstack";
  if (
    norm.includes("/@radix-ui/") ||
    norm.includes("/lucide-react/") ||
    norm.includes("/sonner/") ||
    norm.includes("/class-variance-authority/") ||
    norm.includes("/clsx/") ||
    norm.includes("/tailwind-merge/")
  ) {
    return "vendor-ui";
  }
  if (norm.includes("/date-fns/") || norm.includes("/zod/") || norm.includes("/zustand/")) {
    return "vendor-utils";
  }
  return "vendor";
}

const isTauriBuild = Boolean(
  process.env.TAURI_ENV_PLATFORM || process.env.TAURI_ENV_FAMILY || process.env.TAURI_PLATFORM,
);
const explicitBase = (process.env.PROWTEGE_BASE_PATH || "").trim();

export default defineConfig({
  root: projectRoot,
  clearScreen: false,
  base: explicitBase || (isTauriBuild ? "./" : "/"),
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**", "**/*.pdb", "**/target/**"],
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
    }),
    tailwindcss(),
    viteReact(),
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      checks: quietRolldownChecks(),
      output: {
        manualChunks: appManualChunks,
      },
      onLog(level, log, defaultHandler) {
        const code = String((log as { code?: string }).code ?? "");
        if (code === "PLUGIN_TIMINGS") return;
        defaultHandler(level, log);
      },
    },
  },
});
