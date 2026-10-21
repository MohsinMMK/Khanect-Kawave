import type { DocumentTemplate } from "./render-document"
import type { AuthUser } from "./types"

export type DocumentPrintPreference = {
  template: DocumentTemplate
  paper: "a4" | "a5" | "thermal"
}
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">
const prefix = "kawave:document-print:v1:"

/** One preference per shop and staff member in this browser. */
export function documentPrintPreferenceScope(
  user: Pick<AuthUser, "id" | "current_business"> | null | undefined
): string | undefined {
  return user
    ? `${user.current_business?.business_id ?? "legacy-public"}:${user.id}`
    : undefined
}

/** Device-local choices only; never a persisted business policy or financial fact. */
export function readDocumentPrintPreference(
  storage: PreferenceStorage,
  scope: string
): DocumentPrintPreference | null {
  if (!scope) return null
  try {
    const raw = storage.getItem(prefix + encodeURIComponent(scope))
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<DocumentPrintPreference> | null
    if (
      !value ||
      (value.template !== "simple" && value.template !== "detailed") ||
      (value.paper !== "a4" &&
        value.paper !== "a5" &&
        value.paper !== "thermal")
    )
      return null
    return { template: value.template, paper: value.paper }
  } catch {
    return null
  }
}

export function saveDocumentPrintPreference(
  storage: PreferenceStorage,
  scope: string,
  preference: DocumentPrintPreference
): boolean {
  if (!scope) return false
  try {
    storage.setItem(
      prefix + encodeURIComponent(scope),
      JSON.stringify(preference)
    )
    return true
  } catch {
    return false
  }
}

export function readBrowserDocumentPrintPreference(scope: string) {
  try {
    return readDocumentPrintPreference(window.localStorage, scope)
  } catch {
    return null
  }
}
export function saveBrowserDocumentPrintPreference(
  scope: string,
  preference: DocumentPrintPreference
) {
  try {
    return saveDocumentPrintPreference(window.localStorage, scope, preference)
  } catch {
    return false
  }
}
