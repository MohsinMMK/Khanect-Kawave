import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { addCalendarDays } from "@/features/sales-documents/document-look"
import { ApiRequestError } from "@/lib/http"
import { shopToday } from "@/lib/shop-time"
import type { AuthUser, SalesWorkItem } from "@/lib/types"
import { saveQuoteDraft } from "./quote-record-api"
import {
  bodyOf,
  cableVariant,
  json,
  page,
  plannedSale,
  renderQuotes,
  urlOf,
} from "./quotes-test-support"

vi.mock("@/lib/auth", () => ({
  useOptionalAuthUser: () => null,
  useAuth: () => ({
    user: {
      id: "owner-1",
      username: "owner",
      role: "owner",
      capabilities: ["sales_document_read", "sales_document_issue"],
    } as AuthUser,
    isLoading: false,
    isError: false,
  }),
}))

vi.mock("@/components/ui/sidebar", () => ({
  SidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" className={className} aria-label="Toggle Sidebar" />
  ),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A window `width` pixels wide, as `useMinWidth` reads it. */
function stubWindowWidth(width: number) {
  vi.stubGlobal("innerWidth", width)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
}

function draftQuote(overrides: Partial<SalesWorkItem> = {}): SalesWorkItem {
  return {
    ...plannedSale(),
    status: "draft",
    issued_at: null,
    has_price_changes: false,
    lines: plannedSale().lines.map((line) => ({
      ...line,
      current_unit_price: "10.00",
      price_changed: false,
    })),
    ...overrides,
  }
}

/**
 * A saved draft on a server that answers PUTs with `answer(body)` merged
 * into the draft; every PUT body is kept.
 */
function stubDraftServer(
  item: SalesWorkItem,
  answer: (body: Record<string, unknown>) => Partial<SalesWorkItem> = () => ({})
) {
  const puts: Record<string, unknown>[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input)
      if (url.endsWith("/api/sales-work/work-1") && init?.method === "PUT") {
        const body = bodyOf(init) as Record<string, unknown>
        puts.push(body)
        return json({
          ...item,
          ...answer(body),
          version: item.version + puts.length,
        })
      }
      if (url.endsWith("/api/sales-work/work-1")) return json(item)
      if (url.endsWith("/api/variants")) return json([cableVariant()])
      if (url.endsWith("/api/catalog/base-units"))
        return json([
          { id: "unit-each", name: "Each", symbol: "pc", is_active: true },
        ])
      if (url.includes("/api/sales-work/page")) return page([])
      return json([])
    })
  )
  return puts
}

/** A server that stores the title and look and sends them back. */
const storesLook = (body: Record<string, unknown>) =>
  ({
    title: (body.title as string | undefined) ?? null,
    appearance: (body.appearance as SalesWorkItem["appearance"]) ?? null,
  }) satisfies Partial<SalesWorkItem>

