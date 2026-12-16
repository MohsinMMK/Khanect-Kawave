import { useState } from "react"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { Invoice01Icon } from "@hugeicons/core-free-icons"

import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AskAgentProvider } from "@/features/agents/agent-chat-provider"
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
  it("lays the header on one line on desktop, on two rows on phones and in narrow panes, and gives many views their own row", async () => {
    const user = userEvent.setup()
    const row = () =>
      document.querySelector(
        '[data-slot="workspace-toolbar-row"]'
      ) as HTMLElement | null
    const first = render(<Fixture />)
    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-layout", "one-line")
    expect(
      within(header).getByRole("heading", { level: 1, name: "Items" })
    ).toBeInTheDocument()
    expect(
      within(header).getByRole("tablist", { name: "Items view" })
    ).toBeInTheDocument()
    // Search starts as an icon that declares the shortcut; clicking it opens
    // the field with focus, and leaving it empty folds it back.
    expect(
      within(header).queryByRole("textbox", { name: "Search items" })
    ).toBeNull()
    const searchIcon = within(header).getByRole("button", {
      name: "Search items",
    })
    expect(searchIcon).toHaveAttribute("aria-keyshortcuts", "/")
    await user.click(searchIcon)
    const search = within(header).getByRole("textbox", { name: "Search items" })
    expect(search).toHaveFocus()
    expect(search).toHaveAttribute("placeholder", "Search items or codes")
    expect(search).toHaveAttribute("aria-keyshortcuts", "/")
    await user.keyboard("{Escape}")
    expect(
      within(header).getByRole("button", { name: "Search items" })
    ).toHaveFocus()
    // Filters is an icon alone, named for the button and its tooltip.
    expect(
      within(header).getByRole("button", { name: "Filters" })
    ).not.toHaveTextContent("Filters")
    expect(screen.queryByRole("button", { name: "Toggle Sidebar" })).toBeNull()
    expect(row()).toBeNull()
    await user.click(screen.getByRole("button", { name: "Add item" }))
    expect(onPrimary).toHaveBeenCalledOnce()
    await user.click(screen.getByRole("button", { name: "More" }))
    const item = await screen.findByRole("menuitem", { name: /Print labels/ })
    expect(item).toHaveTextContent("Alt+P")
    await user.click(item)
    expect(onMore).toHaveBeenCalledOnce()
    first.unmount()

    // A tight one-line header shortens the hint.
    stubHeaderWidth(800)
    const tight = render(<Fixture />)
    await user.click(screen.getByRole("button", { name: "Search items" }))
    expect(
      screen.getByRole("textbox", { name: "Search items" })
    ).toHaveAttribute("placeholder", "Search")
    tight.unmount()

    // A narrow desktop pane goes compact from the header's own width.
    stubHeaderWidth(600)
    const pane = render(<Fixture />)
    expect(screen.getByRole("banner")).toHaveAttribute("data-layout", "compact")
    expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toHaveClass(
      "md:hidden"
    )
    pane.unmount()
    vi.unstubAllGlobals()

    // Many views: More beside the title, the view switch, search, Filters
    // and the extra actions on their own row.
    const sortButton = <button type="button" aria-label="Sort and columns" />
    const many = render(
      <Fixture viewRow titleIcon={Invoice01Icon} actions={sortButton} />
    )
    expect(screen.getByRole("banner")).toHaveAttribute(
      "data-layout",
      "view-row"
    )
    const heading = document.querySelector(
      '[data-slot="workspace-toolbar-title"]'
    ) as HTMLElement
    expect(
      within(heading).getByRole("button", { name: "More" })
    ).toBeInTheDocument()
    expect(
      within(heading).queryByRole("button", { name: "Add item" })
    ).toBeNull()
    const viewRow = row() as HTMLElement
    expect(
      within(viewRow).getByRole("tablist", { name: "Items view" })
    ).toBeInTheDocument()
    expect(
      within(viewRow).getByRole("button", { name: "Sort and columns" })
    ).toBeInTheDocument()
    many.unmount()

    // Phones: trigger, title, search button and actions, then the view
    // switch and Filters; a page with neither keeps one row.
    vi.stubGlobal("innerWidth", 390)
    const phone = render(<Fixture />)
    const phoneHeader = screen.getByRole("banner")
    expect(phoneHeader).toHaveAttribute("data-layout", "compact")
    expect(
      within(phoneHeader).getByRole("button", { name: "Search items" })
    ).toHaveAttribute("aria-keyshortcuts", "/")
    expect(within(phoneHeader).queryByRole("tablist")).toBeNull()
    expect(
      within(row() as HTMLElement).getByRole("button", { name: "Filters" })
    ).not.toHaveTextContent("Filters")
    phone.unmount()
    const bare = render(<Fixture view={undefined} filters={undefined} />)
    expect(row()).toBeNull()
    bare.unmount()
    // Extra actions alone still get the phone's second row.
    render(
      <Fixture
        viewRow
        view={undefined}
        filters={undefined}
        actions={sortButton}
      />
    )
    expect(
      within(row() as HTMLElement).getByRole("button", {
        name: "Sort and columns",
      })
    ).toBeInTheDocument()
  })

  it("opens the phone search over the title, keeps the query as a chip, closes when empty and returns focus", async () => {
    vi.stubGlobal("innerWidth", 390)
    const user = userEvent.setup()
    render(<Fixture />)

    await user.click(screen.getByRole("button", { name: "Search items" }))
    const search = screen.getByRole("textbox", { name: "Search items" })
    expect(search).toHaveFocus()
    // The page keeps its heading for screen readers while the field covers it.
    expect(
      screen.getByRole("heading", { level: 1, name: "Items" })
    ).toHaveClass("sr-only")
    // Done is part of the search row; leaving the empty field closes it.
    await user.tab()
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus()
    await user.tab({ shift: true })
    await user.click(document.body)
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Search items" })).toBeNull()
    )

    await user.click(screen.getByRole("button", { name: "Search items" }))
    await user.type(
      screen.getByRole("textbox", { name: "Search items" }),
      "Galaxy{Enter}"
    )
    expect(
      screen.getByRole("button", {
        name: "Search items (searching for Galaxy)",
      })
    ).toHaveFocus()
    const chips = screen.getByRole("group", { name: "Applied filters" })
    await user.click(
      within(chips).getByRole("button", { name: "Clear search: Galaxy" })
    )
    expect(onSearch).toHaveBeenLastCalledWith("")
    expect(screen.queryByRole("group", { name: "Applied filters" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Search items" }))
    await user.keyboard("{Escape}")
    expect(screen.getByRole("button", { name: "Search items" })).toHaveFocus()
  })

  it("keeps focus in the phone search when Done is pressed, so Safari still returns focus to the search button", async () => {
    vi.stubGlobal("innerWidth", 390)
    const user = userEvent.setup()
    render(<Fixture />)

    await user.click(screen.getByRole("button", { name: "Search items" }))
    const done = screen.getByRole("button", { name: "Done" })
    // `fireEvent` returns false when the press's default (moving focus) is
    // prevented, which Safari needs because it never focuses the button.
    expect(fireEvent.mouseDown(done)).toBe(false)
    expect(screen.getByRole("textbox", { name: "Search items" })).toHaveFocus()
    await user.click(done)
    expect(screen.getByRole("button", { name: "Search items" })).toHaveFocus()
  })

  it("counts applied filters, clears them from the popover and shows each as a removable chip", async () => {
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
    const chip = within(
      screen.getByRole("group", { name: "Applied filters" })
    ).getByRole("button", { name: "Clear brand filter: Apple" })
    await user.click(chip)
    expect(onClearChip).toHaveBeenCalledOnce()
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

  it("shows a short title on phones while the heading keeps the full name", () => {
    vi.stubGlobal("innerWidth", 390)
    const { unmount } = render(
      <Fixture title="Purchase orders" phoneTitle="Orders" />
    )
    const heading = screen.getByRole("heading", { level: 1 })
    expect(heading).toHaveAccessibleName("Purchase orders")
    expect(within(heading).getByText("Orders")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
    unmount()

    vi.unstubAllGlobals()
    render(<Fixture title="Purchase orders" phoneTitle="Orders" />)
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Purchase orders$/
    )
  })

  it("renders the primary action, a native search field option and names the More menu after the page while warming it on hover", async () => {
    const { rerender } = render(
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
    expect(link).not.toHaveAttribute("aria-busy")
    rerender(
      <Fixture
        primaryAction={{
          label: "Checking the books",
          shortLabel: "Wait",
          pending: true,
          render: <a href="/accounting" />,
        }}
      />
    )
    expect(
      screen.getByRole("link", { name: "Checking the books" })
    ).toHaveAttribute("aria-busy", "true")
    rerender(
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

    cleanup()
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

    cleanup()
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

  it("opens a submenu beside a More row and runs the chosen format", async () => {
    const user = userEvent.setup()
    const onCsv = vi.fn()
    const onExcel = vi.fn()
    render(
      <WorkspaceToolbar
        title="Items"
        moreActions={[
          {
            label: "Download",
            icon: Invoice01Icon,
            submenu: [
              { label: "CSV", onSelect: onCsv },
              { label: "Excel", onSelect: onExcel },
            ],
          },
          { label: "Print labels", onSelect: onMore },
        ]}
      />
    )
    await user.click(screen.getByRole("button", { name: "More" }))
    const trigger = await screen.findByRole("menuitem", { name: "Download" })
    expect(screen.queryByRole("menuitem", { name: "CSV" })).toBeNull()
    trigger.focus()
    await user.keyboard("{ArrowRight}")
    await user.click(await screen.findByRole("menuitem", { name: "Excel" }))
    expect(onExcel).toHaveBeenCalledOnce()
    expect(onCsv).not.toHaveBeenCalled()
  })

  it("keeps a page without views in the register's title band, with More beside the title and the actions at the end", async () => {
    const user = userEvent.setup()
    const primaryRef = { current: null as HTMLButtonElement | null }
    const { unmount } = render(
      <WorkspaceToolbar
        titleBand
        title="Team"
        titleIcon={Invoice01Icon}
        actions={<button type="button">Reset defaults</button>}
        moreActions={[{ label: "Print labels", onSelect: onMore }]}
        primaryAction={{
          label: "Invite teammate",
          onClick: onPrimary,
          ref: primaryRef,
        }}
      />
    )
    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-layout", "title-band")
    expect(header).toHaveClass("md:h-(--header-band)", "border-b")
    const title = within(header).getByRole("heading", {
      level: 1,
      name: "Team",
    })
    expect(title).toHaveClass("text-sm")
    // More sits in the title group, as on every register.
    expect(
      within(
        header.querySelector(
          '[data-slot="workspace-toolbar-title"]'
        ) as HTMLElement
      ).getByRole("button", { name: "More" })
    ).toBeInTheDocument()
    const primary = within(header).getByRole("button", {
      name: "Invite teammate",
    })
    expect(primaryRef.current).toBe(primary)
    expect(
      within(header).getByRole("button", { name: "Reset defaults" })
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="workspace-toolbar-row"]')
    ).toBeNull()
    await user.click(primary)
    expect(onPrimary).toHaveBeenCalled()
    unmount()

    // Phones use the compact header, still ruled like a register's.
    vi.stubGlobal("innerWidth", 390)
    render(<WorkspaceToolbar titleBand title="Team" />)
    const phoneHeader = screen.getByRole("banner")
    expect(phoneHeader).toHaveAttribute("data-layout", "compact")
    expect(phoneHeader).toHaveClass("border-b")
  })

  it("keeps a narrow title band on one line: a short primary label, and a kept status under it", () => {
    stubHeaderWidth(496)
    const band = (
      <WorkspaceToolbar
        titleBand
        title="New quote"
        titleProps={{ compact: true }}
        meta={<span>Draft incomplete</span>}
        metaOnPhone
        primaryAction={{
          label: "Save quote",
          shortLabel: "Save",
          onClick: onPrimary,
        }}
      />
    )
    const { unmount } = render(band)
    const header = screen.getByRole("banner")
    expect(header).toHaveAttribute("data-layout", "title-band")
    expect(header).toHaveClass("md:flex-nowrap")
    expect(within(header).queryByText("Draft incomplete")).toBeNull()
    expect(screen.getByText("Draft incomplete")).toBeInTheDocument()
    expect(within(header).getByText("Save quote")).toHaveClass("hidden")
    expect(within(header).getByText("Save quote")).not.toHaveClass("md:inline")
    // The spoken name stays whole.
    expect(
      within(header).getByRole("button", { name: "Save quote" })
    ).toBeInTheDocument()
    unmount()

    stubHeaderWidth(952)
    render(band)
    const wide = screen.getByRole("banner")
    expect(within(wide).getByText("Draft incomplete")).toBeInTheDocument()
    expect(within(wide).getByText("Save quote")).toHaveClass("md:inline")
  })

  it("lets a small tablet's band take a second line, so Ask never leaves the page", () => {
    const grows = "md:has-data-[slot=ask-agent-button]:flex-wrap"
    stubHeaderWidth(481)
    const { unmount } = render(<WorkspaceToolbar titleBand title="Money" />)
    expect(screen.getByRole("banner")).toHaveClass(grows)
    unmount()
    stubHeaderWidth(561)
    render(<WorkspaceToolbar titleBand title="Money" />)
    expect(screen.getByRole("banner")).not.toHaveClass(grows)
  })

  it("leaves the Ask button out on phones when the page offers Ask in More", () => {
    const page = (askOnPhone: boolean) => (
      <AskAgentProvider value="helper">
        <WorkspaceToolbar titleBand title="New sale" askOnPhone={askOnPhone} />
      </AskAgentProvider>
    )
    const ask = () => document.querySelector('[data-slot="ask-agent-button"]')
    const desktop = render(page(false))
    expect(ask()).not.toBeNull()
    desktop.unmount()

    vi.stubGlobal("innerWidth", 390)
    const phone = render(page(true))
    expect(ask()).not.toBeNull()
    phone.unmount()
    render(page(false))
    expect(ask()).toBeNull()
  })
})
