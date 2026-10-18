import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, SalesWorkItem } from "@/lib/types"
import { duplicateQuoteBody, quoteDuplicateReason } from "./quote-duplicate"
import {
  bodyOf,
  json,
  page,
  plannedSale,
  renderQuotes,
  summaryOf,
  urlOf,
} from "./quotes-test-support"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: authMock.user, isLoading: false, isError: false }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

/** An issued quotation with a cable (2 pc), a device and a service. */
function mixedQuote(): SalesWorkItem {
  const base = plannedSale()
  const cable = base.lines[0]
  return {
    ...base,
    lines: [
      cable,
      {
        ...cable,
        id: "line-2",
        line_no: 2,
        kind: "device",
        device_id: "device-1",
        variant_id: "variant-phone",
        item_name: "Phone 15",
        quantity: "1.0000",
        unit_price: "900.00",
      },
      {
        ...cable,
        id: "line-3",
        line_no: 3,
        kind: "service",
        variant_id: null,
        service_id: "service-1",
        item_name: "Screen repair",
        quantity: "1.0000",
        unit_price: "50.00",
      },
    ],
  }
}

function copiedDraft(body: unknown): SalesWorkItem {
  const write = body as Pick<SalesWorkItem, "kind" | "party_id" | "memo">
  return {
    ...plannedSale(),
    id: "work-2",
    work_number: "QT-000002",
    status: "draft",
    version: 1,
    kind: write.kind,
    party_id: write.party_id,
    memo: write.memo,
    issued_at: null,
    has_price_changes: false,
    lines: [],
  }
}

function stubApi(source: SalesWorkItem) {
  const posts: unknown[] = []
  let copy: SalesWorkItem | null = null
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(urlOf(input), "http://localhost")
      const method = init?.method ?? "GET"
      if (url.pathname === "/api/sales-work" && method === "POST") {
        posts.push(bodyOf(init))
        copy = copiedDraft(bodyOf(init))
        return json(copy, 201)
      }
      if (url.pathname === "/api/sales-work/work-1") return json(source)
      if (url.pathname === "/api/sales-work/work-2" && copy) return json(copy)
      if (url.pathname === "/api/sales-work/page")
        return page([summaryOf(source)])
      if (url.pathname === "/api/settings")
        return json({ shop_name: "Kawave shop" })
      return json([])
    })
  )
  return posts
}

describe("duplicateQuoteBody", () => {
  it("copies a legacy held cart as a quotation with its non-device lines", () => {
    const work = mixedQuote()
    const expected = duplicateQuoteBody(work)
    expect(duplicateQuoteBody({ ...work, kind: "held_cart" })).toEqual(expected)
    expect(expected.body.kind).toBe("quotation")
    expect(expected.body.lines).toHaveLength(2)
  })

  it("keeps type, customer and non-device lines in their transaction unit and clears the memo", () => {
    const work = mixedQuote()
    work.lines[0] = {
      ...work.lines[0],
      pack_version_id: "pack-12",
      transaction_quantity: "2",
      quantity: "24.0000",
      unit_price: "100.00",
    }
    const copy = duplicateQuoteBody(work)
    expect(copy.omittedDevices).toBe(1)
    expect(copy.body).toEqual({
      kind: "quotation",
      party_id: "customer-1",
      memo: "",
      warranty_policy_id: null,
      lines: [
        {
          kind: "accessory",
          device_id: null,
          variant_id: "variant-1",
          service_id: null,
          quantity: "2",
          unit_price: "100.00",
          pack_version_id: "pack-12",
        },
        {
          kind: "service",
          device_id: null,
          variant_id: null,
          service_id: "service-1",
          quantity: "1",
          unit_price: "50.00",
          pack_version_id: null,
        },
      ],
    })
  })

  it("explains why a device-only record cannot be duplicated", () => {
    const work = mixedQuote()
    expect(quoteDuplicateReason(work)).toBeUndefined()
    expect(
      quoteDuplicateReason({ lines: work.lines.filter((l) => l.device_id) })
    ).toBe("Only device lines — a device is sold once")
    expect(quoteDuplicateReason({ lines: [] })).toBe("No items to copy")
  })
})

