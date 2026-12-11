/**
 * The per-document look (`appearance`): layout, accent, spacing and what the
 * paper shows. It is saved on a draft and frozen when the invoice is posted
 * or the quote version is issued; documents without one keep the original
 * paper (template v1). The server validates the same allow-list; this reader
 * never lets an unknown value reach the stylesheet.
 */

export const DOCUMENT_LAYOUTS = ["classic", "split", "ledger"] as const
export type DocumentLayout = (typeof DOCUMENT_LAYOUTS)[number]

export const DOCUMENT_SPACINGS = ["roomy", "tight"] as const
export type DocumentSpacing = (typeof DOCUMENT_SPACINGS)[number]

/**
 * The accents a document may print in, the same list the server accepts.
 * Ink first; the shop's cyan second.
 */
export const DOCUMENT_ACCENTS = [
  { value: "#171717", label: "Ink" },
  { value: "#005f7a", label: "Cyan" },
  { value: "#2a6fdb", label: "Blue" },
  { value: "#1f8a5b", label: "Green" },
  { value: "#b03060", label: "Rose" },
] as const
export type DocumentAccent = (typeof DOCUMENT_ACCENTS)[number]["value"]

/** What the paper may show or leave out, each a switch on the look. */
export const DOCUMENT_SHOWS = [
  "show_logo",
  "show_line_details",
  "show_discount",
  "show_terms",
] as const
export type DocumentShow = (typeof DOCUMENT_SHOWS)[number]

export type DocumentAppearance = {
  layout: DocumentLayout
  accent: DocumentAccent
  spacing: DocumentSpacing
} & Record<DocumentShow, boolean>

export const DEFAULT_DOCUMENT_APPEARANCE: DocumentAppearance = {
  layout: "classic",
  accent: "#171717",
  spacing: "roomy",
  show_logo: true,
  show_line_details: true,
  show_discount: true,
  show_terms: true,
}

function oneOf<T extends string>(
  list: readonly T[],
  value: unknown,
  fallback: T
): T {
  return typeof value === "string" &&
    (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback
}

/**
 * A safe look from whatever the server sent: null when there is none (the
 * document keeps the original paper), otherwise every field checked against
 * the allow-list, with the default in place of anything unknown.
 */
export function readDocumentAppearance(
  raw: unknown
): DocumentAppearance | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>
  const base = DEFAULT_DOCUMENT_APPEARANCE
  const accent =
    typeof value.accent === "string" ? value.accent.toLowerCase() : null
  return {
    layout: oneOf(DOCUMENT_LAYOUTS, value.layout, base.layout),
    accent: oneOf(
      DOCUMENT_ACCENTS.map((item) => item.value),
      accent,
      base.accent
    ),
    spacing: oneOf(DOCUMENT_SPACINGS, value.spacing, base.spacing),
    show_logo: flag(value.show_logo, base.show_logo),
    show_line_details: flag(value.show_line_details, base.show_line_details),
    show_discount: flag(value.show_discount, base.show_discount),
    show_terms: flag(value.show_terms, base.show_terms),
  }
}

/**
 * The frozen look of an issued document or quote version. The server sends
 * it beside the snapshot (`appearance`) or inside it
 * (`render_document.appearance`); either is read, the outer one first.
 */
export function frozenDocumentAppearance(source: {
  appearance?: unknown
  render_document?: unknown
}): DocumentAppearance | null {
  const outer = readDocumentAppearance(source.appearance)
  if (outer) return outer
  const render = source.render_document
  if (render && typeof render === "object")
    return readDocumentAppearance(
      (render as { appearance?: unknown }).appearance
    )
  return null
}

/** The document title frozen with it ("Phones and setup"), if any. */
export function frozenDocumentTitle(source: {
  title?: unknown
  render_document?: unknown
}): string | null {
  const read = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null
  const outer = read(source.title)
  if (outer) return outer
  const render = source.render_document
  if (render && typeof render === "object")
    return read((render as { title?: unknown }).title)
  return null
}

/** Valid-for choices on a quote draft, in days from the shop date. */
export const QUOTE_VALID_FOR_DAYS = [14, 30, 45, 60] as const

/** `YYYY-MM-DD` plus whole days, on the calendar (no time zone shifts). */
export function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return next.toISOString().slice(0, 10)
}

/** Whole calendar days from `from` to `to` (both `YYYY-MM-DD`). */
export function calendarDaysBetween(from: string, to: string): number {
  const parse = (value: string) => {
    const [year, month, day] = value.split("-").map(Number)
    return Date.UTC(year, month - 1, day)
  }
  return Math.round((parse(to) - parse(from)) / 86_400_000)
}

/** The valid-for choice a draft's end date matches, or null for none. */
export function validForChoice(
  today: string,
  validUntil: string | null | undefined
): (typeof QUOTE_VALID_FOR_DAYS)[number] | null {
  if (!validUntil) return null
  const days = calendarDaysBetween(today, validUntil.slice(0, 10))
  return QUOTE_VALID_FOR_DAYS.find((choice) => choice === days) ?? null
}
