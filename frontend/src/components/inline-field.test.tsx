import type { ReactNode } from "react"
import { BarCode02Icon, UserIcon } from "@hugeicons/core-free-icons"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { InlineField } from "./inline-field"

function renderField(field: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <dl>{field}</dl>
    </QueryClientProvider>
  )
}

describe("InlineField", () => {
  it("reads and types a code left to right without automatic changes", async () => {
    renderField(
      <InlineField
        icon={BarCode02Icon}
        label="Item code"
        value="IPH-15-BLK"
        addLabel="Add item code"
        editor={{ kind: "text", maxLength: 200, code: true }}
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    const read = screen.getByText("IPH-15-BLK")
    expect(read.tagName).toBe("BDI")
    expect(read).toHaveAttribute("dir", "ltr")

    await userEvent.click(
      screen.getByRole("button", { name: /^Edit item code/ })
    )
    const field = screen.getByRole("textbox", { name: "Item code" })
    expect(field).toHaveValue("IPH-15-BLK")
    expect(field).toHaveAttribute("dir", "ltr")
    expect(field).toHaveAttribute("autocapitalize", "off")
    expect(field).toHaveAttribute("autocorrect", "off")
    expect(field).toHaveAttribute("autocomplete", "off")
    expect(field).toHaveAttribute("spellcheck", "false")
  })

  it("keeps ordinary text in the page's reading direction", async () => {
    renderField(
      <InlineField
        icon={UserIcon}
        label="Name"
        value="Ahmed"
        addLabel="Add name"
        canEdit
        onSave={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(screen.getByText("Ahmed").tagName).not.toBe("BDI")
    await userEvent.click(screen.getByRole("button", { name: /^Edit name/ }))
    const field = screen.getByRole("textbox", { name: "Name" })
    expect(field).toHaveAttribute("dir", "auto")
    expect(field).not.toHaveAttribute("autocapitalize")
  })
})
