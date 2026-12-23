import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { RecordPeekContext } from "@/components/record-peek-model"

import {
  PROPERTY_TYPES,
  propertyColumn,
  propertyProblem,
  type PropertySpec,
} from "./database-property"

afterEach(cleanup)

type Row = {
  name: string
  count: string
  price: string
  kind: string
  tags: string[]
  done: boolean
  supplier: { id: string; label: string } | null
  locked?: boolean
}

const ROW: Row = {
  name: "Charger",
  count: "4",
  price: "25.50",
  kind: "new",
  tags: ["fast"],
  done: false,
  supplier: { id: "s1", label: "Gulf Mobiles" },
}

const KINDS = [
  { value: "new", label: "New" },
  { value: "used", label: "Used" },
]

function show(spec: PropertySpec<Row>, row: Row = ROW) {
  const column = propertyColumn(spec)
  render(<>{column.cell(row, false)}</>)
  return column
}

describe("propertyProblem", () => {
  it("lets only figures into number, quantity and price", () => {
    expect(propertyProblem("number", "12")).toBeNull()
    expect(propertyProblem("number", "12.5")).toBeNull()
    expect(propertyProblem("number", "twelve")).toBe("Enter a number.")
    expect(propertyProblem("quantity", "1x")).toBe("Enter a number.")
    expect(propertyProblem("money", "QAR 5")).toMatch(/amount/)
  })

  it("checks an email and a link, and always allows blank", () => {
    expect(propertyProblem("email", "a@b.qa")).toBeNull()
    expect(propertyProblem("email", "nope")).toMatch(/email/)
    expect(propertyProblem("url", "https://kawave.app")).toBeNull()
    expect(propertyProblem("url", "kawave")).toMatch(/link/)
    expect(propertyProblem("number", "")).toBeNull()
    expect(propertyProblem("text", "anything")).toBeNull()
  })
})

