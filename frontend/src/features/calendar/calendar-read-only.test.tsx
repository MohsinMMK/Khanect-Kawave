import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test"

import { Kloq } from "@/components/kloq"

import type { ShopCalEvent } from "./calendar-mapping"

const RECORD_DATE: ShopCalEvent = {
  id: "app:invoice_due:doc-1",
  title: "INV-1 due",
  start: "2026-11-03T09:00:00+03:00",
  end: "2026-11-03T10:00:00+03:00",
  calendarId: "app-dates",
  readOnly: true,
}
const STAFF_EVENT: ShopCalEvent = {
  id: "ev-000staff01",
  title: "Shelf count",
  start: "2026-11-03T13:00:00+03:00",
  end: "2026-11-03T14:00:00+03:00",
}

function renderCalendar() {
  const onCommit = vi.fn()
  render(
    <Kloq
      date={new Date("2026-11-03T12:00:00+03:00")}
      view="week"
      displayTimeZone="Asia/Qatar"
      storage={false}
      designMode={false}
      commandPalette={false}
      makeId={() => "ev-000copy001"}
      events={[RECORD_DATE, STAFF_EVENT]}
      onEventsChange={() => undefined}
      onCommit={onCommit}
    />
  )
  return onCommit
}

function chip(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-cal-event="${id}"]`
  )
  if (!element) throw new Error(`No chip ${id}`)
  return element
}

/** A press and release, the way a person selects a chip. */
function select(element: HTMLElement) {
  fireEvent.pointerDown(element, { button: 0 })
  fireEvent.pointerUp(element, { button: 0 })
  fireEvent.click(element)
}

async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
}

function press(element: HTMLElement, key: string) {
  fireEvent.keyDown(element, { key, metaKey: true, ctrlKey: true })
}

async function openMenu(id: string) {
  fireEvent.contextMenu(chip(id))
  return screen.findByRole("menu")
}

function copyItems(): HTMLElement[] {
  return screen.getAllByRole("menuitem", { name: /^(Duplicate|Copy)/ })
}

describe("read-only chips in the real calendar", () => {
  beforeAll(() => {
    // jsdom has no Web Animations; kloq only uses them to fade blocks in.
    Element.prototype.animate = vi.fn(
      () =>
        ({
          finished: Promise.resolve(),
          cancel: () => undefined,
        }) as unknown as Animation
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("offers no Duplicate or Copy on a record date", async () => {
    renderCalendar()
    await waitFor(() => chip(RECORD_DATE.id))
    await openMenu(RECORD_DATE.id)
    expect(copyItems().length).toBeGreaterThanOrEqual(3)
    for (const item of copyItems()) {
      expect(item.getAttribute("aria-disabled")).toBe("true")
    }
  })

  it("still offers them on a staff event", async () => {
    renderCalendar()
    await waitFor(() => chip(STAFF_EVENT.id))
    await openMenu(STAFF_EVENT.id)
    expect(copyItems().length).toBeGreaterThanOrEqual(3)
    for (const item of copyItems()) {
      expect(item.getAttribute("aria-disabled")).not.toBe("true")
    }
  })

  it("adds nothing when the keyboard duplicates a selected record date", async () => {
    const onCommit = renderCalendar()
    await waitFor(() => chip(RECORD_DATE.id))
    select(chip(RECORD_DATE.id))
    press(chip(RECORD_DATE.id), "d")
    await settle()
    expect(onCommit).not.toHaveBeenCalled()
  })

  it("keeps a record date off the clipboard, and copies a staff event", async () => {
    const writeText = vi.fn(() => Promise.resolve())
    // jsdom has no clipboard.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    })
    renderCalendar()
    await waitFor(() => chip(RECORD_DATE.id))
    select(chip(RECORD_DATE.id))
    press(chip(RECORD_DATE.id), "c")
    await settle()
    expect(writeText).not.toHaveBeenCalled()

    select(chip(STAFF_EVENT.id))
    press(chip(STAFF_EVENT.id), "c")
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  })

  it("duplicates a selected staff event from the keyboard", async () => {
    const onCommit = renderCalendar()
    await waitFor(() => chip(STAFF_EVENT.id))
    select(chip(STAFF_EVENT.id))
    press(chip(STAFF_EVENT.id), "d")
    await waitFor(() => expect(onCommit).toHaveBeenCalled())
  })
})
