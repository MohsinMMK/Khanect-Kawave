/* oxlint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useSyncExternalStore } from "react"

import {
  readAppearancePreferences,
  type AppearanceLanguage,
} from "@/lib/appearance"
import { useOptionalAppearance } from "@/lib/appearance-context"

import type { agentsEn } from "./messages/agents"
import type { aiEn } from "./messages/ai-en"
import type { calendarEn } from "./messages/calendar-en"
import { consoleAr, consoleEn } from "./messages/console"
import type { consolePagesEn } from "./messages/console-pages-en"
import type { dashboardEn } from "./messages/dashboard-en"
import { homeAr, homeEn } from "./messages/home"
import type { homePageEn } from "./messages/home-page-en"
import { onboardingAr, onboardingEn } from "./messages/onboarding"
import type { integrationsEn } from "./messages/integrations-en"
import type { onboardingArtEn } from "./messages/onboarding-art"
import type { onboardingTourEn } from "./messages/onboarding-tour"
import { settingsAr, settingsEn } from "./messages/settings"
import type { settingsPagesEn } from "./messages/settings-pages-en"
import { shellAr, shellEn } from "./messages/shell"
import { stepUpAr, stepUpEn } from "./messages/step-up"

/**
 * Interface text by language. English is the source: every Arabic catalog is
 * typed against its English keys, so a missing translation fails the build.
 * Screens not yet translated keep their English text in place.
 *
 * The shell's text ships with the first page in both languages, so the saved
 * language paints at once. Larger screen catalogs load with their route, in
 * the active language only (`loadMessages`).
 */
const CORE_MESSAGES = {
  en: {
    ...shellEn,
    ...settingsEn,
    ...stepUpEn,
    ...homeEn,
    ...onboardingEn,
    ...consoleEn,
  },
  ar: {
    ...shellAr,
    ...settingsAr,
    ...stepUpAr,
    ...homeAr,
    ...onboardingAr,
    ...consoleAr,
  },
} satisfies Record<AppearanceLanguage, Record<string, string>>

type LazyKey =
  | keyof typeof settingsPagesEn
  | keyof typeof consolePagesEn
  | keyof typeof calendarEn
  | keyof typeof homePageEn
  | keyof typeof dashboardEn
  | keyof typeof agentsEn
  | keyof typeof aiEn
  | keyof typeof integrationsEn
  | keyof typeof onboardingTourEn
  | keyof typeof onboardingArtEn

/** Both languages of one screen catalog carry every English key. */
type LazyCatalog<English> = Record<
  AppearanceLanguage,
  () => Promise<Record<keyof English, string>>
>

/** Screen catalogs that load on demand, one file per language. */
const LAZY_MESSAGES = {
  settings: {
    en: () =>
      import("./messages/settings-pages-en").then(
        (module) => module.settingsPagesEn
      ),
    ar: () =>
      import("./messages/settings-pages-ar").then(
        (module) => module.settingsPagesAr
      ),
  },
  console: {
    en: () =>
      import("./messages/console-pages-en").then(
        (module) => module.consolePagesEn
      ),
    ar: () =>
      import("./messages/console-pages-ar").then(
        (module) => module.consolePagesAr
      ),
  },
  calendar: {
    en: () =>
      import("./messages/calendar-en").then((module) => module.calendarEn),
    ar: () =>
      import("./messages/calendar-ar").then((module) => module.calendarAr),
  },
  home: {
    en: () =>
      import("./messages/home-page-en").then((module) => module.homePageEn),
    ar: () =>
      import("./messages/home-page-ar").then((module) => module.homePageAr),
  },
  dashboard: {
    en: () =>
      import("./messages/dashboard-en").then((module) => module.dashboardEn),
    ar: () =>
      import("./messages/dashboard-ar").then((module) => module.dashboardAr),
  },
  // Small enough to keep both languages in one file.
  agents: {
    en: () => import("./messages/agents").then((module) => module.agentsEn),
    ar: () => import("./messages/agents").then((module) => module.agentsAr),
  },
  ai: {
    en: () => import("./messages/ai-en").then((module) => module.aiEn),
    ar: () => import("./messages/ai-ar").then((module) => module.aiAr),
  },
  integrations: {
    en: () =>
      import("./messages/integrations-en").then(
        (module) => module.integrationsEn
      ),
    ar: () =>
      import("./messages/integrations-ar").then(
        (module) => module.integrationsAr
      ),
  },
  onboarding: {
    en: () =>
      import("./messages/onboarding-tour").then(
        (module) => module.onboardingTourEn
      ),
    ar: () =>
      import("./messages/onboarding-tour").then(
        (module) => module.onboardingTourAr
      ),
  },
  art: {
    en: () =>
      import("./messages/onboarding-art").then(
        (module) => module.onboardingArtEn
      ),
    ar: () =>
      import("./messages/onboarding-art").then(
        (module) => module.onboardingArtAr
      ),
  },
} satisfies {
  settings: LazyCatalog<typeof settingsPagesEn>
  console: LazyCatalog<typeof consolePagesEn>
  calendar: LazyCatalog<typeof calendarEn>
  home: LazyCatalog<typeof homePageEn>
  dashboard: LazyCatalog<typeof dashboardEn>
  agents: LazyCatalog<typeof agentsEn>
  ai: LazyCatalog<typeof aiEn>
  integrations: LazyCatalog<typeof integrationsEn>
  onboarding: LazyCatalog<typeof onboardingTourEn>
  art: LazyCatalog<typeof onboardingArtEn>
}

