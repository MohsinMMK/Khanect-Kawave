import { translate, type MessageKey, type Translate } from "@/lib/i18n/i18n"
import { characterCount } from "@/lib/profile-api"
import type { DocumentSettingsPatch, ShopSettings } from "@/lib/types"

import {
  sameDocumentLook,
  settingsDocumentLook,
  type DocumentLook,
} from "./document-settings-look"

/** English wording when no interface translator is passed (tests, defaults). */
const englishT: Translate = (key, values) => translate("en", key, values)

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
  /** The shop's default document look; null on a server without it. */
  appearance_default: DocumentLook | null
}

/** The patch, with the default look when the server takes it. */
export type DocumentSettingsLookPatch = DocumentSettingsPatch & {
  appearance_default?: DocumentLook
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
    appearance_default: settingsDocumentLook(settings),
  }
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

const TEXT_LABELS: Record<DocumentTextField, MessageKey> = {
  invoice_default_notes: "settings.documents.field.invoiceNotes",
  quote_default_terms: "settings.documents.field.quoteTerms",
  payment_details_text: "settings.documents.field.paymentDetails",
  receipt_footer_text: "settings.documents.field.footer",
  return_policy_text: "settings.documents.field.returnPolicy",
}

export function documentTextError(
  field: DocumentTextField,
  value: string,
  t: Translate = englishT
): string | undefined {
  const limit = DOCUMENT_TEXT_LIMITS[field]
  const label = t(TEXT_LABELS[field])
  if (characterCount(value.trim()) > limit)
    return t("settings.documents.error.textTooLong", {
      label,
      limit: limit.toLocaleString(),
    })
  if (hasForbiddenControl(value))
    return t("settings.documents.error.textControl", { label })
  return undefined
}

export function quoteValidityError(
  value: string,
  t: Translate = englishT
): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!/^\d+$/.test(trimmed)) return t("settings.documents.error.validityWhole")
  const days = Number(trimmed)
  if (days < 1 || days > QUOTE_VALIDITY_MAX_DAYS)
    return t("settings.documents.error.validityRange", {
      max: QUOTE_VALIDITY_MAX_DAYS,
    })
  return undefined
}

/** Uppercase letters, digits and single hyphens; 1–12 characters. */
export function numberPrefixError(
  value: string,
  t: Translate = englishT
): string | undefined {
  const trimmed = value.trim().toUpperCase()
  if (!trimmed) return undefined
  if (trimmed.length > NUMBER_PREFIX_MAX_LENGTH)
    return t("settings.documents.error.prefixLength", {
      max: NUMBER_PREFIX_MAX_LENGTH,
    })
  if (!NUMBER_PREFIX_PATTERN.test(trimmed) || trimmed.includes("--"))
    return t("settings.documents.error.prefixPattern")
  return undefined
}

export function documentSettingsErrors(
  draft: DocumentSettingsDraft,
  t: Translate = englishT
): DocumentSettingsErrors {
  const errors: DocumentSettingsErrors = {}
  const validity = quoteValidityError(draft.quote_validity_days, t)
  if (validity) errors.quote_validity_days = validity
  for (const field of Object.keys(
    DOCUMENT_TEXT_LIMITS
  ) as DocumentTextField[]) {
    const error = documentTextError(field, draft[field], t)
    if (error) errors[field] = error
  }
  const invoicePrefix = numberPrefixError(draft.invoice_number_prefix, t)
  if (invoicePrefix) errors.invoice_number_prefix = invoicePrefix
  const quotePrefix = numberPrefixError(draft.quote_number_prefix, t)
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
): DocumentSettingsLookPatch {
  const patch: DocumentSettingsLookPatch = { expected_version: expectedVersion }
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
  // Sent whole, and only when the server keeps a look at all.
  const savedLook = settingsDocumentLook(saved)
  if (
    draft.appearance_default &&
    savedLook &&
    !sameDocumentLook(draft.appearance_default, savedLook)
  )
    patch.appearance_default = draft.appearance_default
  return patch
}

/**
 * Moves unsaved edits onto newer saved settings after a version conflict:
 * fields the person changed from `base` keep their edit; untouched fields
 * take the `latest` value, so saving again never reverts someone else's
 * change to a field this person did not edit.
 */
export function rebaseDocumentSettingsDraft(
  draft: DocumentSettingsDraft,
  base: DocumentSettingsDraft,
  latest: DocumentSettingsDraft
): DocumentSettingsDraft {
  const next = { ...draft }
  for (const key of Object.keys(draft) as (keyof DocumentSettingsDraft)[]) {
    const mine = draft[key]
    const before = base[key]
    const untouched =
      typeof mine === "string" && typeof before === "string"
        ? mine.trim() === before.trim()
        : key === "appearance_default"
          ? sameDocumentLook(
              mine as DocumentLook | null,
              before as DocumentLook | null
            )
          : mine === before
    if (untouched) Object.assign(next, { [key]: latest[key] })
  }
  return next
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
