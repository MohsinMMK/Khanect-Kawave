/* oxlint-disable react-refresh/only-export-components */
import * as React from "react"

import { isKeySequencePending } from "@/components/command-palette/sequence-guard"
import { DirectionProvider } from "@/components/ui/direction"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  directionForLanguage,
  isAppearancePreferences,
  readAppearancePreferences,
  upgradeStoredPreferences,
  weekStartsOnFor,
  writeAppearancePreferences,
  type AppearancePreferences,
  type AppearanceSellView,
} from "@/lib/appearance"
import { setDateDisplay } from "@/lib/shop-time"

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)"

type AppearanceContextValue = {
  preferences: AppearancePreferences
  resolvedTheme: "light" | "dark"
  storageAvailable: boolean
  setPreferences: (
    next:
      | AppearancePreferences
      | ((current: AppearancePreferences) => AppearancePreferences)
  ) => void
  resetPreferences: () => void
}

const AppearanceContext = React.createContext<
  AppearanceContextValue | undefined
>(undefined)

function getSystemTheme(): "light" | "dark" {
  return window.matchMedia(COLOR_SCHEME_QUERY).matches ? "dark" : "light"
}

/**
 * Formatters read the date and clock format from a module setting. It is
 * updated before each preferences state change, so the re-render that
 * follows already uses the new format.
 */
function applyDateDisplay(preferences: AppearancePreferences) {
  setDateDisplay({
    dateFormat: preferences.dateFormat,
    clock: preferences.clock,
  })
}

export function AppearanceProvider({
  children,
  defaultTheme = DEFAULT_APPEARANCE_PREFERENCES.theme,
}: {
  children: React.ReactNode
  defaultTheme?: AppearancePreferences["theme"]
}) {
  const [initial] = React.useState(() => {
    const read = readAppearancePreferences()
    const preferences =
      read.preferences === DEFAULT_APPEARANCE_PREFERENCES &&
      defaultTheme !== DEFAULT_APPEARANCE_PREFERENCES.theme
        ? { ...read.preferences, theme: defaultTheme }
        : read.preferences
    applyDateDisplay(preferences)
    return { ...read, preferences }
  })

  const [preferences, setPreferencesState] = React.useState(initial.preferences)
  const preferencesRef = React.useRef(preferences)
  const [storageAvailable, setStorageAvailable] = React.useState(
    initial.storageAvailable
  )
  const [systemTheme, setSystemTheme] = React.useState<"light" | "dark">(() =>
    getSystemTheme()
  )

  const setPreferences = React.useCallback(
    (
      next:
        | AppearancePreferences
        | ((current: AppearancePreferences) => AppearancePreferences)
    ) => {
      const resolved =
        typeof next === "function" ? next(preferencesRef.current) : next
      if (!isAppearancePreferences(resolved)) {
        return
      }
      preferencesRef.current = resolved
      applyDateDisplay(resolved)
      setPreferencesState(resolved)
      setStorageAvailable(writeAppearancePreferences(resolved))
    },
    []
  )

  const resetPreferences = React.useCallback(() => {
    setPreferences({ ...DEFAULT_APPEARANCE_PREFERENCES })
  }, [setPreferences])

  React.useEffect(() => {
    const mediaQuery = window.matchMedia(COLOR_SCHEME_QUERY)
    const handleChange = () => setSystemTheme(getSystemTheme())
    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    return () => mediaQuery.removeEventListener("change", handleChange)
  }, [])

  const resolvedTheme =
    preferences.theme === "system" ? systemTheme : preferences.theme

  React.useEffect(() => {
    const root = document.documentElement
    root.lang = preferences.language
    root.dir = directionForLanguage(preferences.language)
    root.dataset.accent = preferences.accent
    root.dataset.density = preferences.density
    root.dataset.textSize = preferences.textSize
    root.dataset.motion = preferences.motion
    root.classList.remove("light", "dark")
    root.classList.add(resolvedTheme)
  }, [preferences, resolvedTheme])

  React.useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key !== APPEARANCE_STORAGE_KEY || event.newValue === null) {
        return
      }
      try {
        const parsed = upgradeStoredPreferences(JSON.parse(event.newValue))
        if (!isAppearancePreferences(parsed)) {
          return
        }
        preferencesRef.current = parsed
        applyDateDisplay(parsed)
        setPreferencesState(parsed)
        setStorageAvailable(true)
      } catch {
        // Ignore malformed values written by another tab.
      }
    }
    window.addEventListener("storage", handleStorageChange)
    return () => window.removeEventListener("storage", handleStorageChange)
  }, [])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        // The calendar's own D (Day view) already used this press.
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        // Browser autofill fires keydown events without a key.
        event.key?.toLowerCase() !== "d"
      ) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          Boolean(
            target.closest("input, textarea, select, [contenteditable='true']")
          ))
      ) {
        return
      }
      // A pending `g` + letter sequence owns the next key: `g d` must never
      // toggle the theme.
      if (isKeySequencePending()) {
        return
      }
      setPreferences((current) => ({
        ...current,
        theme: resolvedTheme === "dark" ? "light" : "dark",
      }))
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [resolvedTheme, setPreferences])

  const value = React.useMemo(
    () => ({
      preferences,
      resolvedTheme,
      storageAvailable,
      setPreferences,
      resetPreferences,
    }),
    [
      preferences,
      resolvedTheme,
      storageAvailable,
      setPreferences,
      resetPreferences,
    ]
  )

  return (
    <AppearanceContext.Provider value={value}>
      <DirectionProvider direction={directionForLanguage(preferences.language)}>
        {children}
      </DirectionProvider>
    </AppearanceContext.Provider>
  )
}

/** The appearance context, or undefined outside `AppearanceProvider`. */
export function useOptionalAppearance() {
  return React.useContext(AppearanceContext)
}

/**
 * Sell's Gallery or List view (owner decision, 4 Dec 2026), remembered on
 * this device with the other appearance choices. Outside the provider, as
 * in a page's own tests, it lives only as long as the page.
 */
export function useSellView(): [
  AppearanceSellView,
  (view: AppearanceSellView) => void,
] {
  const context = React.useContext(AppearanceContext)
  const [local, setLocal] = React.useState<AppearanceSellView>(
    DEFAULT_APPEARANCE_PREFERENCES.sellView
  )
  const setPreferences = context?.setPreferences
  const change = React.useCallback(
    (view: AppearanceSellView) => {
      if (setPreferences)
        setPreferences((current) => ({ ...current, sellView: view }))
      else setLocal(view)
    },
    [setPreferences]
  )
  return [context?.preferences.sellView ?? local, change]
}

/** The date picker's first weekday from Settings › Profile › Preferences. */
export function useWeekStartsOn(): 0 | 1 | 6 {
  const context = React.useContext(AppearanceContext)
  return weekStartsOnFor(
    context?.preferences.weekStart ?? DEFAULT_APPEARANCE_PREFERENCES.weekStart
  )
}

export function useAppearance() {
  const context = React.useContext(AppearanceContext)
  if (!context) {
    throw new Error("useAppearance must be used within AppearanceProvider")
  }
  return context
}
