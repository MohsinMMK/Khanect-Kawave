import { AxeBuilder } from "@axe-core/playwright"
import { expect, type Page } from "@playwright/test"

/** The target in DESIGN.md: WCAG 2.2 AA, which includes 2.0 and 2.1 A and AA. */
const WCAG_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]

// Mirrors APPEARANCE_STORAGE_KEY and DEFAULT_APPEARANCE_PREFERENCES in
// src/lib/appearance.ts. A saved value missing a field is thrown away by the
// app, so the whole shape is written.
const APPEARANCE_STORAGE_KEY = "khanect-appearance-v1"
const APPEARANCE_DEFAULTS = {
  theme: "system",
  language: "en",
  density: "comfortable",
  textSize: "default",
  motion: "reduce",
  sidebar: "expanded",
  weekStart: "sunday",
  dateFormat: "medium",
  clock: "24h",
  sidebarWidth: 20,
}

export type Look = {
  name: string
  language: "en" | "ar"
  theme: "light" | "dark"
  /** The open sidebar's dragged width in rem; 20 when left out. */
  sidebarWidth?: number
}

/** The looks every screen is checked in. Only the first also runs on a phone. */
export const looks: ReadonlyArray<Look> = [
  { name: "English, light @phone", language: "en", theme: "light" },
  { name: "English, dark", language: "en", theme: "dark" },
  { name: "Arabic, light", language: "ar", theme: "light" },
]

/**
 * Opens every later page in this look. Motion is reduced so a colour is never
 * measured halfway through a fade.
 */
export async function useLook(page: Page, look: Look): Promise<void> {
  const saved = JSON.stringify({
    ...APPEARANCE_DEFAULTS,
    language: look.language,
    theme: look.theme,
    ...(look.sidebarWidth === undefined
      ? {}
      : { sidebarWidth: look.sidebarWidth }),
  })
  // Passed as text: these files are checked without the browser's types.
  await page.addInitScript(
    `localStorage.setItem(${JSON.stringify(APPEARANCE_STORAGE_KEY)}, ${JSON.stringify(saved)})`
  )
  await page.emulateMedia({
    colorScheme: look.theme,
    reducedMotion: "reduce",
  })
}

type KnownException = {
  rule: string
  /** Matched against the element's markup and the checker's explanation. */
  where: RegExp
  why: string
}

/**
 * Findings that are known and deliberately left, each narrow and explained.
 * Anything not listed here fails the check.
 */
const KNOWN_EXCEPTIONS: ReadonlyArray<KnownException> = [
  {
    rule: "scrollable-region-focusable",
    where: /data-cal-scroll/,
    why: "The vendored calendar grid, kept close to upstream (status A11Y-1).",
  },
  {
    rule: "label-content-name-mismatch",
    where: /data-sidebar="menu-button"[^>]*data-size="account"/,
    why: "The initials in the shop and account pictures are a picture, not a label. The name and the line under it are in the button's name.",
  },
  {
    rule: "label-content-name-mismatch",
    where: /data-variant="avatar-trigger"/,
    why: "A person's initials stand in for their photo. The button is named for what it does.",
  },
  {
    rule: "aria-hidden-focus",
    where: /data-base-ui-focus-guard/,
    why: "Base UI puts these empty spans around an open list to catch Tab and send it back to the message box. They never keep the cursor, so there is nothing to read.",
  },
]

function isKnown(rule: string, text: string): boolean {
  return KNOWN_EXCEPTIONS.some(
    (known) => known.rule === rule && known.where.test(text)
  )
}

/**
 * Fails when the page as shown breaks a WCAG 2.2 AA rule the checker can
 * test by machine: names, roles, contrast, labels, landmarks and language.
 * It cannot judge wording, reading order by ear or keyboard comfort.
 */
export async function expectAccessible(page: Page): Promise<void> {
  const direction = await page.locator("html").getAttribute("dir")
  const result = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze()
  const problems = result.violations.flatMap((violation) =>
    violation.nodes
      .filter(
        (node) =>
          !isKnown(violation.id, `${node.html}\n${node.failureSummary ?? ""}`)
      )
      .map(
        (node) =>
          `${violation.id} (${violation.impact ?? "unknown"}): ${violation.help}\n` +
          `  at ${node.target.join(" ")}\n` +
          `  ${node.html.replaceAll(/\s+/g, " ").slice(0, 240)}\n` +
          `  ${(node.failureSummary ?? "").replaceAll("\n", "\n  ")}`
      )
  )
  expect(problems, `accessibility problems (${direction || "ltr"})`).toEqual([])
}
