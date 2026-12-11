import type { ClockFormat, DateFormat } from "./shop-time"

export type AppearanceTheme = "light" | "dark" | "system"
/** Interface language; Arabic also sets the layout right-to-left. */
export type AppearanceLanguage = "en" | "ar"
export type AppearanceDensity = "comfortable" | "compact"
export type AppearanceTextSize = "default" | "larger"
export type AppearanceMotion = "system" | "reduce"
export type AppearanceSidebar = "expanded" | "collapsed"
/** How Sell shows items: cards in a grid, or short rows (4 Dec 2026). */
export type AppearanceSellView = "gallery" | "list"
/**
 * The colour of the one primary action, links and the active marker (owner
 * decision, 12 Dec 2026): a named token set in index.css; cyan is the
 * default and has no set of its own.
 */
export type AppearanceAccent =
  | "cyan"
  | "blue"
  | "violet"
  | "green"
  | "orange"
  | "rose"
/** First column of every date picker. */
export type AppearanceWeekStart = "sunday" | "saturday" | "monday"

export type AppearancePreferences = {
  theme: AppearanceTheme
  accent: AppearanceAccent
  language: AppearanceLanguage
  density: AppearanceDensity
  textSize: AppearanceTextSize
  motion: AppearanceMotion
  sidebar: AppearanceSidebar
  weekStart: AppearanceWeekStart
  dateFormat: DateFormat
  clock: ClockFormat
  /** The open desktop sidebar's width in rem, rail included (dragged). */
  sidebarWidth: number
  sellView: AppearanceSellView
}

export const APPEARANCE_STORAGE_KEY = "khanect-appearance-v1"

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  theme: "system",
  accent: "cyan",
  language: "en",
  density: "comfortable",
  textSize: "default",
  motion: "system",
  sidebar: "expanded",
  weekStart: "sunday",
  dateFormat: "medium",
  clock: "24h",
  sidebarWidth: 20,
  sellView: "gallery",
}

/** The range the desktop sidebar can be dragged to, in rem. */
export const SIDEBAR_WIDTH_MIN = 18
export const SIDEBAR_WIDTH_MAX = 30

/** A width inside the drag range, on a quarter-rem step. */
export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value))
    return DEFAULT_APPEARANCE_PREFERENCES.sidebarWidth
  const stepped = Math.round(value * 4) / 4
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, stepped))
}

const THEME_VALUES: AppearanceTheme[] = ["light", "dark", "system"]
export const ACCENT_VALUES: readonly AppearanceAccent[] = [
  "cyan",
  "blue",
  "violet",
  "green",
  "orange",
  "rose",
]
const LANGUAGE_VALUES: AppearanceLanguage[] = ["en", "ar"]
const DENSITY_VALUES: AppearanceDensity[] = ["comfortable", "compact"]
const TEXT_SIZE_VALUES: AppearanceTextSize[] = ["default", "larger"]
const MOTION_VALUES: AppearanceMotion[] = ["system", "reduce"]
const SIDEBAR_VALUES: AppearanceSidebar[] = ["expanded", "collapsed"]
const SELL_VIEW_VALUES: AppearanceSellView[] = ["gallery", "list"]
const WEEK_START_VALUES: AppearanceWeekStart[] = [
  "sunday",
  "saturday",
  "monday",
]
const DATE_FORMAT_VALUES: DateFormat[] = ["medium", "dmy", "iso"]
const CLOCK_VALUES: ClockFormat[] = ["24h", "12h"]

/** `weekStartsOn` for the date picker: 0 Sunday, 1 Monday, 6 Saturday. */
export function weekStartsOnFor(weekStart: AppearanceWeekStart): 0 | 1 | 6 {
  if (weekStart === "monday") return 1
  if (weekStart === "saturday") return 6
  return 0
}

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
    includesValue([...ACCENT_VALUES], candidate.accent) &&
    includesValue(LANGUAGE_VALUES, candidate.language) &&
    includesValue(DENSITY_VALUES, candidate.density) &&
    includesValue(TEXT_SIZE_VALUES, candidate.textSize) &&
    includesValue(MOTION_VALUES, candidate.motion) &&
    includesValue(SIDEBAR_VALUES, candidate.sidebar) &&
    includesValue(WEEK_START_VALUES, candidate.weekStart) &&
    includesValue(DATE_FORMAT_VALUES, candidate.dateFormat) &&
    includesValue(CLOCK_VALUES, candidate.clock) &&
    includesValue(SELL_VIEW_VALUES, candidate.sellView) &&
    typeof candidate.sidebarWidth === "number" &&
    candidate.sidebarWidth === clampSidebarWidth(candidate.sidebarWidth)
  )
}

/** The layout direction a language reads in. */
export function directionForLanguage(
  language: AppearanceLanguage
): "ltr" | "rtl" {
  return language === "ar" ? "rtl" : "ltr"
}

/**
 * Upgrades preferences saved by an earlier version:
 * - before the language choice they carried a separate direction; direction
 *   now follows the language, so they start in English;
 * - before the date preferences they had no week start, date format or
 *   clock; those start at the defaults;
 * - before the draggable sidebar they had no width; it starts at the
 *   default, and a saved width outside the range is brought inside it;
 * - before Sell's List view they had no Sell view; it starts as Gallery;
 * - before accents they had no accent, and an accent this version doesn't
 *   know (a newer tab's) must not wipe the rest: either becomes cyan.
 */
export function upgradeStoredPreferences(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value
  }
  const upgraded: Record<string, unknown> = { ...value }
  if (!("language" in upgraded) && "direction" in upgraded) {
    upgraded.language = DEFAULT_APPEARANCE_PREFERENCES.language
    delete upgraded.direction
  }
  for (const key of ["weekStart", "dateFormat", "clock", "sellView"] as const) {
    if (!(key in upgraded)) upgraded[key] = DEFAULT_APPEARANCE_PREFERENCES[key]
  }
  if (!includesValue([...ACCENT_VALUES], upgraded.accent)) {
    upgraded.accent = DEFAULT_APPEARANCE_PREFERENCES.accent
  }
  upgraded.sidebarWidth =
    typeof upgraded.sidebarWidth === "number"
      ? clampSidebarWidth(upgraded.sidebarWidth)
      : DEFAULT_APPEARANCE_PREFERENCES.sidebarWidth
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