describe("QuoteEditorPage on the paper", () => {
  it("edits the title, look and validity on the paper without saving on open", async () => {
    stubWindowWidth(1440)
    const puts = stubDraftServer(draftQuote(), storesLook)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    expect(
      await screen.findByRole("heading", { name: "QT-000001" })
    ).toBeInTheDocument()
    const paper = await screen.findByRole("article", {
      name: "Draft quote, edited on the paper",
    })
    // Title, customer, lines and terms are fields on the paper.
    expect(
      within(paper).getByRole("textbox", { name: "Title" })
    ).toBeInTheDocument()
    expect(
      within(paper).getByRole("combobox", { name: "Prepared for" })
    ).toBeInTheDocument()
    expect(
      within(paper).getByRole("table", { name: "Line items" })
    ).toBeInTheDocument()
    expect(
      within(paper).getByRole("combobox", { name: "Add item" })
    ).toBeInTheDocument()
    expect(
      within(paper).getByRole("textbox", { name: "Terms" })
    ).toBeInTheDocument()
    // The Design panel: no Type control (no second font is bundled).
    const design = screen.getByRole("complementary", { name: "Design" })
    for (const name of ["Classic", "Split", "Ledger"])
      expect(within(design).getByRole("radio", { name })).toBeInTheDocument()
    expect(within(design).queryByText("Mono")).toBeNull()
    expect(within(design).getByRole("switch", { name: "Logo" })).toBeChecked()
    expect(
      within(design).getByText(
        "The look is saved with each version. Sent versions never change."
      )
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="autosave-indicator"]')
      ).toHaveTextContent("Saved as you type")
    )
    // Opening a draft is not an edit.
    expect(puts).toHaveLength(0)

    await user.type(
      within(paper).getByRole("textbox", { name: "Title" }),
      "Office phones"
    )
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({ title: "Office phones" })
    )
    await user.click(within(design).getByRole("radio", { name: "Cyan" }))
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({
        title: "Office phones",
        appearance: { layout: "classic", accent: "#005f7a" },
      })
    )
    expect(paper).toHaveAttribute("data-doc-accent", "cyan")
    await user.click(within(design).getByRole("switch", { name: "Discount" }))
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({
        appearance: { accent: "#005f7a", show_discount: false },
      })
    )
    await user.click(within(design).getByRole("button", { name: "45 days" }))
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({
        valid_until: addCalendarDays(shopToday(), 45),
      })
    )
    expect(
      within(design).getByRole("button", { name: "45 days" })
    ).toHaveAttribute("aria-pressed", "true")

    // Preview shows the paper as it will be sent, with its look.
    await user.click(screen.getByRole("tab", { name: "Preview" }))
    const preview = await screen.findByRole("article", {
      name: "Draft quote preview",
    })
    expect(preview).toHaveAttribute("data-doc-accent", "cyan")
    expect(within(preview).getByText("Office phones")).toBeInTheDocument()
    expect(within(preview).getByText("Accepted by")).toBeInTheDocument()
    expect(
      screen.queryByText(/will be saved once saving looks/)
    ).not.toBeInTheDocument()
  })

  it("keeps a look this server does not store yet on screen and says so calmly", async () => {
    stubWindowWidth(1440)
    // This server ignores the title and look: its answers never carry them.
    const puts = stubDraftServer(draftQuote())
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    const design = await screen.findByRole("complementary", { name: "Design" })
    await user.click(within(design).getByRole("radio", { name: "Split" }))
    await waitFor(() =>
      expect(puts.at(-1)).toMatchObject({ appearance: { layout: "split" } })
    )
    expect(
      await within(design).findByText(
        "This look shows here for now. It will be saved once saving looks is available."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("article", { name: "Draft quote, edited on the paper" })
    ).toHaveAttribute("data-layout", "split")
    // The draft itself saved: no error, no retry.
    expect(screen.queryByText("Latest changes not saved")).toBeNull()
  })

  it("says why Save draft waits once, above the form, where the band is short of room", async () => {
    stubWindowWidth(1024)
    stubDraftServer(draftQuote(), storesLook)
    renderQuotes("/quotes/new")
    const header = await screen.findByRole("banner")
    const save = within(header).getByRole("button", { name: "Save draft" })
    const notes = screen.getAllByText("Add an item to save the draft.")
    expect(notes).toHaveLength(1)
    expect(header).not.toContainElement(notes[0] ?? null)
    expect(save).toHaveAccessibleDescription("Add an item to save the draft.")
  })

  it("opens Design in a sheet on narrow windows and keeps the form", async () => {
    stubWindowWidth(390)
    stubDraftServer(draftQuote({ title: "Event tablets" }), storesLook)
    const user = userEvent.setup()
    renderQuotes("/quotes/work-1")
    expect(await screen.findByLabelText("Title")).toHaveValue("Event tablets")
    expect(screen.queryByRole("complementary", { name: "Design" })).toBeNull()
    // The band keeps room for the title and Save: Design is in Actions.
    expect(
      screen.queryByRole("button", { name: "Keyboard shortcuts" })
    ).toBeNull()
    await user.click(screen.getByRole("button", { name: "Actions" }))
    await user.click(await screen.findByRole("menuitem", { name: "Design" }))
    const sheet = await screen.findByRole("dialog", { name: "Design" })
    expect(
      within(sheet).getByRole("radio", { name: "Ledger" })
    ).toBeInTheDocument()
    expect(
      within(sheet).getByRole("group", { name: "Valid for, in days" })
    ).toBeInTheDocument()
  })
})

describe("saveQuoteDraft", () => {
  const body = {
    expected_version: 2,
    kind: "quotation" as const,
    party_id: null,
    memo: "",
    warranty_policy_id: null,
    valid_until: null,
    terms: null,
    customer_reference: null,
    title: "Phones",
    lines: [],
  }

  it("sends the draft again without the look when only the look is refused", async () => {
    const sent: Record<string, unknown>[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        sent.push(bodyOf(init) as Record<string, unknown>)
        return sent.length === 1
          ? json(
              {
                error: {
                  code: "validation",
                  message: "Unknown field",
                  field_errors: { title: "Not accepted" },
                },
              },
              422
            )
          : json(draftQuote())
      })
    )
    const result = await saveQuoteDraft("work-1", body)
    expect(result.lookSaved).toBe(false)
    expect(sent).toHaveLength(2)
    expect(sent[1]).not.toHaveProperty("title")
  })

  it("never resends after a version conflict", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            error: { code: "conflict", message: "Work changed" },
          },
          409
        )
      )
    )
    await expect(saveQuoteDraft("work-1", body)).rejects.toBeInstanceOf(
      ApiRequestError
    )
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
})
