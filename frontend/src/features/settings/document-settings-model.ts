import type { DocumentSettingsPatch, ShopSettings } from "@/lib/types"

/**
 * Limits mirrored from `PATCH /api/settings/documents` (docs/api.md). The
 * server stays authoritative; these give the same answer before sending.
 */
export const DOCUMENT_TEXT_LIMITS = {
  invoice_default_notes: 2000,
  quote_default_terms: 4000,
  payment_details_text: 2000,
  receipt_footer_text: 500,
  return_policy_text: 2000,
} as const

export type DocumentTextField = keyof typeof DOCUMENT_TEXT_LIMITS

export const QUOTE_VALIDITY_MAX_DAYS = 365
export const NUMBER_PREFIX_PATTERN = /^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$/
export const NUMBER_PREFIX_MAX_LENGTH = 12
export const LOGO_MAX_BYTES = 256 * 1024
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
export type LogoMime = (typeof LOGO_TYPES)[number]

export type DocumentTemplateDefault = "simple" | "detailed"
export type DocumentPaperDefault = "a4" | "a5" | "thermal"

/** Editable form values; text stays as typed until it is sent. */
export type DocumentSettingsDraft = {
  quote_validity_days: string
  invoice_default_notes: string
  quote_default_terms: string
  payment_details_text: string
  receipt_footer_text: string
  return_policy_text: string
  receipt_shows_reference_notes: boolean
  invoice_number_prefix: string
  quote_number_prefix: string
  document_template_default: DocumentTemplateDefault
  document_paper_default: DocumentPaperDefault
}

export type DocumentSettingsErrors = Partial<
  Record<keyof DocumentSettingsDraft, string>
>

export function documentSettingsDraft(
  settings: ShopSettings
): DocumentSettingsDraft {
  return {
    quote_validity_days: settings.quote_validity_days?.toString() ?? "",
    invoice_default_notes: settings.invoice_default_notes ?? "",
    quote_default_terms: settings.quote_default_terms ?? "",
    payment_details_text: settings.payment_details_text ?? "",
    receipt_footer_text: settings.receipt_footer_text ?? "",
    return_policy_text: settings.return_policy_text ?? "",
    receipt_shows_reference_notes:
      settings.receipt_shows_reference_notes ?? false,
    invoice_number_prefix: settings.invoice_number_prefix ?? "",
    quote_number_prefix: settings.quote_number_prefix ?? "",
    document_template_default: settings.document_template_default ?? "detailed",
    document_paper_default: settings.document_paper_default ?? "a4",
  }
}

/** Unicode characters, as the server counts them (not UTF-16 units). */
export function characterCount(value: string): number {
  return Array.from(value).length
}

/** Line breaks and tabs are allowed; any other control character is not. */
function hasForbiddenControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (character === "\n" || character === "\r" || character === "\t") continue
    if (code <= 31 || code === 127 || (code >= 128 && code <= 159)) return true
  }
  return false
}

const TEXT_LABELS: Record<DocumentTextField, string> = {
  invoice_default_notes: "Default invoice notes",
  quote_default_terms: "Default quote terms",
  payment_details_text: "Payment details",
  receipt_footer_text: "Footer message",
  return_policy_text: "Return policy",
}

export function documentTextError(
  field: DocumentTextField,
  value: string
): string | undefined {
  const limit = DOCUMENT_TEXT_LIMITS[field]
  if (characterCount(value.trim()) > limit)
    return `${TEXT_LABELS[field]} must be ${limit.toLocaleString()} characters or fewer.`
  if (hasForbiddenControl(value))
    return `${TEXT_LABELS[field]} can contain line breaks and tabs but no other control characters.`
  return undefined
}

export function quoteValidityError(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!/^\d+$/.test(trimmed))
    return "Quote validity must be a whole number of days."
  const days = Number(trimmed)
  if (days < 1 || days > QUOTE_VALIDITY_MAX_DAYS)
    return `Quote validity must be between 1 and ${QUOTE_VALIDITY_MAX_DAYS} days.`
  return undefined
}

