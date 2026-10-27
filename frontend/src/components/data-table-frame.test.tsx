import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DataTableFrame } from "./data-table-frame"
import { SettlingRows } from "./settling-rows"
import { TablePager } from "./table-pager"

afterEach(cleanup)

function Pager({
  page,
  pending = false,
  onPageChange = () => {},
}: {
  page: number
  pending?: boolean
  onPageChange?: (page: number) => void
}) {
  return (
    <TablePager
      page={page}
      pageSize={10}
      sizeChoice={10}
      rowCount={10}
      total={100}
      pending={pending}
      onPageChange={onPageChange}
      onSizeChange={() => {}}
    />
  )
}

describe("DataTableFrame", () => {
  it("locks only the table while rows settle, so the pager stays live and keeps focus", async () => {
    const user = userEvent.setup()
    function Screen() {
      const [page, setPage] = useState(1)
      const [settling, setSettling] = useState(false)
      return (
        <SettlingRows settling={settling}>
          <DataTableFrame
            label="Rows"
            pager={
              <Pager
                page={page}
                pending={settling}
                onPageChange={(next) => {
                  setSettling(true)
                  setPage(next)
                }}
              />
            }
          >
            <button type="button">Row</button>
          </DataTableFrame>
        </SettlingRows>
      )
    }
    render(<Screen />)
    const next = screen.getByRole("button", { name: "Next page" })
    next.focus()
    await user.keyboard("{Enter}")

    const region = screen.getByRole("region", { name: "Rows" })
    expect(region).toHaveAttribute("inert")
    expect(region).toHaveAttribute("aria-busy", "true")
    // The pager is outside the inert part and the pressed control keeps focus.
    expect(next.closest("[inert]")).toBeNull()
    expect(next).toHaveFocus()
    expect(document.activeElement).not.toBe(document.body)
  })

  it("scrolls back to the top on a new page and keeps the sideways scroll", () => {
    function Screen({ page }: { page: number }) {
      return (
        <DataTableFrame label="Rows" pager={<Pager page={page} />}>
          <p>Rows</p>
        </DataTableFrame>
      )
    }
    const { rerender } = render(<Screen page={1} />)
    const region = screen.getByRole("region", { name: "Rows" })
    let top = 120
    let left = 40
    Object.defineProperty(region, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    Object.defineProperty(region, "scrollLeft", {
      configurable: true,
      get: () => left,
      set: (value: number) => {
        left = value
      },
    })

    rerender(<Screen page={1} />)
    expect(top).toBe(120)
    rerender(<Screen page={2} />)
    expect(top).toBe(0)
    expect(left).toBe(40)
  })

  it("does nothing special outside a frame", () => {
    const onPageChange = vi.fn()
    const { rerender } = render(<Pager page={1} onPageChange={onPageChange} />)
    rerender(<Pager page={2} onPageChange={onPageChange} />)
    expect(screen.getByRole("status")).toHaveTextContent("11–20 of 100")
  })
})
