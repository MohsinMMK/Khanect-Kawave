import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HashtagIcon, PackageIcon } from "@hugeicons/core-free-icons"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import {
  DatabaseNumberCell,
  DatabasePickerCell,
  DatabaseQuantityCell,
} from "./database-cells"
import { moveLine } from "./database-lines-model"
import { DatabaseLinesTable } from "./database-lines-table"
import type { DatabaseColumn } from "./database-model"

type Line = { id: string; item: string; quantity: string }

const OPTIONS = [
  { value: "cable", label: "Cable" },
  { value: "charger", label: "Charger" },
]

function columns(
  lines: readonly Line[],
  change: (id: string, patch: Partial<Line>) => void
): DatabaseColumn<Line>[] {
  const place = (line: Line) => lines.indexOf(line) + 1
  return [
    {
      id: "item",
      label: "Item",
      icon: PackageIcon,
      width: 240,
      title: true,
      value: (line) => line.item || null,
      cell: (line) => (
        <DatabasePickerCell
          title
          label={`Item ${place(line)}`}
          value={line.item}
          options={OPTIONS}
          onChange={(item) => change(line.id, { item })}
        />
      ),
    },
    {
      id: "quantity",
      label: "Quantity",
      icon: HashtagIcon,
      width: 120,
      numeric: true,
      value: (line) => Number(line.quantity) || null,
      cell: (line) => (
        <DatabaseQuantityCell
          label={`Quantity ${place(line)}`}
          value={line.quantity}
          onChange={(quantity) => change(line.id, { quantity })}
        />
      ),
    },
  ]
}

function Lines({
  readOnly = false,
  start,
}: {
  readOnly?: boolean
  start: Line[]
}) {
  const [lines, setLines] = useState(start)
  const change = (id: string, patch: Partial<Line>) =>
    setLines((all) =>
      all.map((line) => (line.id === id ? { ...line, ...patch } : line))
    )
  return (
    <DatabaseLinesTable
      label="Lines"
      storageKey={`lines-test-${readOnly}`}
      columns={columns(lines, change)}
      rows={lines}
      rowId={(line) => line.id}
      rowLabel={(_line, index) => `line ${index + 1}`}
      readOnly={readOnly}
      errors={(line) => ({
        quantity: line.quantity === "0" ? "Enter a quantity above 0." : "",
      })}
      lineError={(line) =>
        line.item === "charger" && line.quantity === "9"
          ? "Only 3 chargers in stock."
          : undefined
      }
      onAdd={() =>
        setLines((all) => [
          ...all,
          { id: `new-${all.length}`, item: "", quantity: "" },
        ])
      }
      onRemove={(id) => setLines((all) => all.filter((l) => l.id !== id))}
      canRemove={() => lines.length > 1}
      onMove={(id, to) => setLines((all) => moveLine(all, (l) => l.id, id, to))}
    />
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("DatabaseLinesTable", () => {
  it("adds, edits, checks and removes lines", async () => {
    const user = userEvent.setup()
    render(<Lines start={[{ id: "a", item: "cable", quantity: "1" }]} />)
    expect(screen.getByRole("button", { name: "Remove line 1" })).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Add line" }))
    await user.click(screen.getByRole("combobox", { name: "Item 2" }))
    await user.click(await screen.findByRole("option", { name: "Charger" }))
    expect(screen.getByRole("combobox", { name: "Item 2" })).toHaveValue(
      "Charger"
    )

    const quantity = screen.getByLabelText("Quantity 2")
    await user.type(quantity, "0")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a quantity above 0."
    )
    expect(quantity).toHaveAttribute("aria-invalid", "true")
    // Escape puts back what the cell had when it was entered.
    await user.keyboard("{Escape}")
    expect(quantity).toHaveValue("")
    expect(screen.queryByRole("alert")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Remove line 2" }))
    expect(screen.queryByRole("combobox", { name: "Item 2" })).toBeNull()
  })

  it("shows a posted document's lines read only", () => {
    render(
      <Lines
        readOnly
        start={[
          { id: "a", item: "cable", quantity: "2.000" },
          { id: "b", item: "charger", quantity: "1" },
        ]}
      />
    )
    expect(screen.getByText("Cable")).toBeInTheDocument()
    expect(screen.getByText("2")).toBeInTheDocument()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("button", { name: "Add line" })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Move/ })).toBeNull()
  })

  it("shows a line-wide problem under the line's name", async () => {
    const user = userEvent.setup()
    render(<Lines start={[{ id: "a", item: "charger", quantity: "" }]} />)
    expect(screen.queryByRole("alert")).toBeNull()
    await user.type(screen.getByLabelText("Quantity 1"), "9")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only 3 chargers in stock."
    )
    expect(screen.getByRole("combobox", { name: "Item 1" })).toHaveAttribute(
      "aria-invalid",
      "true"
    )
  })

  it("a plain Enter in a draft figure submits its form once", async () => {
    const user = userEvent.setup()
    const submit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault()
    )
    function Draft() {
      const [value, setValue] = useState("")
      return (
        <form onSubmit={submit}>
          <DatabaseNumberCell label="Price" value={value} onChange={setValue} />
        </form>
      )
    }
    render(<Draft />)
    await user.type(screen.getByLabelText("Price"), "12{Enter}")
    expect(submit).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText("Price")).toHaveValue("12")
    expect(screen.getByLabelText("Price")).toHaveFocus()
  })

  it("a plain Enter in a posting sheet's figure never posts it", async () => {
    const user = userEvent.setup()
    const submit = vi.fn((event: { preventDefault: () => void }) =>
      event.preventDefault()
    )
    function Posting() {
      const [value, setValue] = useState("")
      return (
        <form onSubmit={submit}>
          <fieldset onKeyDown={keepEnterFromPosting}>
            <DatabaseNumberCell
              label="Quantity"
              value={value}
              onChange={setValue}
            />
          </fieldset>
        </form>
      )
    }
    render(<Posting />)
    await user.type(screen.getByLabelText("Quantity"), "2{Enter}")
    await Promise.resolve()
    expect(submit).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Quantity")).toHaveValue("2")
  })

  it("a plain Enter in a saved figure saves it", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    render(<DatabaseNumberCell label="Price" value="10" onSave={save} />)
    const price = screen.getByLabelText("Price")
    await user.clear(price)
    await user.type(price, "15{Enter}")
    expect(save).toHaveBeenCalledWith("15")
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("clears a picker through its empty choice", async () => {
    const user = userEvent.setup()
    const change = vi.fn()
    render(
      <DatabasePickerCell
        label="Supplier"
        value="cable"
        options={OPTIONS}
        emptyValueLabel="No supplier"
        onChange={change}
      />
    )
    await user.click(screen.getByRole("combobox", { name: "Supplier" }))
    await user.click(await screen.findByRole("option", { name: "No supplier" }))
    expect(change).toHaveBeenCalledWith("")
  })

  it("moves a line to its new place", () => {
    const lines = ["a", "b", "c"].map((id) => ({ id }))
    expect(
      moveLine(lines, (line) => line.id, "a", 2).map((line) => line.id)
    ).toEqual(["b", "c", "a"])
    expect(
      moveLine(lines, (line) => line.id, "c", 0).map((line) => line.id)
    ).toEqual(["c", "a", "b"])
  })
})
