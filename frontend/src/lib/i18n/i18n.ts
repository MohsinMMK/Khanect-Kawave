/* oxlint-disable react-refresh/only-export-components */
import { useCallback } from "react"

import type { AppearanceLanguage } from "@/lib/appearance"
import { useOptionalAppearance } from "@/lib/appearance-context"

import { consoleAr, consoleEn } from "./messages/console"
import { homeAr, homeEn } from "./messages/home"
import { permissionsAr, permissionsEn } from "./messages/permissions"
import { settingsAr, settingsEn } from "./messages/settings"
import { settingsDeviceAr, settingsDeviceEn } from "./messages/settings-device"
import {
  settingsProfileAr,
  settingsProfileEn,
} from "./messages/settings-profile"
import {
  settingsDocumentsAr,
  settingsDocumentsEn,
} from "./messages/settings-documents"
import { settingsShopAr, settingsShopEn } from "./messages/settings-shop"
import { settingsTeamAr, settingsTeamEn } from "./messages/settings-team"
import { shellAr, shellEn } from "./messages/shell"

/**
 * Interface text by language. English is the source: every Arabic catalog is
 * typed against its English keys, so a missing translation fails the build.
 * Screens not yet translated keep their English text in place.
 */
const MESSAGES = {
  en: {
    ...shellEn,
    ...settingsEn,
    ...settingsDeviceEn,
    ...settingsShopEn,
    ...settingsDocumentsEn,
    ...settingsTeamEn,
    ...settingsProfileEn,
    ...permissionsEn,
    ...homeEn,
    ...consoleEn,
  },
  ar: {
    ...shellAr,
    ...settingsAr,
    ...settingsDeviceAr,
    ...settingsShopAr,
    ...settingsDocumentsAr,
    ...settingsTeamAr,
    ...settingsProfileAr,
    ...permissionsAr,
    ...homeAr,
    ...consoleAr,
  },
} satisfies Record<AppearanceLanguage, Record<string, string>>

export type MessageKey = keyof (typeof MESSAGES)["en"]
export type MessageValues = Record<string, string | number>
export type Translate = (key: MessageKey, values?: MessageValues) => string

/** Fills `{name}` placeholders; unknown placeholders stay visible. */
export function translate(
  language: AppearanceLanguage,
  key: MessageKey,
  values?: MessageValues
): string {
  const template: string = MESSAGES[language][key] ?? MESSAGES.en[key]
  if (!values) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}

/** The person's interface language; English outside the appearance provider. */
export function useLanguage(): AppearanceLanguage {
  return useOptionalAppearance()?.preferences.language ?? "en"
}

/** Returns `t(key, values?)` for the current interface language. */
export function useT(): Translate {
  const language = useLanguage()
  return useCallback(
    (key: MessageKey, values?: MessageValues) =>
      translate(language, key, values),
    [language]
  )
}

/** Language choices, each named in its own language. */
export const LANGUAGE_OPTIONS: ReadonlyArray<{
  value: AppearanceLanguage
  label: string
}> = [
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
]