describe("Duplicate quote", () => {
  it("creates a quotation draft when duplicating a legacy held sale", async () => {
    const source = { ...mixedQuote(), kind: "held_cart" as const }
    const posts = stubApi(source)
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes/work-1")
    await user.click(await screen.findByRole("button", { name: "Actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Duplicate quote" })
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-2")
    )
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject(duplicateQuoteBody(source).body)
    expect(posts[0]).toMatchObject({ kind: "quotation" })
    expect(
      await screen.findByRole("heading", { name: "QT-000002" })
    ).toBeInTheDocument()
  })

  it("duplicates from the record's Actions menu and opens the new draft", async () => {
    const posts = stubApi(mixedQuote())
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes/work-1")
    await user.click(await screen.findByRole("button", { name: "Actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Duplicate quote" })
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-2")
    )
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      kind: "quotation",
      party_id: "customer-1",
      memo: "",
      lines: [
        { kind: "accessory", variant_id: "variant-1", unit_price: "10.00" },
        { kind: "service", service_id: "service-1" },
      ],
    })
    expect(
      await screen.findByRole("heading", { name: "QT-000002" })
    ).toBeInTheDocument()
  })

  it("duplicates from a register row's Actions menu", async () => {
    const posts = stubApi(mixedQuote())
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes")
    const row = await screen.findByRole("button", {
      name: "Actions for QT-000001",
    })
    await user.click(row)
    const menu = await screen.findByRole("menu")
    await user.click(
      within(menu).getByRole("menuitem", { name: "Duplicate quote" })
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-2")
    )
    expect(posts).toHaveLength(1)
  })

  it("says why a device-only quote cannot be duplicated from the side panel", async () => {
    const quote = mixedQuote()
    const posts = stubApi({
      ...quote,
      lines: quote.lines.filter((line) => line.device_id),
    })
    const user = userEvent.setup()
    renderQuotes("/quotes")
    await user.click(
      await screen.findByRole("button", { name: "Show QT-000001" })
    )
    const panel = await screen.findByRole("dialog", { name: "QT-000001" })
    // Once the record's lines load, the panel knows the copy would be empty.
    expect(await within(panel).findByText("Phone 15")).toBeInTheDocument()
    expect(
      within(panel).getByText(
        "Duplicate: Only device lines — a device is sold once"
      )
    ).toBeInTheDocument()
    const footerDuplicate = within(panel).getByRole("button", {
      name: "Duplicate",
    })
    expect(footerDuplicate).toBeDisabled()
    expect(footerDuplicate).toHaveAccessibleDescription(
      "Duplicate: Only device lines — a device is sold once"
    )

    await user.click(
      within(panel).getByRole("button", { name: "Actions for QT-000001" })
    )
    const menu = await screen.findByRole("menu")
    const item = within(menu).getByRole("menuitem", { name: /Duplicate quote/ })
    expect(item).toHaveAttribute("aria-disabled", "true")
    expect(item).toHaveAccessibleDescription(
      "Only device lines — a device is sold once"
    )
    expect(posts).toHaveLength(0)
  })
})

describe("QuoteEditorPage shortcuts and first run", () => {
  it("shows the first-run placeholder, keeps a preselected customer unsaved and owns / and Ctrl+S", async () => {
    const posts = stubApi(mixedQuote())
    const user = userEvent.setup()
    renderQuotes("/quotes/new?customer=customer-1")
    expect(
      await screen.findByRole("heading", { level: 3, name: "No items yet" })
    ).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await user.keyboard("/")
    expect(screen.getByRole("combobox", { name: "Add item" })).toHaveFocus()
    // Ctrl+S never opens the browser's save dialog; with no lines there is
    // nothing complete to save yet, so no draft is created.
    expect(
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "s",
        ctrlKey: true,
      })
    ).toBe(false)
    expect(posts).toHaveLength(0)
    expect(
      screen.getByRole("button", { name: "Keyboard shortcuts" })
    ).toBeInTheDocument()
  })
})
