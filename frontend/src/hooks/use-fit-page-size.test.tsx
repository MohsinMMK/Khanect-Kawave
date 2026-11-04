import { act, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import {
  forgetFitMeasurements,
  fitRowCount,
  FIT_ROWS_FALLBACK,
  FIT_ROWS_MAX,
  FIT_ROWS_MIN,
  useFitPageSize,
} from "./use-fit-page-size"

describe("fitRowCount", () => {
  it("counts whole rows under the heading and keeps within the page limits", () => {
    expect(fitRowCount(500, 44, 44)).toBe(10)
    expect(fitRowCount(100, 44, 44)).toBe(FIT_ROWS_MIN)
    expect(fitRowCount(20_000, 44, 44)).toBe(FIT_ROWS_MAX)
    // A missing row height falls back to the 44px register row.
    expect(fitRowCount(500, 0, 44)).toBe(10)
  })
})

describe("useFitPageSize without ResizeObserver (tests, old browsers)", () => {
  it("stays at the fallback and is ready at once", () => {
    const { result } = renderHook(() => useFitPageSize())
    expect(result.current.fitRows).toBe(FIT_ROWS_FALLBACK)
    expect(result.current.ready).toBe(true)
  })
})

describe("useFitPageSize with ResizeObserver", () => {
  let observers: { fire: () => void }[] = []
  beforeEach(() => {
    forgetFitMeasurements()
    vi.useFakeTimers()
    observers = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        callback: () => void
        constructor(callback: () => void) {
          this.callback = callback
          observers.push({ fire: () => this.callback() })
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      }
    )
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function Area({ height }: { height: { current: number } }) {
    const { attach, fitRows, ready } = useFitPageSize()
    return (
      <div
        ref={(element) => {
          if (element)
            Object.defineProperty(element, "clientHeight", {
              configurable: true,
              get: () => height.current,
            })
          attach(element)
        }}
      >
        <p>{ready ? `rows ${fitRows}` : "measuring"}</p>
      </div>
    )
  }

  it("measures the box under the pager, marks it for the page frame and follows a resize after it settles", () => {
    const height = { current: 56 + 44 + 44 * 12 }
    const { container } = render(<Area height={height} />)
    // 12 rows under the heading, before the frame exists (pager reserved).
    expect(screen.getByText("rows 12")).toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute("data-table-area")

    height.current = 56 + 44 + 44 * 20
    act(() => observers.forEach((observer) => observer.fire()))
    // Debounced: nothing changes until the resize settles.
    expect(screen.getByText("rows 12")).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.getByText("rows 20")).toBeInTheDocument()
  })
  it("sizes a List still loading as a List, with its columns on a wide screen", () => {
    function ListArea({ width }: { width: number }) {
      const { attach, fitRows } = useFitPageSize()
      return (
        <div data-register-layout="list">
          <div
            ref={(element) => {
              if (element) {
                Object.defineProperty(element, "clientHeight", {
                  configurable: true,
                  get: () => 56 + 56 * 10,
                })
                Object.defineProperty(element, "clientWidth", {
                  configurable: true,
                  get: () => width,
                })
              }
              attach(element)
            }}
          >
            <p>{`rows ${fitRows}`}</p>
          </div>
        </div>
      )
    }
    // Table rows would give 11; ten 56px List rows fit under the pager.
    const phone = render(<ListArea width={390} />)
    expect(screen.getByText("rows 10")).toBeInTheDocument()
    phone.unmount()
    render(<ListArea width={900} />)
    expect(screen.getByText("rows 30")).toBeInTheDocument()
  })

  function Framed({ withFrame }: { withFrame: boolean }) {
    const { attach, fitRows, ready } = useFitPageSize()
    return (
      <div
        ref={(element) => {
          if (element)
            Object.defineProperty(element, "clientHeight", {
              configurable: true,
              get: () => 500,
            })
          attach(element)
        }}
      >
        {withFrame ? (
          <div
            data-slot="table-fit"
            ref={(frame) => {
              if (!frame) return
              Object.defineProperty(frame, "clientHeight", {
                configurable: true,
                get: () => 440,
              })
              for (const selector of ["thead", "tbody tr", "tfoot"]) {
                const part = frame.querySelector(selector)
                if (part)
                  part.getBoundingClientRect = () => ({ height: 40 }) as DOMRect
              }
            }}
          >
            <table>
              <thead />
              <tbody>
                <tr />
              </tbody>
              <tfoot />
            </table>
          </div>
        ) : null}
        <p>{ready ? `rows ${fitRows}` : "measuring"}</p>
      </div>
    )
  }

  it("takes a footer out of the room for rows, and a register still loading guesses with what the last one measured", () => {
    // 440px frame: a 40px heading and a 40px footer leave 9 rows of 40px.
    const first = render(<Framed withFrame />)
    expect(screen.getByText("rows 9")).toBeInTheDocument()
    first.unmount()
    // No frame yet: the 60px the area keeps under the frame, 40px heading
    // and 40px rows learned above give 10 rows, not the 44px defaults' 9.
    render(<Framed withFrame={false} />)
    expect(screen.getByText("rows 10")).toBeInTheDocument()
  })
})
