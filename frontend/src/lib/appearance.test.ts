import { describe, expect, it, vi } from "vite-plus/test"

import {
  APPEARANCE_STORAGE_KEY,
  clampSidebarWidth,
  DEFAULT_APPEARANCE_PREFERENCES,
  directionForLanguage,
  readAppearancePreferences,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  writeAppearancePreferences,
} from "@/lib/appearance"

describe("appearance preference storage", () => {
  it("reads a complete persisted record and upgrades older records with defaults", () => {
    const stored = {
      theme: "dark",
      language: "ar",
      density: "compact",
      textSize: "larger",
      motion: "reduce",
      sidebar: "collapsed",
      weekStart: "saturday",
      dateFormat: "iso",
      clock: "12h",
    } as const
    const storage = {
      getItem: vi.fn((key: string) =>
        key === APPEARANCE_STORAGE_KEY ? JSON.stringify(stored) : null
      ),
    }

    expect(readAppearancePreferences(storage)).toEqual({
      preferences: {
        ...stored,
        accent: "cyan",
        sidebarWidth: 20,
        sellView: "gallery",
      },
      storageAvailable: true,
    })

    const legacy = {
      theme: "dark",
      direction: "rtl",
      density: "compact",
      textSize: "larger",
      motion: "reduce",
      sidebar: "collapsed",
    }
    const legacyStorage = {
      getItem: (key: string) =>
        key === APPEARANCE_STORAGE_KEY ? JSON.stringify(legacy) : null,
    }

    expect(readAppearancePreferences(legacyStorage)).toEqual({
      preferences: {
        theme: "dark",
        accent: "cyan",
        language: "en",
        density: "compact",
        textSize: "larger",
        motion: "reduce",
        sidebar: "collapsed",
        weekStart: "sunday",
        dateFormat: "medium",
        clock: "24h",
        sidebarWidth: 20,
        sellView: "gallery",
      },
      storageAvailable: true,
    })

    // A record from before the date and clock choices keeps its other values.
    const beforeDates = { ...stored, weekStart: undefined, clock: undefined }
    expect(
      readAppearancePreferences({
        getItem: (key: string) =>
          key === APPEARANCE_STORAGE_KEY ? JSON.stringify(beforeDates) : null,
      }).preferences
    ).toEqual({
      ...stored,
      accent: "cyan",
      weekStart: "sunday",
      clock: "24h",
      sidebarWidth: 20,
      sellView: "gallery",
    })
  })

  it("remembers Sell's List view and drops an unknown one", () => {
    const read = (sellView: unknown) =>
      readAppearancePreferences({
        getItem: (key: string) =>
          key === APPEARANCE_STORAGE_KEY
            ? JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, sellView })
            : null,
      }).preferences
    expect(read("list").sellView).toBe("list")
    expect(read("tiles")).toEqual(DEFAULT_APPEARANCE_PREFERENCES)
  })

  it("remembers an accent, and turns an unknown one into cyan without losing the rest", () => {
    const read = (accent: unknown) =>
      readAppearancePreferences({
        getItem: (key: string) =>
          key === APPEARANCE_STORAGE_KEY
            ? JSON.stringify({
                ...DEFAULT_APPEARANCE_PREFERENCES,
                theme: "dark",
                accent,
              })
            : null,
      }).preferences
    expect(read("violet").accent).toBe("violet")
    expect(read("teal")).toEqual({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      theme: "dark",
    })
    expect(read(undefined).theme).toBe("dark")
  })

  it("keeps a dragged sidebar width inside its range", () => {
    const read = (sidebarWidth: unknown) =>
      readAppearancePreferences({
        getItem: (key: string) =>
          key === APPEARANCE_STORAGE_KEY
            ? JSON.stringify({
                ...DEFAULT_APPEARANCE_PREFERENCES,
                sidebarWidth,
              })
            : null,
      }).preferences.sidebarWidth
    expect(read(24.3)).toBe(24.25)
    expect(read(4)).toBe(SIDEBAR_WIDTH_MIN)
    expect(read(90)).toBe(SIDEBAR_WIDTH_MAX)
    expect(read("wide")).toBe(20)
    expect(clampSidebarWidth(Number.NaN)).toBe(20)
  })

  it("maps each language to its direction, fails safely for corrupt or unavailable storage and reports persistence failure without throwing", () => {
    expect(directionForLanguage("en")).toBe("ltr")
    expect(directionForLanguage("ar")).toBe("rtl")

    expect(readAppearancePreferences({ getItem: () => "not-json" })).toEqual({
      preferences: DEFAULT_APPEARANCE_PREFERENCES,
      storageAvailable: true,
    })
    expect(
      readAppearancePreferences({
        getItem: () => {
          throw new DOMException("Storage blocked", "SecurityError")
        },
      })
    ).toEqual({
      preferences: DEFAULT_APPEARANCE_PREFERENCES,
      storageAvailable: false,
    })

    expect(
      writeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, {
        setItem: () => {
          throw new DOMException("Quota reached", "QuotaExceededError")
        },
      })
    ).toBe(false)
  })
})
