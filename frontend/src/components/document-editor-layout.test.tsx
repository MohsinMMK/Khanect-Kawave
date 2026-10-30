import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { DocumentEditorLayout } from "./document-editor-layout"

afterEach(() => vi.unstubAllGlobals())

function renderLayout() {
  return render(
    <DocumentEditorLayout
      header={<h1>New quote</h1>}
      form={<input aria-label="Memo" />}
      preview={<p>Paper preview</p>}
      actionBar={<button type="button">Review quote</button>}
    />
  )
}

describe("DocumentEditorLayout", () => {
  it("splits form and preview from 1280px", () => {
    vi.stubGlobal("innerWidth", 1280)
    // jsdom has no layout; the resizable panes only need the observer to exist.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const { container } = renderLayout()
    expect(
      container.querySelector('[data-slot="document-editor"]')
    ).toHaveAttribute("data-layout", "split")
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Edit" })).toContainElement(
      screen.getByRole("textbox", { name: "Memo" })
    )
    expect(screen.getByRole("region", { name: "Preview" })).toHaveTextContent(
      "Paper preview"
    )
    expect(
      screen.getByRole("separator", { name: "Resize editor and preview" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review quote" })
    ).toBeInTheDocument()
  })

  it("uses Edit and Preview tabs below 1280px and keeps Edit mounted", async () => {
    vi.stubGlobal("innerWidth", 1279)
    const user = userEvent.setup()
    renderLayout()
    expect(screen.getByRole("tab", { name: "Edit" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    const memo = screen.getByRole("textbox", { name: "Memo" })
    await user.type(memo, "typed")
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    expect(screen.getByText("Paper preview")).toBeVisible()
    expect(memo).toBeInTheDocument()
    await user.click(screen.getByRole("tab", { name: "Edit" }))
    expect(screen.getByRole("textbox", { name: "Memo" })).toHaveValue("typed")
  })
})
