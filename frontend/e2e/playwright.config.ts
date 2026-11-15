import { defineConfig, devices } from "@playwright/test"

// Journeys run only against the disposable runtime `scripts/e2e-local.sh`
// starts. They are named `*.journey.ts` so the unit-test runner never picks
// them up.
const baseURL = process.env.E2E_BASE_URL
if (baseURL !== "http://127.0.0.1:15200") {
  throw new Error(
    "Journeys run only against the isolated runtime. Use scripts/e2e-local.sh."
  )
}

const chrome = process.env.E2E_CHROME
const launchOptions = chrome ? { executablePath: chrome } : {}
const signedIn = "e2e/.auth/owner.json"
// One kind of check runs at a time, and `scripts/e2e-local.sh` chooses it:
// `E2E_LOOKS=1` the screen appearance checks, on the sample shop before any
// journey posts into it; `E2E_SPEED=1` the speed checks, after the runtime has
// moved over to the large fictional shop; otherwise the journeys.
const kind =
  process.env.E2E_LOOKS === "1"
    ? "looks"
    : process.env.E2E_SPEED === "1"
      ? "speed"
      : "journey"

export default defineConfig({
  testDir: ".",
  testMatch: `**/*.${kind}.ts`,
  // Saved pictures: e2e/looks/pictures/<desktop|phone>/<light|dark>/<screen>.png
  snapshotPathTemplate: "{testDir}/looks/pictures/{projectName}/{arg}{ext}",
  outputDir: "../node_modules/.e2e/results",
  // One shop database is shared, and journeys post real documents into it.
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      // One picture dot per screen dot, so phone pictures stay small.
      scale: "css",
      // Room for a few dots of font smoothing, not for a moved control.
      maxDiffPixels: 60,
    },
  },
  reporter: [["list"]],
  use: {
    baseURL,
    launchOptions,
    locale: "en-GB",
    timezoneId: "Asia/Qatar",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /support\/sign-in\.setup\.ts$/ },
    {
      name: "desktop",
      dependencies: ["setup"],
      use: {
        viewport: { width: 1440, height: 900 },
        storageState: signedIn,
      },
    },
    {
      name: "phone",
      dependencies: ["setup"],
      // Reading and moving around only; documents are posted once, on desktop.
      grep: /@phone/,
      use: {
        ...devices["Pixel 7"],
        storageState: signedIn,
      },
    },
  ],
})
