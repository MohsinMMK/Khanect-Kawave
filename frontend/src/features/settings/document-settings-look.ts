/**
 * The shop's default document look (`appearance_default` on
 * `GET/PATCH /api/settings/documents`, docs/api.md): layout, accent, spacing
 * and what the paper shows. New invoices and quotes start with it; each
 * document freezes its own look when issued. A server without the field
 * sends none, and Settings then hides these rows.
 *
 * The allow-lists are the document screens' own
 * (`sales-documents/document-look.ts`), which repeat the server's; Settings
 * only adds the lower-case accent names its labels are keyed by.
 */

import {
  DOCUMENT_ACCENTS,
  DOCUMENT_LAYOUTS,
  DOCUMENT_SHOWS,
  DOCUMENT_SPACINGS,
} from "@/features/sales-documents/document-look"

export const DOCUMENT_LOOK_LAYOUTS = DOCUMENT_LAYOUTS
export type DocumentLookLayout = (typeof DOCUMENT_LOOK_LAYOUTS)[number]

export const DOCUMENT_LOOK_SPACINGS = DOCUMENT_SPACINGS
export type DocumentLookSpacing = (typeof DOCUMENT_LOOK_SPACINGS)[number]

type AccentName = Lowercase<(typeof DOCUMENT_ACCENTS)[number]["label"]>

/** Paper colours a document may print in: ink first, the shop's cyan second. */
export const DOCUMENT_LOOK_ACCENTS = DOCUMENT_ACCENTS.map((accent) => ({
  value: accent.value,
  name: accent.label.toLowerCase() as AccentName,
}))

export const DOCUMENT_LOOK_SHOWS = DOCUMENT_SHOWS
export type DocumentLookShow = (typeof DOCUMENT_LOOK_SHOWS)[number]

export type DocumentLook = {
  layout: DocumentLookLayout
  /** `#rrggbb`; one of the allow-list, or a saved value this screen keeps. */
  accent: string
  spacing: DocumentLookSpacing
} & Record<DocumentLookShow, boolean>

export const DEFAULT_DOCUMENT_LOOK: DocumentLook = {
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
  return typeof value === "string" && list.includes(value as T)
    ? (value as T)
    : fallback
}

/**
 * The look from a settings payload, or null when the server has none. An
 * unknown layout or spacing reads as the default; a well-formed accent
 * outside the list is kept, so saving other changes never alters it.
 */
export function readDocumentLook(raw: unknown): DocumentLook | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const base = DEFAULT_DOCUMENT_LOOK
  const accent =
    typeof value.accent === "string" && /^#[0-9a-f]{6}$/i.test(value.accent)
      ? value.accent.toLowerCase()
      : base.accent
  const look: DocumentLook = {
    layout: oneOf(DOCUMENT_LOOK_LAYOUTS, value.layout, base.layout),
    accent,
    spacing: oneOf(DOCUMENT_LOOK_SPACINGS, value.spacing, base.spacing),
    show_logo: base.show_logo,
    show_line_details: base.show_line_details,
    show_discount: base.show_discount,
    show_terms: base.show_terms,
  }
  for (const key of DOCUMENT_LOOK_SHOWS)
    if (typeof value[key] === "boolean") look[key] = value[key]
  return look
}

/** The look a settings payload carries (`appearance_default`), if any. */
export function settingsDocumentLook(settings: object): DocumentLook | null {
  return readDocumentLook(
    (settings as { appearance_default?: unknown }).appearance_default
  )
}

export function sameDocumentLook(
  one: DocumentLook | null,
  other: DocumentLook | null
): boolean {
  if (one === null || other === null) return one === other
  return (
    one.layout === other.layout &&
    one.accent === other.accent &&
    one.spacing === other.spacing &&
    DOCUMENT_LOOK_SHOWS.every((key) => one[key] === other[key])
  )
}
