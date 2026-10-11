import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"
import { EditorShortcutsHelp } from "./editor-shortcuts-help"

describe("EditorShortcutsHelp", () => {
  it("separates item search from the global command palette", async () => {
    render(<EditorShortcutsHelp primaryLabel="Review invoice" />)
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Keyboard shortcuts" }))
    const search = await screen.findByText("Find or scan an item")
    expect(search.parentElement).toHaveTextContent("/")
    expect(search.parentElement).not.toHaveTextContent("K")
    expect(
      screen.getByText("Search & actions").parentElement
    ).toHaveTextContent(/(?:Ctrl|⌘).*K/)
  })
})
