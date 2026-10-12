import { act, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"
import { APPEARANCE_STORAGE_KEY } from "@/lib/appearance"
import { useAppearance } from "@/lib/appearance-context"

function Probe() {
  const { preferences, resolvedTheme } = useAppearance()
  return <p>{`${preferences.theme}:${resolvedTheme}`}</p>
}

afterEach(() => {
  window.localStorage.clear()
  document.documentElement.classList.remove("light", "dark")
  document.documentElement.removeAttribute("dir")
  document.documentElement.lang = ""
  vi.restoreAllMocks()
})

describe("AppearanceProvider", () => {
  it("follows system theme changes without replacing the system preference", async () => {
    let dark = false
    let listener: (() => void) | undefined
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return dark
        },
        media: "(prefers-color-scheme: dark)",
        onchange: null,
        addEventListener: (_event: string, callback: () => void) => {
          listener = callback
        },
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    )

    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    )
    expect(await screen.findByText("system:light")).toBeVisible()

    dark = true
    act(() => listener?.())
    expect(await screen.findByText("system:dark")).toBeVisible()
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"))
  })

  it("does not overwrite a valid stored record on mount", () => {
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        theme: "light",
        language: "ar",
        density: "compact",
        textSize: "larger",
        motion: "reduce",
        sidebar: "collapsed",
      })
    )
    const setItem = vi.spyOn(Storage.prototype, "setItem")

    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    )

    expect(screen.getByText("light:light")).toBeVisible()
    expect(setItem).not.toHaveBeenCalled()
  })

  it("sets the document language and right-to-left layout for Arabic", async () => {
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        theme: "light",
        language: "ar",
        density: "comfortable",
        textSize: "default",
        motion: "system",
        sidebar: "expanded",
      })
    )

    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    )

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("ar")
      expect(document.documentElement.dir).toBe("rtl")
    })
  })
})
