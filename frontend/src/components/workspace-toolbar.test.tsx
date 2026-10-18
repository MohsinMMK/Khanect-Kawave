import { useState } from "react"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { Invoice01Icon } from "@hugeicons/core-free-icons"

import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarProps,
} from "./workspace-toolbar"

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Reports a fixed header width through ResizeObserver, as a narrow pane would. */
function stubHeaderWidth(width: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe() {
        this.callback(
          [
            {
              borderBoxSize: [{ inlineSize: width, blockSize: 36 }],
            } as unknown as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver
        )
      }
      unobserve() {}
      disconnect() {}
    }
  )
}

const onSearch = vi.fn()
const onClearFilters = vi.fn()
const onMore = vi.fn()
const onPrimary = vi.fn()
const onClearChip = vi.fn()

function Fixture(overrides: Partial<WorkspaceToolbarProps> = {}) {
  const [query, setQuery] = useState("")
  return (
    <Tabs defaultValue="all">
      <WorkspaceToolbar
        title="Items"
        view={
          <TabsList variant="toolbar" aria-label="Items view">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="archived">Archived</TabsTrigger>
          </TabsList>
        }
        search={{
          label: "Search items",
          placeholder: "Search items or codes",
          value: query,
          onValueChange: (value) => {
            setQuery(value)
            onSearch(value)
          },
        }}
        filters={{
          appliedCount: 0,
          onClear: onClearFilters,
          children: (
            <Field>
              <FieldLabel htmlFor="fixture-brand">Brand</FieldLabel>
              <Input id="fixture-brand" />
            </Field>
          ),
        }}
        moreActions={[
          { label: "Print labels", onSelect: onMore, shortcut: "Alt+P" },
        ]}
        primaryAction={{
          label: "Add item",
          shortLabel: "Add",
          onClick: onPrimary,
        }}
        {...overrides}
      />
    </Tabs>
  )
}

