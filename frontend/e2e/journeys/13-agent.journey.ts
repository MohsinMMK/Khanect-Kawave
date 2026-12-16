import type { Page } from "@playwright/test"

import { expectAccessible, looks, useLook } from "../support/accessibility"
import { expect, journeyTag, test } from "../support/journey"

const AGENT = "Journey helper"

function sidebarLink(page: Page, name: string) {
  return page.locator("[data-sidebar]").getByRole("link", { name, exact: true })
}

/** The sample shop starts without an agent, and Ask waits for one. */
async function ensureAgent(page: Page): Promise<void> {
  const answer = await page.request.get("/api/agents")
  const { agents } = (await answer.json()) as {
    agents: ReadonlyArray<{ name: string }>
  }
  if (agents.some((agent) => agent.name === AGENT)) return
  await page.goto("/agents")
  await page
    .getByRole("main")
    .getByRole("button", { name: /Add agent|Create agent/ })
    .first()
    .click()
  const create = page.getByRole("dialog", { name: "Create agent" })
  await create.getByRole("textbox", { name: "Name" }).fill(AGENT)
  for (const next of ["what it does", "model", "what it reads"]) {
    await create.getByRole("button", { name: `Next: ${next}` }).click()
  }
  const sales = create.getByRole("checkbox", { name: /Sales/ })
  if (!(await sales.isChecked())) await sales.click()
  await create.getByRole("button", { name: "Next: how it writes" }).click()
  await create.getByRole("button", { name: "Create agent" }).click()
  await expect(create).toBeHidden()
}

test("the agent stays open beside the page and keeps its chat", async ({
  page,
}) => {
  await ensureAgent(page)
  await page.goto("/invoices")
  await sidebarLink(page, "Customers").click()
  await page.getByRole("button", { name: "Ask", exact: true }).click()
  const agent = page.getByRole("complementary", { name: AGENT })
  await expect(agent).toBeVisible()
  // The example chat is for development only.
  await expect(agent.getByRole("button", { name: /example/i })).toHaveCount(0)

  // A record opens beside the agent, never over it.
  await page.locator("[data-row-open]").first().click()
  await expect(page).toHaveURL(/customer=/)
  const box = agent.getByRole("textbox", { name: `Message ${AGENT}` })
  const text = `Who owes us money? ${journeyTag()}`
  await box.click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
  const log = agent.getByRole("log")
  await expect(log.getByText(text)).toBeVisible()
  await expect(log.getByText(/isn't connected yet/)).toBeVisible()

  // Unsent words wait for their chat while another one is open.
  await box.click()
  await page.keyboard.type("Half a thought")
  await agent.getByRole("button", { name: "New chat" }).click()
  await expect(box).not.toContainText("Half a thought")
  await agent
    .getByRole("button", { name: new RegExp(text.replace("?", "\\?")) })
    .click()
  await expect(box).toContainText("Half a thought")

  // It stays open on another page, with the same chat.
  await sidebarLink(page, "Invoices").click()
  await expect(page).toHaveURL(/\/invoices/)
  await expect(log.getByText(text)).toBeVisible()
})

test("browser Back asks before it drops a half-typed customer", async ({
  page,
}) => {
  // Moved to with a link: after a full load, Back leaves the whole app page.
  await page.goto("/invoices")
  await sidebarLink(page, "Customers").click()
  await expect(page).toHaveURL(/\/customers/)
  await page
    .getByRole("main")
    .getByRole("button", { name: "New", exact: true })
    .click()
  const add = page.getByRole("complementary", { name: "Add customer" })
  const name = add.getByRole("textbox", { name: "Name" })
  await name.fill("Half typed")
  await page.goBack()
  const ask = page.getByRole("alertdialog")
  await ask.getByRole("button", { name: "Keep editing" }).click()
  await expect(name).toHaveValue("Half typed")

  await page.goBack()
  await ask.getByRole("button", { name: /Discard/ }).click()
  await expect(add).toBeHidden()
})

// Reading only from here: nothing is sent.
for (const look of looks) {
  test(`accessibility of the agent: ${look.name}`, async ({ page }) => {
    await useLook(page, look)
    await ensureAgent(page)
    await page.goto("/customers")
    await page
      .getByRole("button", {
        name: look.language === "ar" ? "اسأل" : "Ask",
        exact: true,
      })
      .click()
    const box = page
      .locator('[data-docked-agent], [role="dialog"]')
      .getByRole("textbox")
      .first()
    await expect(box).toBeVisible()
    await page.waitForLoadState("networkidle")
    await expectAccessible(page)
    await box.click()
    await page.keyboard.type("/")
    await expect(page.getByRole("listbox")).toBeVisible()
    await expectAccessible(page)
  })
}
