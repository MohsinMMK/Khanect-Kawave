import { useRef } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { useSaleShortcuts } from "./use-sale-shortcuts"

function setup(enabled = true) {
  const actions = {
    onPay: vi.fn(),
    onComplete: vi.fn(),
    onCustomer: vi.fn(),
    onDiscount: vi.fn(),
    onHelp: vi.fn(),
    onHold: vi.fn(),
  }
  function Harness() {
    const region = useRef<HTMLDivElement>(null)
    useSaleShortcuts({ region, enabled, ...actions })
    return (
      <section aria-label="New sale">
        <div ref={region}>
          <button>Sale action</button>
          <input aria-label="Typing" />
          <textarea aria-label="Notes" />
          <select aria-label="Choice">
            <option>One</option>
          </select>
          <div
            contentEditable
            suppressContentEditableWarning
            data-testid="editable"
          >
            Editing
          </div>
        </div>
      </section>
    )
  }
  render(<Harness />)
  return actions
}
const bindings = [
  { code: "KeyP", action: "onPay" },
  { code: "Enter", action: "onComplete" },
  { code: "KeyC", action: "onCustomer" },
  { code: "KeyD", action: "onDiscount" },
  { code: "KeyH", action: "onHold" },
] as const

describe("Sell keyboard guards", () => {
  it("uses each Alt+code binding even when key is localized", () => {
    for (const { code, action } of bindings) {
      const actions = setup()
      fireEvent.keyDown(screen.getByRole("button"), {
        code,
        key: "localized",
        altKey: true,
      })
      expect(actions[action]).toHaveBeenCalledOnce()
      cleanup()
    }
  })
  it("ignores each Alt+code binding inside inputs, an open dialog, composition and repeats", () => {
    for (const { code } of bindings) {
      const actions = setup()
      const event = { code, altKey: true }
      for (const target of [
        screen.getByLabelText("Typing"),
        screen.getByLabelText("Notes"),
        screen.getByLabelText("Choice"),
        screen.getByTestId("editable"),
      ])
        fireEvent.keyDown(target, event)
      const button = screen.getByRole("button")
      fireEvent.keyDown(button, { ...event, isComposing: true })
      fireEvent.keyDown(button, { ...event, keyCode: 229 })
      fireEvent.keyDown(button, { ...event, repeat: true })
      fireEvent.keyDown(button, { ...event, ctrlKey: true })
      fireEvent.keyDown(button, { ...event, shiftKey: true })
      const child = document.createElement("div")
      child.setAttribute("role", "dialog")
      child.setAttribute("data-open", "")
      document.body.append(child)
      fireEvent.keyDown(button, event)
      child.remove()
      for (const callback of Object.values(actions))
        expect(callback).not.toHaveBeenCalled()
      cleanup()
    }
  })
  it("opens help with ? only outside editing and guarded states, leaving plain D and Alt+N alone", () => {
    const actions = setup()
    const button = screen.getByRole("button")
    fireEvent.keyDown(button, { key: "?", isComposing: true })
    fireEvent.keyDown(button, { key: "?", repeat: true })
    const prevented = new KeyboardEvent("keydown", {
      key: "?",
      bubbles: true,
      cancelable: true,
    })
    prevented.preventDefault()
    button.dispatchEvent(prevented)
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "alertdialog")
    dialog.setAttribute("data-open", "")
    document.body.append(dialog)
    fireEvent.keyDown(button, { key: "?" })
    dialog.remove()
    expect(actions.onHelp).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByLabelText("Typing"), { key: "?" })
    expect(actions.onHelp).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole("button"), {
      key: "?",
      code: "Slash",
      shiftKey: true,
    })
    expect(actions.onHelp).toHaveBeenCalledOnce()
    fireEvent.keyDown(screen.getByRole("button"), { key: "d", code: "KeyD" })
    fireEvent.keyDown(screen.getByRole("button"), {
      key: "n",
      code: "KeyN",
      altKey: true,
    })
    expect(actions.onDiscount).not.toHaveBeenCalled()
  })
  it("ignores every binding while disabled", () => {
    const actions = setup(false)
    for (const { code } of bindings)
      fireEvent.keyDown(screen.getByRole("button"), { code, altKey: true })
    fireEvent.keyDown(screen.getByRole("button"), { key: "?" })
    for (const callback of Object.values(actions))
      expect(callback).not.toHaveBeenCalled()
  })
})
