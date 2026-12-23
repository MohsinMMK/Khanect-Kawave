import { afterEach, expect, it } from "vite-plus/test"

import { watchKeyboardScope } from "@/components/kloq/lib/keyboard-scope"

// A local edit to the vendored calendar (docs/development.md), so an update
// from upstream that drops it fails here.
afterEach(() => document.body.replaceChildren())

function press(element: Element) {
  element.dispatchEvent(new Event("pointerdown", { bubbles: true }))
}

it("keeps the calendar's keys after a press in its own dialog", () => {
  document.body.innerHTML = `
    <div id="calendar"></div>
    <div data-kloq-portal><button id="confirm"></button></div>
    <button id="elsewhere"></button>`
  const byId = (id: string) => {
    const element = document.getElementById(id)
    if (!element) throw new Error(`${id} is missing.`)
    return element
  }
  const scope = watchKeyboardScope(() => byId("calendar"))
  try {
    press(byId("confirm"))
    expect(scope.owns()).toBe(true)
    // While the dialog itself has focus, the keys are the dialog's.
    byId("confirm").focus()
    expect(scope.owns()).toBe(false)
    byId("confirm").blur()
    press(byId("elsewhere"))
    expect(scope.owns()).toBe(false)
  } finally {
    scope.dispose()
  }
})
