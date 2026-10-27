import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

import { DataTableFrame } from "./data-table-frame"
import { SettlingRows } from "./settling-rows"
import { TablePager } from "./table-pager"

afterEach(cleanup)

function Pager({
  page,
  scope,
  pending = false,
  onPageChange = () => {},
}: {
  page: number
  scope?: string
  pending?: boolean
  onPageChange?: (page: number) => void
}) {
  return (
    <TablePager
      page={page}
      scope={scope}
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
  it("marks the table busy while rows settle, and the pressed pager control keeps focus", async () => {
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
    expect(region).toHaveAttribute("aria-busy", "true")
    // Nothing turns inert, so the pressed control keeps focus.
    expect(region).not.toHaveAttribute("inert")
    expect(next).toHaveFocus()
    expect(document.activeElement).not.toBe(document.body)
  })

  it("keeps focus on a column heading control that starts a new sort", async () => {
    const user = userEvent.setup()
    function Screen() {
      const [settling, setSettling] = useState(false)
      return (
        <SettlingRows settling={settling}>
          <DataTableFrame label="Rows" pager={<Pager page={1} />}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <button type="button" onClick={() => setSettling(true)}>
                      Sort by name
                    </button>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>
                    <button type="button">Open row</button>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </DataTableFrame>
        </SettlingRows>
      )
    }
    render(<Screen />)
    const heading = screen.getByRole("button", { name: "Sort by name" })
    heading.focus()
    await user.keyboard("{Enter}")
    expect(screen.getByRole("region", { name: "Rows" })).toHaveAttribute(
      "aria-busy",
      "true"
    )
    expect(heading).toHaveFocus()
    // The rows about to go take no clicks and no Tab stops.
    const row = screen.getByText("Open row")
    expect(row.closest("tbody")).toHaveAttribute("inert")
  })

  it("scrolls back to the top on a new page or scope and keeps the sideways scroll", () => {
    function Screen({ page, scope = "a" }: { page: number; scope?: string }) {
      return (
        <DataTableFrame
          label="Rows"
          pager={<Pager page={page} scope={scope} />}
        >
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
    // A new sort or filter stays on page 1 but starts at the first row.
    rerender(<Screen page={1} />)
    top = 90
    rerender(<Screen page={1} scope="b" />)
    expect(top).toBe(0)
  })

  it("does nothing special outside a frame", () => {
    const onPageChange = vi.fn()
    const { rerender } = render(<Pager page={1} onPageChange={onPageChange} />)
    rerender(<Pager page={2} onPageChange={onPageChange} />)
    expect(screen.getByRole("status")).toHaveTextContent("11–20 of 100")
  })
})
