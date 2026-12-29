import { expect, test } from "../support/journey"

const PAGES = [
  { path: "/", title: /Phone shop software/ },
  { path: "/privacy.html", title: /Privacy policy/ },
  { path: "/terms.html", title: /Terms of service/ },
]

test.describe("without JavaScript, as many crawlers read", () => {
  test.use({
    javaScriptEnabled: false,
    storageState: { cookies: [], origins: [] },
  })

  for (const { path, title } of PAGES) {
    test(`${path} is a complete page`, async ({ page }) => {
      await page.goto(path)
      await expect(page).toHaveTitle(title)
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(1)
      await expect(page.locator('meta[name="description"]')).toHaveCount(1)
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        "content",
        /^index, follow/
      )
    })
  }
})

test("the app's own page asks not to be listed", async ({ request }) => {
  const shell = await (await request.get("/app-shell.html")).text()
  expect(shell).toContain('<meta name="robots" content="noindex')
})

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test("the ready-made landing page becomes the live one", async ({ page }) => {
    await page.goto("/")
    await expect(page.locator("#prerendered")).toHaveCount(0)
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
    await expect(page).toHaveTitle(/Phone shop software/)
    await page.getByRole("link", { name: "Sign in" }).first().click()
    await expect(page).toHaveURL(/\/login/)
  })
})

// Notes whether the ready-made page is ever drawn, from the first frame on.
const WATCH_FOR_LANDING = `
  window.sawLanding = false
  const look = () => {
    const ready = document.getElementById("prerendered")
    if (ready && ready.getClientRects().length > 0) window.sawLanding = true
    requestAnimationFrame(look)
  }
  look()
`

test("staff opening the app never see the landing page", async ({ page }) => {
  await page.addInitScript(WATCH_FOR_LANDING)
  await page.goto("/")
  await expect(page).toHaveTitle("Khanect Kawave")
  await expect(page.locator("#prerendered")).toHaveCount(0)
  expect(await page.evaluate("window.sawLanding")).toBe(false)
})
