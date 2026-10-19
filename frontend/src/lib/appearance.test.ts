import { describe, expect, it, vi } from "vite-plus/test"

import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  directionForLanguage,
  readAppearancePreferences,
  writeAppearancePreferences,
} from "@/lib/appearance"

describe("appearance preference storage", () => {
  it("reads a complete persisted record and starts one from before the language choice in English", () => {
    const stored = {
      theme: "dark",
      language: "ar",
      density: "compact",
      textSize: "larger",
      motion: "reduce",
      sidebar: "collapsed",
    } as const
    const storage = {
      getItem: vi.fn((key: string) =>
        key === APPEARANCE_STORAGE_KEY ? JSON.stringify(stored) : null
      ),
    }

    expect(readAppearancePreferences(storage)).toEqual({
      preferences: stored,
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
        language: "en",
        density: "compact",
        textSize: "larger",
        motion: "reduce",
        sidebar: "collapsed",
      },
      storageAvailable: true,
    })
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
