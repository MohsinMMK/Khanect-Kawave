import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"

import { RecordsTable } from "./records-table"

function renderLinkedTable(
  options: { pinFirstColumn?: boolean; scrollHint?: boolean } = {}
) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => (
      <RecordsTable
        rows={[{ id: "d1", doc_number: "SI-1" }]}
        emptyTitle="None"
        emptyDescription="Empty"
        pinFirstColumn={options.pinFirstColumn}
        scrollHint={options.scrollHint}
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

  it("opens a column menu from each heading to sort, move and hide", async () => {
    const menu = { onSort: vi.fn(), onMove: vi.fn(), onHide: vi.fn() }
    const columns = [
      {
        id: "name",
        header: "Name",
        sortKey: "name",
        cell: (row: { name: string }) => row.name,
      },
      { id: "note", header: "Note", hideable: true, cell: () => "" },
    ]
    render(
      <RecordsTable
        rows={[{ id: "a", name: "First" }]}
        emptyTitle="None"
        emptyDescription="Empty"
        columns={columns}
        sort={{ key: "name", direction: "asc" }}
        columnMenu={menu}
        footer="Total: 1 account"
      />
    )
    expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute(
      "aria-sort",
      "ascending"
    )
    await userEvent.click(
      screen.getByRole("button", { name: "Name column options" })
    )
    expect(
      await screen.findByRole("menuitemradio", { name: "Ascending" })
    ).toHaveAttribute("aria-checked", "true")
    // The first column cannot move further left; the name cannot be hidden.
    expect(
      await screen.findByRole("menuitem", { name: "Move left" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(screen.queryByRole("menuitem", { name: "Hide column" })).toBeNull()
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: "Descending" })
    )
    expect(menu.onSort).toHaveBeenCalledWith("name", "desc")
    await userEvent.click(
      screen.getByRole("button", { name: "Name column options" })
    )
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: "No sorting" })
    )
    expect(menu.onSort).toHaveBeenLastCalledWith("name", null)

    // A heading that cannot sort still moves and hides.
    await userEvent.click(
      screen.getByRole("button", { name: "Note column options" })
    )
    expect(screen.queryByRole("menuitemradio")).toBeNull()
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Move left" })
    )
    expect(menu.onMove).toHaveBeenCalledWith("note", -1)
    await userEvent.click(
      screen.getByRole("button", { name: "Note column options" })
    )
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Hide column" })
    )
    expect(menu.onHide).toHaveBeenCalledWith("note")

    expect(
      screen.getByText("Total: 1 account").closest("tfoot")
    ).toHaveAttribute("data-variant", "register")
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

  it("opens a row on click but not from its own controls, marks the selected row and navigates with a real Open link from keyboard", async () => {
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

    cleanup()
    renderLinkedTable()
    const link = await screen.findByRole("link", { name: "Open" })
    expect(link).toHaveAttribute("href", "/documents/d1")
    link.focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByText("Document page")).toBeInTheDocument()
  })

  it("keeps the phone edge fade when a row link stops the first column pinning", async () => {
    const { container } = renderLinkedTable({
      pinFirstColumn: true,
      scrollHint: true,
    })
    await screen.findByRole("link", { name: "Open" })
    // A fitted table scrolls in its frame, which carries the fade.
    const scroller = container.querySelector("[data-slot='table-fit']")
    expect(scroller).toHaveClass("max-md:scroll-fade-x")
    expect(scroller).not.toHaveClass("scroll-fade-x")
    expect(container.querySelector("[data-pinned]")).toBeNull()
  })

  it("draws grid lines and fits the page in a labelled scroll frame with the pager under it", () => {
    const { container } = render(
      <RecordsTable
        rows={[{ id: "a", name: "First" }]}
        caption="Accounts"
        columns={[{ id: "name", header: "Name", cell: (row) => row.name }]}
        pager={<p>Pager here</p>}
      />
    )
    const frame = screen.getByRole("region", { name: "Accounts" })
    expect(frame).toHaveAttribute("data-slot", "table-fit")
    expect(frame).toHaveAttribute("tabindex", "0")
    expect(frame).toHaveClass("overflow-auto", "rounded-xl", "border")
    // The table sits in the frame, which scrolls it; its own container does not.
    const table = screen.getByRole("table")
    expect(frame).toContainElement(table)
    expect(table).toHaveClass("border-separate", "border-spacing-0")
    expect(table).toHaveClass(
      "[&_td]:border-b",
      "[&_td:not(:last-child)]:border-e"
    )
    expect(table).toHaveClass("[&_thead_th]:sticky", "[&_thead_th]:top-0")
    expect(
      container.querySelector("[data-slot='table-container']")
    ).not.toHaveClass("overflow-x-auto")
    // The pager follows the frame inside the same fit group.
    expect(frame.nextElementSibling).toHaveTextContent("Pager here")
    // Rows hover with the grid style, not a rounded cell fill.
    expect(screen.getByText("First").closest("tr")).not.toHaveAttribute(
      "data-variant",
      "borderless"
    )
    expect(screen.getByText("First").closest("td")?.className).not.toContain(
      "rounded"
    )
  })

  it("keeps the grid but not the frame or pager when fit is off (tables in sheets)", () => {
    const { container } = render(
      <RecordsTable
        fit={false}
        rows={[{ id: "a", name: "First" }]}
        caption="Lines"
        columns={[{ id: "name", header: "Name", cell: (row) => row.name }]}
        pager={<p>Pager here</p>}
      />
    )
    expect(container.querySelector("[data-slot='table-fit']")).toBeNull()
    expect(screen.queryByText("Pager here")).toBeNull()
    const scroller = container.querySelector("[data-slot='table-container']")
    expect(scroller).toHaveClass("overflow-x-auto", "rounded-xl", "border")
    expect(screen.getByRole("table")).toHaveClass("border-separate")
    // Without a frame the headings do not stick.
    expect(screen.getByRole("table")).not.toHaveClass("[&_thead_th]:sticky")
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

  it("shows an empty title alone, and nothing when the caller owns the empty state", () => {
    const columns = [
      { id: "name", header: "Name", cell: (row: { id: string }) => row.id },
    ]
    const { container } = render(
      <RecordsTable rows={[]} columns={columns} emptyTitle="No records yet" />
    )
    expect(screen.getByText("No records yet")).toBeInTheDocument()
    expect(container.querySelector("[data-slot='empty-description']")).toBe(
      null
    )
    cleanup()

    const owned = render(<RecordsTable rows={[]} columns={columns} />)
    expect(owned.container).toBeEmptyDOMElement()
  })

  it("leaves the link cell blank for a row with nowhere to go", async () => {
    const rootRoute = createRootRoute({ component: () => <Outlet /> })
    const listRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => (
        <RecordsTable
          rows={[
            { id: "r1", documentId: "d1", label: "SI-1" },
            { id: "r2", documentId: null, label: "Opening stock" },
          ]}
          rowLink={(row) =>
            row.documentId
              ? {
                  to: "/documents/$documentId",
                  params: { documentId: row.documentId },
                }
              : null
          }
          rowLinkColumn={{ header: "Document", label: (row) => row.label }}
          columns={[{ id: "label", header: "Entry", cell: (row) => row.label }]}
        />
      ),
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([listRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    })
    render(<RouterProvider router={router} />)

    expect(await screen.findByRole("link", { name: "SI-1" })).toHaveAttribute(
      "href",
      "/documents/d1"
    )
    const blankRow = screen.getAllByRole("row")[2]
    const cells = blankRow.querySelectorAll("td")
    // Two cells keep the row aligned under Document and Entry.
    expect(cells).toHaveLength(2)
    expect(cells[0]).toBeEmptyDOMElement()
    expect(cells[1]).toHaveTextContent("Opening stock")
    expect(screen.getAllByRole("link")).toHaveLength(1)
  })
})
