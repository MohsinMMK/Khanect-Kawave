import { createContext, useContext } from "react"

import type { SettingsSection } from "./settings-model"

/**
 * Opens the Settings dialog over the current page at a section, keeping the
 * page (for example an unsaved editor) mounted underneath. Provided by the
 * app shell; absent outside it, where callers fall back to `/settings`.
 */
export const SettingsDialogContext = createContext<
  ((section: SettingsSection) => void) | null
>(null)

export function useOpenSettingsDialog() {
  return useContext(SettingsDialogContext)
}
