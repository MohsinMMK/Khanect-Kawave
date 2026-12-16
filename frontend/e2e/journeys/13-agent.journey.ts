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

// This runtime has no AI (no key and no plan), so every question is refused
// with `ai_off` and nothing is saved. Answers are covered by the unit tests.
test("the agent stays open beside the page and says when AI is off", async ({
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
  await expect(log.getByText("AI is off for this shop")).toBeVisible()
  await expectAccessible(page)

  // The words stay in the box, ready to send once AI is on.
  await expect(box).toContainText(text)
  const answer = await page.request.get("/api/agent-chats")
  const { chats } = (await answer.json()) as {
    chats: ReadonlyArray<{ title: string }>
  }
  expect(chats.some(({ title }) => title.includes(text))).toBe(false)

  // It stays open on another page, with the same words.
  await sidebarLink(page, "Invoices").click()
  await expect(page).toHaveURL(/\/invoices/)
  await expect(box).toContainText(text)

  // The owner's way out is the AI settings page.
  await log.getByRole("button", { name: "Set up AI" }).click()
  await expect(page).toHaveURL(/\/settings\/ai/)
  const choices = page
    .getByRole("main")
    .getByRole("radiogroup", { name: "AI comes from" })
  await expect(choices.getByRole("radio", { name: /^Off/ })).toBeChecked()
  await expect(agent).toBeVisible()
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
