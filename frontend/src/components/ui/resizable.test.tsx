import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "./resizable"

// Records the keys that would reach the panels library's own listener on the
// handle: a capture listener on the wrapper runs after the handle's React
// capture handler and before that listener. It stops every press there, as
// jsdom lays nothing out and the library would throw moving unmeasured panels.
function renderGroup(dir: "ltr" | "rtl") {
  render(
    <div data-testid="frame" dir={dir}>
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel id="start" defaultSize="50%" />
        <ResizableHandle />
        <ResizablePanel id="end" defaultSize="50%" />
      </ResizablePanelGroup>
    </div>
  )
  const handle = screen.getByRole("separator")
  const seen: string[] = []
  screen.getByTestId("frame").addEventListener(
    "keydown",
    (event) => {
      if (!event.defaultPrevented) seen.push(event.key)
      event.stopPropagation()
    },
    { capture: true }
  )
  return { handle, seen }
}

describe("ResizableHandle", () => {
  // jsdom has no ResizeObserver; the group observes its panels.
  beforeEach(() =>
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
  )
  afterEach(() => vi.unstubAllGlobals())

  it("passes the arrows through as pressed left to right", () => {
    const { handle, seen } = renderGroup("ltr")
    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    fireEvent.keyDown(handle, { key: "ArrowRight" })
    fireEvent.keyDown(handle, { key: "Home" })
    expect(seen).toEqual(["ArrowLeft", "ArrowRight", "Home"])
  })

  it("swaps ← and → right to left, so the handle moves toward the arrow", () => {
    const { handle, seen } = renderGroup("rtl")
    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    fireEvent.keyDown(handle, { key: "ArrowRight" })
    fireEvent.keyDown(handle, { key: "End" })
    expect(seen).toEqual(["ArrowRight", "ArrowLeft", "End"])
  })
})