/** Uppercase letters, digits and single hyphens; 1–12 characters. */
export function numberPrefixError(value: string): string | undefined {
  const trimmed = value.trim().toUpperCase()
  if (!trimmed) return undefined
  if (trimmed.length > NUMBER_PREFIX_MAX_LENGTH)
    return `Use at most ${NUMBER_PREFIX_MAX_LENGTH} characters.`
  if (!NUMBER_PREFIX_PATTERN.test(trimmed) || trimmed.includes("--"))
    return "Use letters A–Z, digits and single hyphens, starting and ending with a letter or digit."
  return undefined
}

export function documentSettingsErrors(
  draft: DocumentSettingsDraft
): DocumentSettingsErrors {
  const errors: DocumentSettingsErrors = {}
  const validity = quoteValidityError(draft.quote_validity_days)
  if (validity) errors.quote_validity_days = validity
  for (const field of Object.keys(
    DOCUMENT_TEXT_LIMITS
  ) as DocumentTextField[]) {
    const error = documentTextError(field, draft[field])
    if (error) errors[field] = error
  }
  const invoicePrefix = numberPrefixError(draft.invoice_number_prefix)
  if (invoicePrefix) errors.invoice_number_prefix = invoicePrefix
  const quotePrefix = numberPrefixError(draft.quote_number_prefix)
  if (quotePrefix) errors.quote_number_prefix = quotePrefix
  return errors
}

/** The value the server will store for a nullable text field. */
function normalizedText(value: string): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/**
 * Only the fields that differ from `saved`, plus `expected_version`.
 * Blank text clears a field (`null`); prefixes are sent uppercase.
 */
export function documentSettingsPatch(
  draft: DocumentSettingsDraft,
  saved: ShopSettings,
  expectedVersion: number
): DocumentSettingsPatch {
  const patch: DocumentSettingsPatch = { expected_version: expectedVersion }
  const days = draft.quote_validity_days.trim()
  const nextDays = days ? Number(days) : null
  if (nextDays !== (saved.quote_validity_days ?? null))
    patch.quote_validity_days = nextDays
  for (const field of Object.keys(
    DOCUMENT_TEXT_LIMITS
  ) as DocumentTextField[]) {
    const next = normalizedText(draft[field])
    if (next !== (saved[field] ?? null)) patch[field] = next
  }
  if (
    draft.receipt_shows_reference_notes !==
    (saved.receipt_shows_reference_notes ?? false)
  )
    patch.receipt_shows_reference_notes = draft.receipt_shows_reference_notes
  for (const field of [
    "invoice_number_prefix",
    "quote_number_prefix",
  ] as const) {
    const next = normalizedText(draft[field].toUpperCase())
    if (next !== (saved[field] ?? null)) patch[field] = next
  }
  if (
    draft.document_template_default !==
    (saved.document_template_default ?? "detailed")
  )
    patch.document_template_default = draft.document_template_default
  if (draft.document_paper_default !== (saved.document_paper_default ?? "a4"))
    patch.document_paper_default = draft.document_paper_default
  return patch
}

/** Number of changed fields in a patch (ignoring the version). */
export function patchFieldCount(patch: DocumentSettingsPatch): number {
  return Object.keys(patch).filter((key) => key !== "expected_version").length
}

/**
 * An illustrative number for the chosen prefix. The sequence digit counts
 * follow the server (8 for invoices, 6 for quotations); the actual next
 * sequence is not known here, so callers label this as an example.
 */
export function exampleDocumentNumber(
  kind: "invoice" | "quote",
  prefix: string
): string {
  const normalized = prefix.trim().toUpperCase()
  if (kind === "invoice")
    return `${normalized || "KW-SI"}-${"42".padStart(8, "0")}`
  return `${normalized || "QT"}-${"42".padStart(6, "0")}`
}

/** Client-side pre-check before reading a chosen logo file. */
export function logoFileError(file: {
  type: string
  size: number
}): string | undefined {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type))
    return "Choose a PNG, JPEG or WebP image. SVG and other formats are not accepted."
  if (file.size > LOGO_MAX_BYTES)
    return `The logo must be 256 KB or smaller (this file is ${Math.ceil(file.size / 1024).toLocaleString()} KB).`
  if (file.size === 0) return "The chosen file is empty."
  return undefined
}

/** Base64 of a file without a `data:` prefix. */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk)
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  return btoa(binary)
}
