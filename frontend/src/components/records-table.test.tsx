import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { RecordsTable } from "./records-table"

function renderLinkedTable() {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <RecordsTable
        rows={[{ id: "d1", doc_number: "SI-1" }]}
        emptyTitle="None"
        emptyDescription="Empty"
        rowLink={(row) => ({
          to: "/documents/$documentId",
          params: { documentId: row.id },
        })}
        columns={[
          { id: "number", header: "Number", cell: (row) => row.doc_number },
        ]}
      />
    ),
  })
  const documentRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/documents/$documentId",
    component: () => <p>Document page</p>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([listRoute, documentRoute]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("RecordsTable", () => {
  it("turns sortable headings into buttons that report their key", async () => {
    const onSortChange = vi.fn()
    const columns = [
      {
        id: "name",
        header: "Name",
        sortKey: "name",
        cell: (row: { name: string }) => row.name,
      },
      { id: "note", header: "Note", cell: () => "" },
    ]
    render(
      <RecordsTable
        rows={[{ id: "a", name: "First" }]}
        emptyTitle="None"
        emptyDescription="Empty"
        columns={columns}
        sort={{ key: "name", direction: "asc" }}
        onSortChange={onSortChange}
      />
    )
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute(
      "aria-sort",
      "ascending"
    )
    const note = screen.getByRole("columnheader", { name: "Note" })
    expect(note).not.toHaveAttribute("aria-sort")
    expect(note.querySelector("button")).toBeNull()
    // Headings are labels, not records: the header row has no hover fill.
    expect(note.closest("thead")).toHaveClass("[&_tr]:hover:bg-transparent")
    await userEvent.click(screen.getByRole("button", { name: "Sort by Name" }))
    expect(onSortChange).toHaveBeenCalledWith("name")
  })

  it("draws no lines under the header or between rows when dividers is off", () => {
    const columns = [
      { id: "name", header: "Name", cell: (row: { name: string }) => row.name },
    ]
    const rows = [
      { id: "a", name: "First" },
      { id: "b", name: "Second" },
    ]
    const { rerender } = render(
      <RecordsTable
        rows={rows}
        emptyTitle="None"
        emptyDescription="Empty"
        columns={columns}
      />
    )
    const first = () =>
      screen.getByRole("cell", { name: "First" }).closest("tr")
    const header = () =>
      screen.getByRole("columnheader", { name: "Name" }).closest("thead")
    expect(first()).toHaveAttribute("data-variant", "default")
    expect(header()).toHaveAttribute("data-variant", "default")
    rerender(
      <RecordsTable
        rows={rows}
        emptyTitle="None"
        emptyDescription="Empty"
        columns={columns}
        dividers={false}
      />
    )
    expect(first()).toHaveAttribute("data-variant", "borderless")
    expect(first()).toHaveClass("border-0")
    expect(header()).toHaveAttribute("data-variant", "borderless")
    expect(header()).toHaveClass("[&_tr]:border-0")
  })

  it("retains edited values and input focus when records reorder and columns change identity", async () => {
    const user = userEvent.setup()
    const records = [
      { id: "a", name: "First" },
      { id: "b", name: "Second" },
    ]
    const table = (rows: typeof records) => (
      <RecordsTable
        rows={rows}
        emptyTitle="No records"
        emptyDescription="Add a record."
        columns={[
          {
            id: "name",
            header: "Name",
            cell: (row) => (
              <input aria-label={row.id} defaultValue={row.name} />
            ),
          },
        ]}
      />
    )
    const { rerender } = render(table(records))
    const firstInput = screen.getByRole("textbox", { name: "a" })
    await user.clear(firstInput)
    await user.type(firstInput, "Edited first")
    rerender(table([...records].reverse()))
    expect(screen.getByRole("textbox", { name: "a" })).toBe(firstInput)
    expect(firstInput).toHaveValue("Edited first")
    expect(firstInput).toHaveFocus()
    expect(screen.getByRole("textbox", { name: "b" })).toHaveValue("Second")
  })

  it("opens a row on click but not from its own controls, and marks the selected row", async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    render(
      <RecordsTable
        rows={[
          { id: "a", name: "First" },
          { id: "b", name: "Second" },
        ]}
        emptyTitle="None"
        emptyDescription="Empty"
        onRowClick={onRowClick}
        selectedRowId="b"
        columns={[
          { id: "name", header: "Name", cell: (row) => row.name },
          {
            id: "action",
            header: "Action",
            cell: (row) => <button type="button">Edit {row.name}</button>,
          },
        ]}
      />
    )
    await user.click(screen.getByText("First"))
    expect(onRowClick).toHaveBeenCalledWith({ id: "a", name: "First" })
    await user.click(screen.getByRole("button", { name: "Edit Second" }))
    expect(onRowClick).toHaveBeenCalledOnce()
    expect(screen.getByText("Second").closest("tr")).toHaveAttribute(
      "data-state",
      "selected"
    )
    expect(screen.getByText("First").closest("tr")).not.toHaveAttribute(
      "data-state"
    )
  })

  it("navigates with a real Open link from keyboard", async () => {
    const user = userEvent.setup()
    renderLinkedTable()
    const link = await screen.findByRole("link", { name: "Open" })
    expect(link).toHaveAttribute("href", "/documents/d1")
    link.focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })

  it("keeps long identity cells recoverable and money cells aligned", () => {
    render(
      <RecordsTable
        rows={[
          { id: "d1", identity: "Long IMEI 123456789012345", amount: "100.00" },
        ]}
        emptyTitle="None"
        emptyDescription="Empty"
        columns={[
          {
            id: "identity",
            header: "Identity",
            cell: (row) => row.identity,
            width: "identity",
            wrap: true,
          },
          {
            id: "amount",
            header: "Amount",
            cell: (row) => row.amount,
            width: "money",
            numeric: true,
          },
        ]}
      />
    )
    const identityCell = screen.getByText(/Long IMEI/).closest("td")
    expect(identityCell).toHaveClass("min-w-56", "whitespace-normal")
    expect(identityCell).not.toHaveClass("truncate")
    expect(screen.getByRole("columnheader", { name: "Identity" })).toHaveClass(
      "min-w-56"
    )
    expect(screen.getByText("100.00").closest("td")).toHaveClass(
      "w-32",
      "text-end",
      "tabular-nums"
    )
  })
})
