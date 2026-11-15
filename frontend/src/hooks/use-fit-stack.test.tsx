import { render } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it } from "vite-plus/test"

import { useFitStack } from "./use-fit-stack"

function widths(element: HTMLElement, scroll: number, client: number) {
  Object.defineProperty(element, "scrollWidth", {
    configurable: true,
    value: scroll,
  })
  Object.defineProperty(element, "clientWidth", {
    configurable: true,
    value: client,
  })
}

function Bar({ tight }: { tight: boolean }) {
  const [row, setRow] = useState<HTMLDivElement | null>(null)
  useFitStack(row, "[data-part]")
  return (
    <div data-testid="row" ref={setRow}>
      <div
        data-part=""
        ref={(part) => {
          if (part) widths(part, tight ? 240 : 200, 200)
        }}
      />
    </div>
  )
}

describe("useFitStack", () => {
  it("gives the row a second line when a part would scroll", () => {
    const { getByTestId } = render(<Bar tight />)
    expect(getByTestId("row").hasAttribute("data-stack")).toBe(true)
  })

  it("keeps one line when every part fits", () => {
    const { getByTestId } = render(<Bar tight={false} />)
    expect(getByTestId("row").hasAttribute("data-stack")).toBe(false)
  })
})
