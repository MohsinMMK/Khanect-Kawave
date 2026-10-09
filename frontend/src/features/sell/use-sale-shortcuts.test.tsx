import { useRef } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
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
      <div role="dialog" data-open="">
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
      </div>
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
  it.each(bindings)(
    "uses Alt+$code even when key is localized",
    ({ code, action }) => {
      const actions = setup()
      fireEvent.keyDown(screen.getByRole("button"), {
        code,
        key: "localized",
        altKey: true,
      })
      expect(actions[action]).toHaveBeenCalledOnce()
    }
  )
  it.each(bindings)(
    "ignores Alt+$code inside inputs, a child dialog, composition and repeats",
    ({ code }) => {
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
    }
  )
  it("opens help with ? outside editing, and leaves plain D and Alt+N alone", () => {
    const actions = setup()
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
  it("guards shortcut help during composition, repeated keys, prevented events and auxiliary dialogs", () => {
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
