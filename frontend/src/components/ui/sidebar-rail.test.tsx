import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState, type CSSProperties } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  resizableSidebarWidth,
  Sidebar,
  SidebarProvider,
  SidebarRail,
  useSidebar,
} from "./sidebar"

afterEach(cleanup)

function OpenState() {
  const { state } = useSidebar()
  return <p>{state}</p>
}

function Frame({
  side = "left",
  initialWidth = 20,
  onWidthChange = () => {},
}: {
  side?: "left" | "right"
  initialWidth?: number
  onWidthChange?: (width: number) => void
}) {
  const [width, setWidth] = useState(initialWidth)
  return (
    <SidebarProvider
      style={
        { "--sidebar-width": resizableSidebarWidth(width) } as CSSProperties
      }
      resize={{
        width,
        min: 18,
        max: 30,
        onWidthChange: (next) => {
          onWidthChange(next)
          setWidth(next)
        },
      }}
    >
      <Sidebar side={side}>
        <OpenState />
        <SidebarRail />
      </Sidebar>
    </SidebarProvider>
  )
}

function wrapperWidth() {
  return (
    document
      .querySelector<HTMLElement>("[data-slot=sidebar-wrapper]")
      ?.style.getPropertyValue("--sidebar-width") ?? ""
  )
}

describe("the resizable sidebar edge", () => {
  it("is a labelled splitter that drags the width and saves it once", () => {
    const onWidthChange = vi.fn()
    render(<Frame onWidthChange={onWidthChange} />)
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })
    expect(handle).toHaveAttribute("aria-valuenow", "20")
    expect(handle).toHaveAttribute("aria-valuemin", "18")
    expect(handle).toHaveAttribute("aria-valuemax", "30")

    fireEvent.pointerDown(handle, { button: 0, clientX: 320, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 })
    // 80px at a 16px root is 5rem wider, shown live while dragging.
    expect(wrapperWidth()).toBe("min(25rem, 50vw)")
    expect(onWidthChange).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { clientX: 400, pointerId: 1 })
    fireEvent.click(handle)

    expect(onWidthChange).toHaveBeenCalledTimes(1)
    expect(onWidthChange).toHaveBeenCalledWith(25)
    // The click that ends a drag does not close the sidebar.
    expect(screen.getByText("expanded")).toBeInTheDocument()
  })

  it("keeps a drag inside the range and flips direction on the right", () => {
    const onWidthChange = vi.fn()
    render(<Frame side="right" onWidthChange={onWidthChange} />)
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })

    fireEvent.pointerDown(handle, { button: 0, clientX: 600, pointerId: 1 })
    // Moving right narrows a right-hand sidebar, and stops at 18rem.
    fireEvent.pointerMove(handle, { clientX: 900, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientX: 900, pointerId: 1 })
    expect(onWidthChange).toHaveBeenLastCalledWith(18)
  })

  it("treats a press without movement as the open/close click", () => {
    render(<Frame />)
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })
    fireEvent.pointerDown(handle, { button: 0, clientX: 320, pointerId: 1 })
    fireEvent.pointerMove(handle, { clientX: 321, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientX: 321, pointerId: 1 })
    fireEvent.click(handle)
    expect(screen.getByText("collapsed")).toBeInTheDocument()
    // Closed, the edge is the plain open button again.
    expect(screen.queryByRole("separator")).not.toBeInTheDocument()
  })

  it("steps the width with the keyboard", () => {
    const onWidthChange = vi.fn()
    render(<Frame onWidthChange={onWidthChange} />)
    const handle = screen.getByRole("separator", { name: "Resize sidebar" })

    fireEvent.keyDown(handle, { key: "ArrowRight" })
    expect(onWidthChange).toHaveBeenLastCalledWith(21)
    fireEvent.keyDown(handle, { key: "ArrowLeft" })
    expect(onWidthChange).toHaveBeenLastCalledWith(20)
    fireEvent.keyDown(handle, { key: "End" })
    expect(onWidthChange).toHaveBeenLastCalledWith(30)
    fireEvent.keyDown(handle, { key: "Home" })
    expect(onWidthChange).toHaveBeenLastCalledWith(18)
    fireEvent.keyDown(handle, { key: "Enter" })
    expect(screen.getByText("collapsed")).toBeInTheDocument()
  })

  it("widens a right-hand sidebar with the left arrow", () => {
    const onWidthChange = vi.fn()
    render(<Frame side="right" onWidthChange={onWidthChange} />)
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowLeft" })
    expect(onWidthChange).toHaveBeenLastCalledWith(21)
  })
})
