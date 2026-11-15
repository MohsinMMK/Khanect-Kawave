import { cleanup, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import type { AuthUser, SalesWorkItem, SalesWorkTotals } from "@/lib/types"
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
import { emptyCustomPropertiesResponse } from "@/test/custom-property-fixtures"

const authMock = vi.hoisted(() => ({
  user: { id: "owner-1", username: "owner", role: "owner" } as AuthUser,
}))

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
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

const NONE = { count: 0, total: "0.00" }

/** The register's stage totals: the one sent quote. */
const SENT_ONLY_TOTALS: SalesWorkTotals = {
  draft: NONE,
  issued: { count: 1, total: "50.00" },
  accepted: NONE,
  partially_fulfilled: NONE,
  fulfilled: NONE,
  cancelled: NONE,
  declined: NONE,
  expiring_soon: NONE,
  expired: NONE,
}

function stubApi(source: SalesWorkItem) {
  const posts: unknown[] = []
  let copy: SalesWorkItem | null = null
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const properties = emptyCustomPropertiesResponse(urlOf(input))
      if (properties) return properties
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
      if (url.pathname === "/api/sales-work/summary")
        return json(SENT_ONLY_TOTALS)
      if (url.pathname === "/api/settings")
        return json({ shop_name: "Kawave shop" })
      return json([])
    })
  )
  return posts
}

describe("duplicateQuoteBody", () => {
  it("copies customer and non-device lines in their transaction unit as a quotation and clears the memo", () => {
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
    // A legacy held cart copies as a quotation the same way.
    const legacy = mixedQuote()
    const expected = duplicateQuoteBody(legacy)
    expect(duplicateQuoteBody({ ...legacy, kind: "held_cart" })).toEqual(
      expected
    )
    expect(expected.body.kind).toBe("quotation")
    expect(expected.body.lines).toHaveLength(2)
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
  it("duplicates from the full page's chip or the peek's chip and opens the new quotation draft", async () => {
    const source = { ...mixedQuote(), kind: "held_cart" as const }
    const posts = stubApi(source)
    const user = userEvent.setup()
    const { router } = renderQuotes("/quotes/work-1")
    await user.click(
      await screen.findByRole("button", { name: "Duplicate held sale" })
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/quotes/work-2")
    )
    expect(posts).toHaveLength(1)
    expect(posts[0]).toEqual({
      ...duplicateQuoteBody(source).body,
      idempotency_key: expect.stringMatching(/^sales-work-copy-/),
    })
    expect(posts[0]).toMatchObject({ kind: "quotation", memo: "" })
    expect(
      await screen.findByRole("heading", { name: "QT-000002" })
    ).toBeInTheDocument()
    cleanup()

    const chipPosts = stubApi(mixedQuote())
    const sheet = renderQuotes("/quotes")
    await user.click(
      await screen.findByRole("button", { name: /^Open QT-000001, / })
    )
    const panel = await screen.findByRole("complementary", {
      name: "QT-000001, quote page",
    })
    const chips = within(panel).getByRole("navigation", {
      name: "Quote actions",
    })
    await user.click(
      await within(chips).findByRole("button", { name: "Duplicate quote" })
    )
    await waitFor(() =>
      expect(sheet.router.state.location.pathname).toBe("/quotes/work-2")
    )
    expect(chipPosts).toHaveLength(1)
  })
})
