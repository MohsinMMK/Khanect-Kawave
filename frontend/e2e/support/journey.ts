import { expect, test as base, type Locator, type Page } from "@playwright/test"

/**
 * The journey `test`. Every journey also fails when the page throws, logs an
 * error, or the API answers with a server error, even if the screen looked
 * right.
 */
export const test = base.extend<{ pageProblems: string[] }>({
  pageProblems: [
    async ({ page }, use) => {
      const problems: string[] = []
      page.on("pageerror", (error) => {
        problems.push(`page error: ${error.message}`)
      })
      page.on("console", (message) => {
        if (message.type() !== "error") return
        // The browser logs every non-2xx answer; real server errors are
        // caught from the response below, with their address.
        if (message.text().startsWith("Failed to load resource")) return
        problems.push(`console error: ${message.text()}`)
      })
      page.on("response", (response) => {
        if (response.status() < 500) return
        problems.push(`server error ${response.status()}: ${response.url()}`)
      })
      await use(problems)
      expect(problems, "problems the page reported").toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** A short tag so names a journey creates never collide with earlier ones. */
export function journeyTag(): string {
  return Date.now().toString(36).toUpperCase()
}

/** Types into a search picker and chooses the matching entry. */
export async function choose(
  page: Page,
  picker: Locator,
  search: string,
  option: string | RegExp = search
): Promise<void> {
  await picker.click()
  await picker.fill(search)
  await page.getByRole("option", { name: option }).first().click()
}

/** Reads the first amount such as `1,500.00` out of a piece of text. */
export function readAmount(text: string): number {
  const match = /(\d[\d,]*\.\d{2})/.exec(text)
  if (!match) throw new Error(`No amount in "${text}".`)
  return Number(match[1].replaceAll(",", ""))
}
