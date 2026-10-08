import { useRef } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"

import { useEditorShortcuts } from "./use-editor-shortcuts"

function Harness({
  onPrimary,
  onSave,
  primaryEnabled = true,
  enabled = true,
}: {
  onPrimary: () => void
  onSave: () => void
  primaryEnabled?: boolean
  enabled?: boolean
}) {
  const region = useRef<HTMLDivElement>(null)
  useEditorShortcuts({
    searchRegion: region,
    onPrimary,
    onSave,
    primaryEnabled,
    enabled,
  })
  return (
    <>
      <div ref={region}>
        <input aria-label="Add item" />
      </div>
      <textarea aria-label="Notes" />
    </>
  )
}

describe("useEditorShortcuts", () => {
  it("runs the primary action only when enabled and prevents the browser save", () => {
    const onPrimary = vi.fn()
    const onSave = vi.fn()
    const { rerender } = render(
      <Harness onPrimary={onPrimary} onSave={onSave} primaryEnabled={false} />
    )
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true })
    expect(onPrimary).not.toHaveBeenCalled()
    rerender(<Harness onPrimary={onPrimary} onSave={onSave} />)
    fireEvent.keyDown(document.body, { key: "Enter", metaKey: true })
    expect(onPrimary).toHaveBeenCalledOnce()
    expect(fireEvent.keyDown(document.body, { key: "s", metaKey: true })).toBe(
      false
    )
    expect(onSave).toHaveBeenCalledOnce()
  })

  it("leaves the shell's own shortcuts and modified slashes alone", () => {
    const onPrimary = vi.fn()
    const onSave = vi.fn()
    render(<Harness onPrimary={onPrimary} onSave={onSave} />)
    expect(fireEvent.keyDown(document.body, { key: "n", altKey: true })).toBe(
      true
    )
    expect(fireEvent.keyDown(document.body, { key: "b", ctrlKey: true })).toBe(
      true
    )
    expect(
      fireEvent.keyDown(document.body, {
        key: "s",
        ctrlKey: true,
        shiftKey: true,
      })
    ).toBe(true)
    expect(onSave).not.toHaveBeenCalled()
    const notes = screen.getByRole("textbox", { name: "Notes" })
    notes.focus()
    expect(fireEvent.keyDown(notes, { key: "/" })).toBe(true)
    expect(notes).toHaveFocus()
    expect(fireEvent.keyDown(notes, { key: "k", ctrlKey: true })).toBe(false)
    expect(screen.getByRole("textbox", { name: "Add item" })).toHaveFocus()
  })

  it("pauses while a dialog is open or the editor is disabled", () => {
    const onPrimary = vi.fn()
    const onSave = vi.fn()
    const { rerender } = render(
      <Harness onPrimary={onPrimary} onSave={onSave} />
    )
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.setAttribute("data-open", "")
    document.body.append(dialog)
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true })
    // Still never opens the browser's save dialog behind an overlay.
    expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(
      false
    )
    dialog.remove()
    rerender(<Harness onPrimary={onPrimary} onSave={onSave} enabled={false} />)
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true })
    fireEvent.keyDown(document.body, { key: "/" })
    expect(onPrimary).not.toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole("textbox", { name: "Add item" })).not.toHaveFocus()
  })
})