describe("WorkspaceToolbar", () => {
  it("lays the title, view switch, search, Filters, More and the action on one line on desktop", async () => {
    const user = userEvent.setup()
    render(<Fixture />)

    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-layout", "one-line")
    expect(
      within(header).getByRole("heading", { level: 1, name: "Items" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("tablist", { name: "Items view" })
    ).toBeInTheDocument()
    const search = within(header).getByRole("textbox", { name: "Search items" })
    expect(search).toHaveAttribute("placeholder", "Search items or codes")
    expect(search).toHaveAttribute("aria-keyshortcuts", "/")
    expect(
      within(header).getByRole("button", { name: "Filters" })
    ).toHaveTextContent("Filters")
    expect(
      within(header).getByRole("button", { name: "More" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("button", { name: "Add item" })
    ).toBeInTheDocument()
    // No phone sidebar trigger and no second row on one line.
    expect(screen.queryByRole("button", { name: "Toggle Sidebar" })).toBeNull()
    expect(
      document.querySelector('[data-slot="workspace-toolbar-row"]')
    ).toBeNull()

    await user.click(screen.getByRole("button", { name: "Add item" }))
    expect(onPrimary).toHaveBeenCalledOnce()
    await user.click(screen.getByRole("button", { name: "More" }))
    const item = await screen.findByRole("menuitem", { name: /Print labels/ })
    expect(item).toHaveTextContent("Alt+P")
    await user.click(item)
    expect(onMore).toHaveBeenCalledOnce()
  })

  it("uses two rows on phones: trigger, title, search button and actions, then the view switch and Filters", () => {
    vi.stubGlobal("innerWidth", 390)
    render(<Fixture />)

    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-layout", "compact")
    expect(
      within(header).getByRole("button", { name: "Toggle Sidebar" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("heading", { level: 1, name: "Items" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("button", { name: "Search items" })
    ).toHaveAttribute("aria-keyshortcuts", "/")
    expect(screen.queryByRole("textbox", { name: "Search items" })).toBeNull()
    expect(
      within(header).getByRole("button", { name: "More" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("button", { name: "Add item" })
    ).toBeInTheDocument()

    const row = document.querySelector('[data-slot="workspace-toolbar-row"]')
    expect(row).not.toBeNull()
    expect(
      within(row as HTMLElement).getByRole("tablist", { name: "Items view" })
    ).toBeInTheDocument()
    expect(
      within(row as HTMLElement).getByRole("button", { name: "Filters" })
    ).not.toHaveTextContent("Filters")
    expect(within(header).queryByRole("tablist")).toBeNull()
  })

  it("goes compact in a narrow desktop pane from the header's own width", () => {
    stubHeaderWidth(600)
    const { unmount } = render(<Fixture />)
    expect(screen.getByRole("banner")).toHaveAttribute("data-layout", "compact")
    // The sidebar trigger exists for phones only; desktop panes hide it.
    expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toHaveClass(
      "md:hidden"
    )
    unmount()

    stubHeaderWidth(1000)
    render(<Fixture />)
    expect(screen.getByRole("banner")).toHaveAttribute(
      "data-layout",
      "one-line"
    )
    expect(screen.getByRole("button", { name: "Filters" })).toHaveTextContent(
      "Filters"
    )
  })

  it("shortens the search hint and drops the Filters label on a tight one-line header", () => {
    stubHeaderWidth(800)
    render(<Fixture />)
    expect(screen.getByRole("banner")).toHaveAttribute(
      "data-layout",
      "one-line"
    )
    expect(
      screen.getByRole("textbox", { name: "Search items" })
    ).toHaveAttribute("placeholder", "Search")
    expect(
      screen.getByRole("button", { name: "Filters" })
    ).not.toHaveTextContent("Filters")
  })

  it("gives a many-view register its own view row, with actions after Filters on phones", () => {
    const sortButton = <button type="button" aria-label="Sort and columns" />
    const { unmount } = render(
      <Fixture viewRow titleIcon={Invoice01Icon} actions={sortButton} />
    )

    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-layout", "view-row")
    expect(
      within(header).getByRole("heading", { level: 1, name: "Items" })
    ).toBeInTheDocument()
    // More sits beside the title, after its icon, apart from the primary action.
    const heading = header.querySelector(
      '[data-slot="workspace-toolbar-title"]'
    ) as HTMLElement
    expect(
      heading.querySelector('[data-slot="workspace-title-icon"]')
    ).not.toBeNull()
    expect(
      within(heading).getByRole("button", { name: "More" })
    ).toBeInTheDocument()
    expect(
      within(heading).queryByRole("button", { name: "Add item" })
    ).toBeNull()
    expect(
      within(header).getByRole("button", { name: "Add item" })
    ).toBeInTheDocument()
    expect(within(header).queryByRole("tablist")).toBeNull()
    const row = document.querySelector(
      '[data-slot="workspace-toolbar-row"]'
    ) as HTMLElement
    expect(
      within(row).getByRole("tablist", { name: "Items view" })
    ).toBeInTheDocument()
    expect(
      within(row).getByRole("textbox", { name: "Search items" })
    ).toHaveAttribute("placeholder", "Search")
    expect(within(row).getByRole("button", { name: "Filters" })).toBeVisible()
    expect(
      within(row).getByRole("button", { name: "Sort and columns" })
    ).toBeInTheDocument()
    unmount()

    vi.stubGlobal("innerWidth", 390)
    render(<Fixture viewRow actions={sortButton} />)
    const phoneHeader = screen.getByRole("banner")
    expect(phoneHeader).toHaveAttribute("data-layout", "compact")
    expect(
      within(phoneHeader).getByRole("button", { name: "Search items" })
    ).toBeInTheDocument()
    expect(
      within(phoneHeader).queryByRole("button", { name: "Sort and columns" })
    ).toBeNull()
    expect(
      within(
        phoneHeader.querySelector(
          '[data-slot="workspace-toolbar-title"]'
        ) as HTMLElement
      ).getByRole("button", { name: "More" })
    ).toBeInTheDocument()
    const phoneRow = document.querySelector(
      '[data-slot="workspace-toolbar-row"]'
    ) as HTMLElement
    expect(
      within(phoneRow).getByRole("button", { name: "Sort and columns" })
    ).toBeInTheDocument()
  })

  it("omits the second row when a phone page has no view switch or filters", () => {
    vi.stubGlobal("innerWidth", 390)
    render(<Fixture view={undefined} filters={undefined} />)
    expect(screen.getByRole("banner")).toHaveAttribute("data-layout", "compact")
    expect(
      document.querySelector('[data-slot="workspace-toolbar-row"]')
    ).toBeNull()
  })

  it("opens the phone search over the title, keeps the query as a chip and returns focus", async () => {
    vi.stubGlobal("innerWidth", 390)
    const user = userEvent.setup()
    render(<Fixture />)

    await user.click(screen.getByRole("button", { name: "Search items" }))
    const search = screen.getByRole("textbox", { name: "Search items" })
    expect(search).toHaveFocus()
    expect(search).toHaveAttribute("placeholder", "Search items or codes")
    // The page keeps its heading for screen readers while the field covers it.
    expect(
      screen.getByRole("heading", { level: 1, name: "Items" })
    ).toHaveClass("sr-only")
    expect(screen.queryByRole("button", { name: "Toggle Sidebar" })).toBeNull()

    await user.type(search, "Galaxy{Enter}")
    const trigger = screen.getByRole("button", {
      name: "Search items (searching for Galaxy)",
    })
    expect(trigger).toHaveFocus()
    expect(
      screen.getByRole("heading", { level: 1, name: "Items" })
    ).toBeInTheDocument()
    const chips = screen.getByRole("group", { name: "Applied filters" })
    await user.click(
      within(chips).getByRole("button", { name: "Clear search: Galaxy" })
    )
    expect(onSearch).toHaveBeenLastCalledWith("")
    expect(screen.queryByRole("group", { name: "Applied filters" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Search items" }))
    await user.keyboard("{Escape}")
    expect(screen.getByRole("button", { name: "Search items" })).toHaveFocus()

    await user.click(screen.getByRole("button", { name: "Search items" }))
    await user.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Search items" })).toHaveFocus()
    )
  })

  it("closes an empty phone search when focus leaves it", async () => {
    vi.stubGlobal("innerWidth", 390)
    const user = userEvent.setup()
    render(<Fixture />)
    await user.click(screen.getByRole("button", { name: "Search items" }))
    expect(screen.getByRole("textbox", { name: "Search items" })).toHaveFocus()
    // Done is part of the search row, so moving to it keeps the field open.
    await user.tab()
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole("textbox", { name: "Search items" })).toHaveFocus()
    await user.click(document.body)
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Search items" })).toBeNull()
    )
    expect(
      screen.getByRole("heading", { level: 1, name: "Items" })
    ).toBeInTheDocument()
  })

  it("counts applied filters on the Filters button and clears them from the popover", async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        filters={{
          appliedCount: 2,
          onClear: onClearFilters,
          children: (
            <Field>
              <FieldLabel htmlFor="fixture-brand">Brand</FieldLabel>
              <Input id="fixture-brand" />
            </Field>
          ),
        }}
      />
    )
    const trigger = screen.getByRole("button", { name: "Filters (2 applied)" })
    expect(trigger).toHaveTextContent("2")
    await user.click(trigger)
    const dialog = await screen.findByRole("dialog", { name: "Filters" })
    expect(
      within(dialog).getByRole("textbox", { name: "Brand" })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Clear filters" })
    )
    expect(onClearFilters).toHaveBeenCalledOnce()
  })

  it("shows applied filters as removable chips under either layout", async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        chips={[
          {
            key: "brand",
            kind: "Brand",
            label: "Apple",
            clearLabel: "Clear brand filter",
            onClear: onClearChip,
          },
        ]}
      />
    )
    const chips = screen.getByRole("group", { name: "Applied filters" })
    const chip = within(chips).getByRole("button", {
      name: "Clear brand filter: Apple",
    })
    expect(chip).toHaveTextContent("Brand")
    expect(chip).toHaveTextContent("Apple")
    await user.click(chip)
    expect(onClearChip).toHaveBeenCalledOnce()
  })

  it("puts a Back link in place of the phone sidebar trigger and keeps it on desktop", () => {
    vi.stubGlobal("innerWidth", 390)
    const leading = (
      <a href="/items" aria-label="Back to items">
        Back
      </a>
    )
    const { unmount } = render(
      <Fixture leading={leading} view={undefined} filters={undefined} />
    )
    expect(
      screen.getByRole("link", { name: "Back to items" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Toggle Sidebar" })).toBeNull()
    unmount()

    vi.unstubAllGlobals()
    render(<Fixture leading={leading} />)
    expect(
      screen.getByRole("link", { name: "Back to items" })
    ).toBeInTheDocument()
  })

  it("renders a route primary action as a link styled as the primary button", () => {
    render(
      <Fixture
        primaryAction={{
          label: "New invoice",
          shortLabel: "New",
          render: <a href="/invoices/new" />,
        }}
      />
    )
    const link = screen.getByRole("link", { name: "New invoice" })
    expect(link).toHaveAttribute("href", "/invoices/new")
    expect(link).toHaveClass("bg-primary")
    expect(link).toHaveTextContent("New invoice")
  })

  it("gives the primary action a fuller spoken name, a reason when unavailable and a busy state", () => {
    const { rerender } = render(
      <>
        <Fixture
          primaryAction={{
            label: "New sale",
            accessibleLabel: "New sale for Maya Stores",
            disabled: true,
            describedBy: "sale-reason",
          }}
        />
        <p id="sale-reason">Open the till first.</p>
      </>
    )
    const action = screen.getByRole("button", {
      name: "New sale for Maya Stores",
    })
    expect(action).toBeDisabled()
    expect(action).toHaveAccessibleDescription("Open the till first.")
    rerender(
      <Fixture
        primaryAction={{ label: "Save", onClick: () => {}, pending: true }}
      />
    )
    const saving = screen.getByRole("button", { name: "Save" })
    expect(saving).toBeDisabled()
    expect(saving).toHaveAttribute("aria-busy", "true")
  })

  it("shows meta after the title on one line and, when asked, on its own line in the compact layout", () => {
    stubHeaderWidth(1000)
    const { unmount } = render(<Fixture meta={<span>Saved</span>} />)
    expect(within(screen.getByRole("banner")).getByText("Saved")).toBeVisible()
    unmount()

    vi.stubGlobal("innerWidth", 390)
    const phone = render(<Fixture meta={<span>Saved</span>} />)
    expect(screen.queryByText("Saved")).toBeNull()
    phone.unmount()

    render(<Fixture meta={<span>Saved</span>} metaOnPhone />)
    expect(within(screen.getByRole("banner")).queryByText("Saved")).toBeNull()
    expect(
      document.querySelector('[data-slot="workspace-toolbar-meta"]')
    ).toHaveTextContent("Saved")
  })

  it("lets a record number wrap on phones instead of cutting it off", () => {
    vi.stubGlobal("innerWidth", 390)
    const { unmount } = render(<Fixture />)
    expect(
      screen.getByRole("heading", { level: 1, name: "Items" })
    ).toHaveClass("truncate")
    unmount()

    render(<Fixture titleProps={{ compact: true, wrapOnPhone: true }} />)
    expect(
      screen.getByRole("heading", { level: 1, name: "Items" })
    ).not.toHaveClass("truncate")
  })

  it("can be a native search field with its own clear label", async () => {
    stubHeaderWidth(1000)
    const user = userEvent.setup()
    render(
      <WorkspaceToolbar
        title="Money"
        search={{
          label: "Search money actions",
          placeholder: "Search money actions…",
          type: "search",
          clearLabel: "Clear money action search",
          value: "pay",
          onValueChange: onSearch,
        }}
      />
    )
    expect(
      screen.getByRole("searchbox", { name: "Search money actions" })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Clear money action search" })
    )
    expect(onSearch).toHaveBeenLastCalledWith("")
  })

  it("names the More menu after the page and warms it on hover", async () => {
    const user = userEvent.setup()
    const onMorePrefetch = vi.fn()
    render(
      <Fixture
        moreLabel="More invoice actions"
        onMorePrefetch={onMorePrefetch}
      />
    )
    const more = screen.getByRole("button", { name: "More invoice actions" })
    await user.hover(more)
    expect(onMorePrefetch).toHaveBeenCalled()
  })
})
