import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HashtagIcon, PackageIcon } from "@hugeicons/core-free-icons"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { DatabaseInlineTable } from "./database-inline-table"
import { moveLine } from "./database-lines-model"
import type { DatabaseColumn } from "./database-model"
import { DatabaseStackedRows } from "./database-stacked-rows"

const download = vi.hoisted(() => vi.fn())
vi.mock("@/lib/csv-download", () => ({ downloadCsv: download }))

type Row = { id: string; name: string; count: number }

const COLUMNS: DatabaseColumn<Row>[] = [
  {
    id: "name",
    label: "Name",
    icon: PackageIcon,
    width: 200,
    title: true,
    value: (row) => row.name,
    cell: (row) => <span>{row.name}</span>,
  },
  {
    id: "count",
    label: "Count",
    icon: HashtagIcon,
    width: 100,
    numeric: true,
    value: (row) => row.count,
    cell: (row) => <span>{row.count}</span>,
  },
]

const ROWS: Row[] = [
  { id: "a", name: "Cable", count: 2 },
  { id: "b", name: "Charger", count: 5 },
  { id: "c", name: "Case", count: 1 },
]

function Stacked() {
  const [rows, setRows] = useState(ROWS)
  return (
    <DatabaseStackedRows
      label="Lines"
      columns={COLUMNS}
      rows={rows}
      rowId={(row) => row.id}
      rowLabel={(row) => row.name}
      rowProps={(row) => ({ "data-kind": row.id })}
      empty="No lines yet."
      onMove={(id, to) => setRows((all) => moveLine(all, (r) => r.id, id, to))}
    />
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  download.mockClear()
})

function names() {
  return screen
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("data-row"))
}

describe("DatabaseStackedRows", () => {
  it("shows each column as a labelled row under the name", () => {
    render(<Stacked />)
    const first = screen.getAllByRole("listitem")[0]
    expect(first).toHaveAttribute("data-kind", "a")
    expect(first).toHaveTextContent("Cable")
    expect(first).toHaveTextContent("Count")
    expect(first).toHaveTextContent("2")
  })

  it("moves a line up and down, the ends turned off", async () => {
    const user = userEvent.setup()
    render(<Stacked />)
    expect(screen.getByRole("button", { name: "Move Cable up" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Move Case down" })
    ).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Move Cable down" }))
    expect(names()).toEqual(["b", "a", "c"])

    await user.click(screen.getByRole("button", { name: "Move Case up" }))
    expect(names()).toEqual(["b", "c", "a"])
  })
})

describe("DatabaseInlineTable", () => {
  it("downloads only the ticked rows", async () => {
    const user = userEvent.setup()
    render(
      <DatabaseInlineTable
        label="Lines"
        storageKey="inline-download-test"
        columns={COLUMNS}
        rows={ROWS}
        rowId={(row) => row.id}
        rowLabel={(row) => row.name}
        empty="No lines yet."
        download={{ noun: ["line", "lines"] }}
      />
    )
    expect(screen.queryByRole("toolbar")).toBeNull()

    await user.click(screen.getByRole("checkbox", { name: /Charger/ }))
    expect(
      screen.getByRole("toolbar", { name: "1 line selected" })
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Download" }))
    expect(download).toHaveBeenCalledTimes(1)
    const [filename, csv] = download.mock.calls[0] as [string, string]
    expect(filename).toMatch(/\.csv$/)
    expect(csv).toContain("Charger")
    expect(csv).not.toContain("Cable")
  })

  it("has no tick boxes without download", () => {
    render(
      <DatabaseInlineTable
        label="Lines"
        storageKey="inline-plain-test"
        columns={COLUMNS}
        rows={ROWS}
        rowId={(row) => row.id}
        rowLabel={(row) => row.name}
        empty="No lines yet."
      />
    )
    expect(screen.queryByRole("checkbox")).toBeNull()
  })
})
