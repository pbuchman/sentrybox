import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command:
        "SENTRYBOX_DEV_API_TARGET= VITE_SENTRYBOX_FIXTURES=0 VITE_SENTRYBOX_ALLOW_MUTATIONS=1 pnpm dev",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: false,
    },
    {
      // Vite 8.4 keys its process lock by mode, not by port.
      command:
        "SENTRYBOX_DEV_API_TARGET=http://127.0.0.1:1 VITE_SENTRYBOX_FIXTURES=1 pnpm dev --mode e2e-fixtures --port 4174",
      url: "http://127.0.0.1:4174",
      reuseExistingServer: false,
    },
  ],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "webkit",
      testMatch: ["login.spec.ts", "session-origin.spec.ts"],
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
