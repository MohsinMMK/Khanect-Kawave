import type { Locator, Page } from "@playwright/test"

import { expect, test } from "../support/journey"

// Speed checks on the large fictional shop (docs/development.md, "Speed
// checks"). Each screen is timed from opening its address to showing real
// records, and each search from typing to showing the record searched for.
// The limits are several times what a developer laptop measures, so only a
// large slow-down fails.
const SCREEN_LIMIT = 5_000
const SEARCH_LIMIT = 5_000
// Searching sales by number is slow on a large shop (PERF-4). This limit only
// stops it getting much worse; when it is fixed, use SEARCH_LIMIT.
const KNOWN_SLOW_SEARCH_LIMIT = 12_000

/** A record in a register: every row carries an "Open …" button. */
function record(page: Page, name: RegExp = /^Open /): Locator {
  return page.getByRole("main").getByRole("button", { name }).first()
}

async function timed(
  what: string,
  limit: number,
  action: () => Promise<void>,
  usable: Locator
): Promise<void> {
  const started = Date.now()
  await action()
  await expect(usable, `${what} within ${limit} ms`).toBeVisible({
    timeout: limit,
  })
  const took = Date.now() - started
  console.log(`${what}: ${took} ms (limit ${limit} ms)`)
  test.info().annotations.push({ type: "speed", description: `${took} ms` })
}

interface Register {
  title: string
  path: string
  search: string
  term: string
  /** The record the search must bring up; it is not on the first page. */
  found: RegExp
  searchLimit: number
}

const registers: ReadonlyArray<Register> = [
  {
    title: "Items",
    path: "/catalog",
    search: "Search catalog",
    term: "LG-000777",
    found: /^Show the 1 model of /,
    searchLimit: SEARCH_LIMIT,
  },
  {
    title: "Customers",
    path: "/customers",
    search: "Search customers",
    term: "Aziz 2500",
    found: /^Open Amina Aziz 2500$/,
    searchLimit: SEARCH_LIMIT,
  },
  {
    title: "Documents",
    path: "/invoices",
    search: "Search invoices or customers",
    term: "KW-SI-00012345",
    found: /^Open KW-SI-00012345,/,
    searchLimit: KNOWN_SLOW_SEARCH_LIMIT,
  },
  {
    title: "Stock",
    path: "/stock-movements",
    search: "Search stock history",
    term: "LG-000777",
    found: /^Open .* 777, /,
    searchLimit: SEARCH_LIMIT,
  },
]

test.describe("the large shop stays quick to use @phone", () => {
  test("Sell opens ready for a sale", async ({ page }) => {
    const sale = page.getByRole("dialog", { name: "New sale" })
    await timed(
      "Sell opens",
      SCREEN_LIMIT,
      async () => {
        await page.goto("/sell")
      },
      sale.getByRole("status").filter({ hasText: "in stock" })
    )
    await expect(
      sale.getByRole("button", { name: "Continue to payment" })
    ).toBeDisabled()
  })

  for (const register of registers) {
    test(`${register.title} opens and finds a record`, async ({ page }) => {
      await timed(
        `${register.title} opens`,
        SCREEN_LIMIT,
        async () => {
          await page.goto(register.path)
        },
        record(page)
      )
      await page.getByRole("button", { name: register.search }).click()
      const box = page.getByRole("searchbox", { name: register.search })
      await timed(
        `${register.title} search`,
        register.searchLimit,
        async () => {
          await box.fill(register.term)
        },
        record(page, register.found)
      )
    })
  }
})