export type MessageKey = keyof (typeof CORE_MESSAGES)["en"] | LazyKey
export type MessageValues = Record<string, string | number>
export type Translate = (key: MessageKey, values?: MessageValues) => string
export type MessageCatalog = keyof typeof LAZY_MESSAGES

type Catalogs = Record<AppearanceLanguage, Partial<Record<MessageKey, string>>>

// Replaced, never mutated, when a catalog arrives so `useT` sees a new value.
let catalogs: Catalogs = CORE_MESSAGES
const requested = new Set<MessageCatalog>()
const loads = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()

/**
 * Loads one screen catalog, by default in the saved interface language. Route
 * loaders await it so the screen paints with its text. Once requested, a
 * language switch loads the catalog in the new language too (`useT`).
 */
export function loadMessages(
  catalog: MessageCatalog,
  language: AppearanceLanguage = readAppearancePreferences().preferences
    .language
): Promise<void> {
  requested.add(catalog)
  const id = `${catalog}:${language}`
  const existing = loads.get(id)
  if (existing) return existing
  const load = LAZY_MESSAGES[catalog][language]().then((messages) => {
    catalogs = {
      ...catalogs,
      [language]: { ...catalogs[language], ...messages },
    }
    for (const listener of listeners) listener()
  })
  loads.set(id, load)
  // A failed download is tried again on the next request.
  load.catch(() => loads.delete(id))
  return load
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function currentCatalogs() {
  return catalogs
}

function format(
  current: Catalogs,
  language: AppearanceLanguage,
  key: MessageKey,
  values?: MessageValues
): string {
  // While a catalog is still loading in a newly chosen language, the other
  // language's text stands in rather than a bare key.
  const template: string =
    current[language][key] ?? current.en[key] ?? current.ar[key] ?? key
  if (!values) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
}

/** Fills `{name}` placeholders; unknown placeholders stay visible. */
export function translate(
  language: AppearanceLanguage,
  key: MessageKey,
  values?: MessageValues
): string {
  return format(catalogs, language, key, values)
}

/** The person's interface language; English outside the appearance provider. */
export function useLanguage(): AppearanceLanguage {
  return useOptionalAppearance()?.preferences.language ?? "en"
}

/** Returns `t(key, values?)` for the current interface language. */
export function useT(): Translate {
  const language = useLanguage()
  const current = useSyncExternalStore(
    subscribe,
    currentCatalogs,
    currentCatalogs
  )
  useEffect(() => {
    for (const catalog of requested) {
      if (loads.has(`${catalog}:${language}`)) continue
      // The screen keeps the other language's text if this download fails.
      loadMessages(catalog, language).catch(() => undefined)
    }
  }, [language])
  return useCallback(
    (key: MessageKey, values?: MessageValues) =>
      format(current, language, key, values),
    [current, language]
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
