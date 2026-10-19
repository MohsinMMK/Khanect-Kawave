import { act, render, screen } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it } from "vite-plus/test"

import { useToastClearance, useToastClearanceRegion } from "./toast-clearance"

function Region({ bottom }: { bottom: number }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  useToastClearanceRegion(element)
  return (
    <div
      ref={(node) => {
        if (node) {
          node.getBoundingClientRect = () =>
            ({ top: 8, bottom, height: bottom - 8 }) as DOMRect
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
})
