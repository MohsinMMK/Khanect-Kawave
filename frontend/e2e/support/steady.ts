import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, type Page, type Route } from "@playwright/test"

// The sample shop is made afresh on the day of each run, so every date on
// screen would move from one day to the next and no picture would ever match.
// Here the browser's clock is pinned to one day, and dates in what the API
// answers are moved by the same distance, so "today" is always the pinned day
// and a sale posted three days ago is always three days before it.
const ZONE = "Asia/Qatar"
const PINNED_DAY = "2026-01-15"
const PINNED_MONTH_START = "2026-01-01"
const PINNED_MONTH_END = "2026-01-31"
/** Every record shows as made at 09:00 on its day; the clock reads 09:30. */
const PINNED_RECORD_TIME = "T06:00:00Z"
const PINNED_NOW = `${PINNED_DAY}T06:30:00Z`
const DAY_MS = 86_400_000

const DAY = /^\d{4}-\d{2}-\d{2}$/
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

function dayIn(instant: Date): string {
  // en-CA writes a date as 2026-01-15.
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(instant)
}

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)
}

function dayText(number: number): string {
  return new Date(number * DAY_MS).toISOString().slice(0, 10)
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

function pinner(today: string): (value: Json) => Json {
  const month = today.slice(0, 7)
  const monthStart = `${month}-01`
  const [year, monthNumber] = month.split("-").map(Number) as [number, number]
  const monthEnd = dayText(
    Math.round(Date.UTC(year, monthNumber, 1) / DAY_MS) - 1
  )
  const distance = dayNumber(PINNED_DAY) - dayNumber(today)
  const moved = (day: string): string => dayText(dayNumber(day) + distance)

  const pinText = (text: string, key: string): string => {
    if (DAY.test(text)) {
      // The sample period runs over the month of the run.
      if (key === "starts_on" && text === monthStart) return PINNED_MONTH_START
      if (key === "ends_on" && text === monthEnd) return PINNED_MONTH_END
      return moved(text)
    }
    if (INSTANT.test(text)) {
      return moved(dayIn(new Date(text))) + PINNED_RECORD_TIME
    }
    // The sample period is named after the month of the run.
    return text.replaceAll(`Demo ${month}`, "Demo 2026-01")
  }

  const pin = (value: Json, key = ""): Json => {
    if (typeof value === "string") return pinText(value, key)
    if (Array.isArray(value)) return value.map((item) => pin(item, key))
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([name, item]) => [name, pin(item, name)])
      )
    }
    return value
  }
  return pin
}

type Row = { [key: string]: Json }

function text(row: Row, key: string): string {
  const value = row[key]
  return typeof value === "string" ? value : ""
}

// The sample rows of these two lists are all made in the same instant, so
// the server falls back on their ids, which are random and differ in every
// fresh shop. Here rows the server could not tell apart get a steady order;
// rows it did order keep their places.
const bySku = (a: Row, b: Row): number =>
  text(a, "sku").localeCompare(text(b, "sku"))

/** `list` names where the rows are; "" when the answer is the rows. */
const steadyOrders: ReadonlyArray<
  readonly [path: string, list: string, order: (a: Row, b: Row) => number]
> = [
  ["/api/devices", "", bySku],
  ["/api/devices/page", "items", bySku],
  [
    "/api/inventory/stock-movements",
    "rows",
    (a, b) =>
      text(b, "occurred_at").localeCompare(text(a, "occurred_at")) ||
      bySku(a, b) ||
      text(a, "event_kind").localeCompare(text(b, "event_kind")) ||
      text(a, "document_number").localeCompare(text(b, "document_number")) ||
      text(a, "quantity").localeCompare(text(b, "quantity")),
  ],
]

function steadyOrder(url: string, answer: Json): Json {
  const path = new URL(url).pathname
  const found = steadyOrders.find(([ordered]) => ordered === path)
  if (!found || answer === null || typeof answer !== "object") return answer
  const [, list, order] = found
  if (Array.isArray(answer)) {
    return list === "" ? (answer as Row[]).toSorted(order) : answer
  }
  const rows = answer[list]
  if (!Array.isArray(rows)) return answer
  return { ...answer, [list]: (rows as Row[]).toSorted(order) }
}

/** Every way the real day could be written with its year on a screen. */
function realDayTexts(now: Date): string[] {
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...options }).format(now)
  const day = part({ day: "numeric" })
  const year = part({ year: "numeric" })
  const twoDigit = part({ day: "2-digit", month: "2-digit", year: "numeric" })
  return [
    dayIn(now),
    twoDigit,
    ...(["short", "long"] as const).flatMap((width) => {
      const month = part({ month: width })
      return [
        `${day} ${month} ${year}`,
        `${month} ${day}, ${year}`,
        `${month} ${year}`,
      ]
    }),
  ]
}

/**
 * Pins the day for every later page. Call before opening a page.
 * Reading only: answers are changed on their way to the screen, nothing is
 * sent differently and nothing in the shop changes.
 */
export async function pinTheDay(page: Page): Promise<void> {
  const pin = pinner(dayIn(new Date()))
  await page.clock.setFixedTime(new Date(PINNED_NOW))
  await page.route("**/api/**", async (route) => {
    try {
      await answerPinned(route, pin)
    } catch (error) {
      // A request still on its way when the check ends has no page to go to.
      if (!page.isClosed()) throw error
    }
  })
}

async function answerPinned(
  route: Route,
  pin: (value: Json) => Json
): Promise<void> {
  {
    const response = await route.fetch()
    const type = response.headers()["content-type"] ?? ""
    if (!type.includes("application/json")) {
      await route.fulfill({ response })
      return
    }
    const body = await response.text()
    if (body === "") {
      await route.fulfill({ response })
      return
    }
    await route.fulfill({
      response,
      body: JSON.stringify(
        pin(steadyOrder(route.request().url(), JSON.parse(body) as Json))
      ),
    })
  }
}

/**
 * Fails when the real day is showing: a date reached the screen without
 * passing through `pinTheDay`, and the picture would change tomorrow.
 */
export async function expectNoRealDay(page: Page): Promise<void> {
  // The day the legal text last changed is part of that text, not a clock.
  const shown = (await page.locator("body").innerText()).replace(
    /^Last updated.*$/m,
    ""
  )
  const leaked = realDayTexts(new Date()).filter((text) => shown.includes(text))
  expect(leaked, "the real day is showing on a pictured screen").toEqual([])
}

/** The no-scrollbar rules every looks picture is laid out with. */
export const steadyStylePath = fileURLToPath(
  new URL("../looks/steady.css", import.meta.url)
)

/**
 * Lays every later page out without scrollbars from its first frame
 * (steady.css). Call before opening a page.
 *
 * Giving the rules only when the picture is taken is too late: a layout
 * measured once when the page opens keeps what it measured. The Sell page
 * turns its cart's 22rem into a share of the split at that moment, so a
 * classic scrollbar's 11px at load left the divider about 5px out of place in
 * the picture taken after the scrollbar was gone.
 */
export async function layOutWithoutScrollbars(page: Page): Promise<void> {
  const rules = JSON.stringify(readFileSync(steadyStylePath, "utf8"))
  // Before the first frame <html> may not exist yet; then it is awaited.
  await page.addInitScript(`
    const add = () => {
      const style = document.createElement("style")
      style.textContent = ${rules}
      document.documentElement.append(style)
    }
    if (document.documentElement) add()
    else
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return
        observer.disconnect()
        add()
      }).observe(document, { childList: true })
  `)
}
