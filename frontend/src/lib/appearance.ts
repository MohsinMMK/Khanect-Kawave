export type AppearanceTheme = "light" | "dark" | "system"
/** Interface language; Arabic also sets the layout right-to-left. */
export type AppearanceLanguage = "en" | "ar"
export type AppearanceDensity = "comfortable" | "compact"
export type AppearanceTextSize = "default" | "larger"
export type AppearanceMotion = "system" | "reduce"
export type AppearanceSidebar = "expanded" | "collapsed"

export type AppearancePreferences = {
  theme: AppearanceTheme
  language: AppearanceLanguage
  density: AppearanceDensity
  textSize: AppearanceTextSize
  motion: AppearanceMotion
  sidebar: AppearanceSidebar
}

export const APPEARANCE_STORAGE_KEY = "khanect-appearance-v1"

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  theme: "system",
  language: "en",
  density: "comfortable",
  textSize: "default",
  motion: "system",
  sidebar: "expanded",
}

const THEME_VALUES: AppearanceTheme[] = ["light", "dark", "system"]
const LANGUAGE_VALUES: AppearanceLanguage[] = ["en", "ar"]
const DENSITY_VALUES: AppearanceDensity[] = ["comfortable", "compact"]
const TEXT_SIZE_VALUES: AppearanceTextSize[] = ["default", "larger"]
const MOTION_VALUES: AppearanceMotion[] = ["system", "reduce"]
const SIDEBAR_VALUES: AppearanceSidebar[] = ["expanded", "collapsed"]

function includesValue<T extends string>(
  values: T[],
  value: unknown
): value is T {
  return typeof value === "string" && values.includes(value as T)
}

export function isAppearancePreferences(
  value: unknown
): value is AppearancePreferences {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false
  }

  const candidate = value as Record<string, unknown>
  return (
    includesValue(THEME_VALUES, candidate.theme) &&
    includesValue(LANGUAGE_VALUES, candidate.language) &&
    includesValue(DENSITY_VALUES, candidate.density) &&
    includesValue(TEXT_SIZE_VALUES, candidate.textSize) &&
    includesValue(MOTION_VALUES, candidate.motion) &&
    includesValue(SIDEBAR_VALUES, candidate.sidebar)
  )
}

/** The layout direction a language reads in. */
export function directionForLanguage(
  language: AppearanceLanguage
): "ltr" | "rtl" {
  return language === "ar" ? "rtl" : "ltr"
}

/**
 * Saved preferences from before the language choice carried a separate
 * direction. Direction now follows the language, so they start in English.
 */
function upgradeStoredPreferences(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value
  }
  const candidate = value as Record<string, unknown>
  if ("language" in candidate || !("direction" in candidate)) return value
  const upgraded: Record<string, unknown> = {
    ...candidate,
    language: DEFAULT_APPEARANCE_PREFERENCES.language,
  }
  delete upgraded.direction
  return upgraded
}

export type AppearanceReadResult = {
  preferences: AppearancePreferences
  storageAvailable: boolean
}

export function readAppearancePreferences(
  storage?: Pick<Storage, "getItem">
): AppearanceReadResult {
  if (typeof window === "undefined" && !storage) {
    return {
      preferences: DEFAULT_APPEARANCE_PREFERENCES,
      storageAvailable: false,
    }
  }

  try {
    const target = storage ?? window.localStorage
    const stored = target.getItem(APPEARANCE_STORAGE_KEY)

    if (stored !== null) {
      try {
        const parsed = upgradeStoredPreferences(JSON.parse(stored))
        return {
          preferences: isAppearancePreferences(parsed)
            ? parsed
            : DEFAULT_APPEARANCE_PREFERENCES,
          storageAvailable: true,
        }
      } catch {
        return {
          preferences: DEFAULT_APPEARANCE_PREFERENCES,
          storageAvailable: true,
        }
      }
    }

    const legacyTheme = target.getItem("theme")
    return {
      preferences: {
        ...DEFAULT_APPEARANCE_PREFERENCES,
        theme: includesValue(THEME_VALUES, legacyTheme)
          ? legacyTheme
          : DEFAULT_APPEARANCE_PREFERENCES.theme,
      },
      storageAvailable: true,
    }
  } catch {
    return {
      preferences: DEFAULT_APPEARANCE_PREFERENCES,
      storageAvailable: false,
    }
  }
}

export function writeAppearancePreferences(
  preferences: AppearancePreferences,
  storage?: Pick<Storage, "setItem">
): boolean {
  try {
    const target = storage ?? window.localStorage
    target.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(preferences))
    return true
  } catch {
    return false
  }
}
