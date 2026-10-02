import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { KEYBOARD_WEDGE_STORAGE_KEY } from "@/lib/keyboard-wedge"

import { DeviceInputSection } from "./settings-device-input"

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("DeviceInputSection", () => {
  it("stores only browser-local suffix and verifies a keyboard-wedge scan through exact barcode lookup", async () => {
    const fetch = vi.fn(async (input: string) => {
      if (input.endsWith("/api/catalog/barcodes/001234")) {
        return json({
          id: "variant-1",
          sku: "CASE-001",
          name: "Clear case",
        })
      }
      return json({ error: { message: "missing" } }, 404)
    })
    vi.stubGlobal("fetch", fetch)
    render(<DeviceInputSection />)
    const user = userEvent.setup()

    await user.click(screen.getByRole("radio", { name: "Tab" }))
    expect(
      JSON.parse(
        window.localStorage.getItem(KEYBOARD_WEDGE_STORAGE_KEY) ?? "{}"
      )
    ).toEqual({
      suffix: "tab",
    })

    const sample = screen.getByLabelText("Scanner verification sample")
    sample.focus()
    await user.tab()
    expect(screen.getByRole("button", { name: "Verify scanner" })).toHaveFocus()
    await user.tab({ shift: true })
    expect(sample).toHaveFocus()
    expect(fetch).not.toHaveBeenCalled()

    await user.type(sample, "001234")
    await user.tab()

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Resolved uniquely: CASE-001 · Clear case"
    )
    expect(sample).toHaveValue("")
    expect(sample).toHaveFocus()
    await user.tab()
    expect(screen.getByRole("button", { name: "Verify scanner" })).toHaveFocus()
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/catalog/barcodes/001234",
        expect.anything()
      )
    )
  })

  it("keeps unsupported scanner input recoverable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({}, 404))
    )
    render(<DeviceInputSection />)
    const user = userEvent.setup()

    await user.type(
      screen.getByLabelText("Scanner verification sample"),
      "missing"
    )
    await user.click(screen.getByRole("button", { name: "Verify scanner" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Barcode did not resolve"
    )
  })
})
