import { act, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { useToastClearance, useToastClearanceRegion } from "./toast-clearance"

function Region({ bottom, top = 8 }: { bottom: number; top?: number }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  useToastClearanceRegion(element)
  return (
    <div
      ref={(node) => {
        if (node) {
          node.getBoundingClientRect = () =>
            ({ top, bottom, height: bottom - top }) as DOMRect
        }
        setElement(node)
      }}
    />
  )
}

function Clearance() {
  return <p data-testid="clearance">{useToastClearance()}</p>
}

describe("toast clearance", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("keeps toasts below the lowest open sheet header and lets go on close", () => {
    const { rerender } = render(
      <>
        <Clearance />
        <Region bottom={63} />
        <Region bottom={107.4} />
      </>
    )
    expect(screen.getByTestId("clearance")).toHaveTextContent("107")

    rerender(
      <>
        <Clearance />
        <Region bottom={63} />
      </>
    )
    expect(screen.getByTestId("clearance")).toHaveTextContent("63")

    rerender(<Clearance />)
    expect(screen.getByTestId("clearance")).toHaveTextContent("0")
  })

  it("measures again when a sheet finishes sliding in", () => {
    let bottom = 0
    function Sliding() {
      const [element, setElement] = useState<HTMLDivElement | null>(null)
      useToastClearanceRegion(element)
      return (
        <div
          ref={(node) => {
            if (node) {
              node.getBoundingClientRect = () =>
                ({ top: 0, bottom, height: bottom }) as DOMRect
            }
            setElement(node)
          }}
        />
      )
    }
    render(
      <>
        <Clearance />
        <Sliding />
      </>
    )
    expect(screen.getByTestId("clearance")).toHaveTextContent("0")
    bottom = 120
    act(() => {
      document.body.dispatchEvent(new Event("transitionend"))
    })
    expect(screen.getByTestId("clearance")).toHaveTextContent("120")
  })

  it("ignores a header that sits mid-screen, as on a phone bottom drawer", () => {
    render(
      <>
        <Clearance />
        <Region top={420} bottom={476} />
      </>
    )
    expect(screen.getByTestId("clearance")).toHaveTextContent("0")
  })

  it("measures again when the drawer around the header resizes", () => {
    const observed = new Set<Element>()
    let notifyResize: () => void = () => undefined
    class FakeResizeObserver {
      constructor(callback: () => void) {
        notifyResize = callback
      }
      observe(element: Element) {
        observed.add(element)
      }
      unobserve(element: Element) {
        observed.delete(element)
      }
      disconnect() {
        observed.clear()
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver)
    let top = 420
    function DrawerHeader() {
      const [element, setElement] = useState<HTMLDivElement | null>(null)
      useToastClearanceRegion(element)
      return (
        <div data-slot="drawer-popup" data-testid="drawer">
          <div
            ref={(node) => {
              if (node) {
                node.getBoundingClientRect = () =>
                  ({ top, bottom: top + 56, height: 56 }) as DOMRect
              }
              setElement(node)
            }}
          />
        </div>
      )
    }
    render(
      <>
        <Clearance />
        <DrawerHeader />
      </>
    )
    expect(screen.getByTestId("clearance")).toHaveTextContent("0")
    expect(observed.has(screen.getByTestId("drawer"))).toBe(true)

    top = 24
    act(() => notifyResize())
    expect(screen.getByTestId("clearance")).toHaveTextContent("80")
  })
})
