import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import {
  DEFAULT_APPEARANCE_PREFERENCES,
  writeAppearancePreferences,
} from "@/lib/appearance"

const KEY = "settings.team.change.errorTitle"

// The shared test setup loads every catalog; each test here starts from a
// fresh copy of the module, as the first page does.
async function freshI18n() {
  vi.resetModules()
  return import("./i18n")
}

describe("interface text catalogs", () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("ships the shell's text with the first page in both languages", async () => {
    const { translate } = await freshI18n()
    expect(translate("en", "settings.profile.stepUp.googleCancelled")).toBe(
      "The Google check was cancelled."
    )
    expect(translate("ar", "settings.profile.stepUp.googleCancelled")).toBe(
      "تم إلغاء التحقق عبر Google."
    )
  })

  it("loads Settings text on demand, one language at a time", async () => {
    const { loadMessages, translate } = await freshI18n()
    expect(translate("en", KEY)).toBe(KEY)

    await loadMessages("settings")
    expect(translate("en", KEY)).toBe("We couldn’t confirm the team change")
    // Arabic waits for its own file and shows English meanwhile.
    expect(translate("ar", KEY)).toBe("We couldn’t confirm the team change")

    await loadMessages("settings", "ar")
    expect(translate("ar", KEY)).toBe("تعذّر تأكيد تغيير الفريق")
  })

  it("loads Calendar text with its route, except the record menu's word", async () => {
    const { loadMessages, translate } = await freshI18n()
    expect(translate("ar", "shell.showOnCalendar")).toBe("إظهار في التقويم")
    expect(translate("en", "calendar.retry")).toBe("calendar.retry")

    await loadMessages("calendar", "ar")
    expect(translate("ar", "calendar.retry")).toBe("حاول مرة أخرى")
  })

  it("loads the saved language for a route loader", async () => {
    writeAppearancePreferences({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      language: "ar",
    })
    const { loadMessages, translate } = await freshI18n()

    await loadMessages("settings")
    expect(translate("ar", KEY)).toBe("تعذّر تأكيد تغيير الفريق")
    // English was not downloaded; a switch shows Arabic until it arrives.
    expect(translate("en", KEY)).toBe("تعذّر تأكيد تغيير الفريق")
  })

  it("gives screens a new t when their catalog arrives", async () => {
    const { loadMessages, useT } = await freshI18n()
    const { result } = renderHook(() => useT())
    const before = result.current
    expect(before(KEY)).toBe(KEY)

    await act(() => loadMessages("settings", "en"))
    expect(result.current).not.toBe(before)
    expect(result.current(KEY)).toBe("We couldn’t confirm the team change")
  })

  it("loads opened screens in a newly chosen language", async () => {
    const { loadMessages, useT } = await freshI18n()
    const { AppearanceProvider, useAppearance } =
      await import("@/lib/appearance-context")
    await loadMessages("settings", "en")
    const { result } = renderHook(
      () => ({ t: useT(), appearance: useAppearance() }),
      { wrapper: AppearanceProvider }
    )
    expect(result.current.t(KEY)).toBe("We couldn’t confirm the team change")

    act(() =>
      result.current.appearance.setPreferences((current) => ({
        ...current,
        language: "ar",
      }))
    )
    await waitFor(() =>
      expect(result.current.t(KEY)).toBe("تعذّر تأكيد تغيير الفريق")
    )
  })
})