describe("propertyColumn", () => {
  it("takes its icon, width and totals from the type", () => {
    const column = propertyColumn<Row>({
      type: "money",
      id: "price",
      label: "Price",
      read: (row) => row.price,
    })
    expect(column.icon).toBe(PROPERTY_TYPES.money.icon)
    expect(column.width).toBe(PROPERTY_TYPES.money.width)
    expect(column.numeric).toBe(true)
    expect(column.value(ROW)).toBe(25.5)
    expect(column.value({ ...ROW, price: "" })).toBeNull()
  })

  it("does not save a number that is not a number", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    show({
      type: "number",
      id: "count",
      label: "Count",
      read: (row) => row.count,
      save,
    })
    const field = screen.getByLabelText("Count")
    await user.clear(field)
    await user.type(field, "abc{Enter}")
    expect(save).not.toHaveBeenCalled()
    await user.clear(field)
    await user.type(field, "7{Enter}")
    expect(save).toHaveBeenCalledWith(ROW, "7")
  })

  it("runs the property's own check after the type's", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    show({
      type: "text",
      id: "name",
      label: "Name",
      read: (row) => row.name,
      check: (_row, next) => (next.length < 3 ? "Too short." : null),
      save,
    })
    const field = screen.getByLabelText("Name")
    await user.clear(field)
    await user.type(field, "ab{Enter}")
    expect(save).not.toHaveBeenCalled()
  })

  it("puts a scanned code in place of the saved one", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    show({
      type: "identifier",
      id: "barcode",
      label: "Barcode",
      read: () => "8806095299525",
      scanned: true,
      save,
    })
    const field = screen.getByLabelText<HTMLInputElement>("Barcode")
    await user.click(field)
    await waitFor(() => expect(field.selectionStart).toBe(0))
    await user.keyboard("036000291452{Enter}")
    expect(save).toHaveBeenCalledWith(ROW, "036000291452")
  })

  it("locks a field on a row that may not change", () => {
    show(
      {
        type: "text",
        id: "name",
        label: "Name",
        read: (row) => row.name,
        editable: (row) => !row.locked,
        save: vi.fn(),
      },
      { ...ROW, locked: true }
    )
    expect(screen.getByLabelText("Name")).toHaveAttribute("readonly")
  })

  it("shows text without a field when nothing saves it", () => {
    show({
      type: "identifier",
      id: "name",
      label: "Code",
      read: (row) => row.name,
    })
    expect(screen.queryByLabelText("Code")).toBeNull()
    expect(screen.getByText("Charger")).toHaveAttribute("dir", "ltr")
  })

  it("shows what a price says when it is not set", () => {
    show(
      {
        type: "money",
        id: "price",
        label: "Price",
        read: (row) => row.price,
        empty: "Manual",
      },
      { ...ROW, price: "" }
    )
    expect(screen.getByText("Manual")).toBeInTheDocument()
  })

  it("saves a choice", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    const column = show({
      type: "select",
      id: "kind",
      label: "Kind",
      options: KINDS,
      read: (row) => row.kind,
      save,
    })
    expect(column.preview?.(ROW)).toBe("New")
    await user.click(screen.getByRole("button", { name: /Kind/ }))
    await user.click(await screen.findByText("Used"))
    expect(save).toHaveBeenCalledWith(ROW, "used")
  })

  it("saves tags in the options' order", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    show({
      type: "multi_select",
      id: "tags",
      label: "Tags",
      options: [
        { value: "boxed", label: "Boxed" },
        { value: "fast", label: "Fast" },
      ],
      read: (row) => row.tags,
      save,
    })
    await user.click(screen.getByRole("button", { name: "Tags: Fast" }))
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "Boxed" })
    )
    expect(save).toHaveBeenCalledWith(ROW, ["boxed", "fast"])
  })

  it("saves a tick", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    show({
      type: "checkbox",
      id: "done",
      label: "Done",
      read: (row) => row.done,
      save,
    })
    await user.click(screen.getByRole("checkbox", { name: "Done" }))
    expect(save).toHaveBeenCalledWith(ROW, true)
  })

  it("shows a linked record as a chip that opens it over the page", async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    const column = propertyColumn<Row>({
      type: "relation",
      id: "supplier",
      label: "Supplier",
      read: (row) =>
        row.supplier ? { kind: "supplier", ...row.supplier } : null,
    })
    render(
      <RecordPeekContext.Provider
        value={{ target: null, open, close: vi.fn() }}
      >
        {column.cell(ROW, false)}
      </RecordPeekContext.Provider>
    )
    expect(column.value(ROW)).toBe("Gulf Mobiles")
    await user.click(screen.getByRole("button", { name: "Open Gulf Mobiles" }))
    expect(open).toHaveBeenCalledWith({
      kind: "supplier",
      id: "s1",
      register: "/suppliers",
    })
  })

  it("shows a name with no record to open as plain words", () => {
    const column = show({
      type: "relation",
      id: "supplier",
      label: "Supplier",
      read: () => [
        { id: "a", label: "Walk-in" },
        { id: "b", label: "Cash sale" },
      ],
    })
    expect(column.value(ROW)).toBe("Walk-in, Cash sale")
    expect(screen.getByText("Walk-in")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("links another record found by name and unlinks one", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    const column = propertyColumn<Row>({
      type: "relation",
      id: "supplier",
      label: "Supplier",
      read: (row) =>
        row.supplier ? [{ kind: "supplier", ...row.supplier }] : [],
      search: async () => [
        { kind: "supplier", id: "s1", label: "Gulf Mobiles" },
        { kind: "supplier", id: "s2", label: "Doha Parts" },
      ],
      save,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        {column.cell(ROW, false)}
      </QueryClientProvider>
    )
    await user.click(
      screen.getByRole("button", { name: "Supplier: Gulf Mobiles" })
    )
    // A record already linked is not offered again.
    await user.click(await screen.findByRole("option", { name: "Doha Parts" }))
    expect(save).toHaveBeenCalledWith(ROW, [
      { kind: "supplier", id: "s1", label: "Gulf Mobiles" },
      { kind: "supplier", id: "s2", label: "Doha Parts" },
    ])
    await user.click(
      screen.getByRole("button", { name: "Remove Gulf Mobiles" })
    )
    expect(save).toHaveBeenLastCalledWith(ROW, [])
  })

  it("marks a value the type refuses as it is typed and says why", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    show({
      type: "number",
      id: "count",
      label: "Count",
      read: (row) => row.count,
      save,
    })
    const field = screen.getByLabelText("Count")
    await user.clear(field)
    await user.type(field, "12a")
    expect(field.getAttribute("aria-invalid")).toBe("true")
    await screen.findByText("Enter a number.")
    const noteId = field.getAttribute("aria-describedby") ?? ""
    expect(document.getElementById(noteId)?.textContent).toContain(
      "Enter a number."
    )
    // Leaving the field keeps the record's own value: nothing is saved.
    await user.tab()
    expect(save).not.toHaveBeenCalled()
    await user.clear(field)
    await user.type(field, "12")
    expect(field.getAttribute("aria-invalid")).toBeNull()
  })

  it("shows an ID after its prefix, never as a field", () => {
    const column = propertyColumn<Row>({
      type: "unique_id",
      id: "job",
      label: "Job",
      read: () => "7",
      prefix: "JOB",
    })
    render(<>{column.cell(ROW, false)}</>)
    expect(screen.getByText("JOB-7")).toBeTruthy()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(column.type).toBe("number")
  })

  it("shows a lookup's values as words that filter as a list", () => {
    const column = propertyColumn<Row>({
      type: "lookup",
      id: "services",
      label: "Services",
      read: () => ["Battery swap", "Screen fit"],
    })
    render(<>{column.cell(ROW, false)}</>)
    expect(screen.getByText("Battery swap, Screen fit")).toBeTruthy()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(column.type).toBe("relation")
    expect(column.filterValue?.(ROW)).toEqual(["Battery swap", "Screen fit"])
  })

  it("shows a rollup as a figure, an amount when it adds money", () => {
    const count = propertyColumn<Row>({
      type: "rollup",
      id: "visits",
      label: "Visits",
      read: () => "3",
    })
    const spent = propertyColumn<Row>({
      type: "rollup",
      id: "spent",
      label: "Spent",
      read: () => "160",
      money: true,
    })
    render(
      <>
        {count.cell(ROW, false)}
        {spent.cell(ROW, false)}
      </>
    )
    expect(screen.getByText("3")).toBeTruthy()
    expect(screen.getByText(/160/)).toBeTruthy()
    expect(spent.format?.(160)).toMatch(/160/)
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(count.type).toBe("number")
    expect(spent.type).toBe("money")
  })

  it("names people as plain chips and adds one found by name", async () => {
    const user = userEvent.setup()
    const save = vi.fn()
    const column = propertyColumn<Row>({
      type: "person",
      id: "owner",
      label: "Owner",
      read: () => [{ id: "u1", label: "Sara" }],
      search: async () => [
        { id: "u1", label: "Sara" },
        { id: "u2", label: "Omar" },
      ],
      save,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        {column.cell(ROW, false)}
      </QueryClientProvider>
    )
    expect(column.preview?.(ROW)).toBe("Sara")
    await user.click(screen.getByRole("button", { name: "Owner: Sara" }))
    expect(screen.getByLabelText("Find a person")).toBeTruthy()
    await user.click(await screen.findByRole("option", { name: "Omar" }))
    expect(save).toHaveBeenCalledWith(ROW, [
      { id: "u1", label: "Sara" },
      { id: "u2", label: "Omar" },
    ])
  })

  it("shows a date through the shop's date format, or its own", () => {
    const column = propertyColumn<Row>({
      type: "date",
      id: "on",
      label: "On",
      read: () => "2026-11-14",
      format: (value) => `on ${value}`,
    })
    expect(column.preview?.(ROW)).toBe("on 2026-11-14")
    expect(column.value(ROW)).toBe("2026-11-14")
  })
})
