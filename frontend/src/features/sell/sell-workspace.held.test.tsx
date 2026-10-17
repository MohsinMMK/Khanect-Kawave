import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { fetchPosHeldCartPage } from "@/lib/api"
import {
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
} from "./sell-workspace.test-support"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

describe("persisted held sales", () => {
  function heldFixture(
    options: {
      holdResponse?: () => Promise<Response>
      saleResponse?: () => Promise<Response>
      casResponse?: () => Promise<Response>
      cashSessions?: import("@/lib/types").CashSessionView[]
      tenderIntent?: import("@/lib/types").PosHeldCartContent["tender_intent"]
    } = {}
  ) {
    const holds: Record<string, unknown>[] = []
    const sales: Record<string, unknown>[] = []
    const updates: Record<string, unknown>[] = []
    let saved: import("@/lib/types").PosHeldCartView | null = null
    const fetch = vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/api/auth/me"))
        return json({ id: "owner", username: "owner", role: "owner" })
      if (input.endsWith("/api/transaction-date"))
        return json(foundationDateReadiness("2026-09-15"))
      if (input.endsWith("/api/periods/open"))
        return json([
          {
            id: "period",
            name: "September",
            starts_on: "2026-09-01",
            ends_on: "2026-09-30",
          },
        ])
      if (input.endsWith("/api/cash-sessions"))
        return json(options.cashSessions ?? [])
      if (input.endsWith("/api/services"))
        return json([{ id: "service", name: "Setup", is_active: true }])
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "50.00",
          source_type: "base",
          source_label: "Saved price",
          price_group_id: null,
        })
      if (input.endsWith("/api/settings"))
        return json({ tax_status: "not_configured" })
      if (input.endsWith("/api/pos-held-carts") && init?.method === "POST") {
        const body = JSON.parse(
          typeof init.body === "string" ? init.body : "{}"
        ) as {
          content: import("@/lib/types").PosHeldCartContent
          idempotency_key: string
        }
        holds.push(body)
        saved ??= {
          id: "held",
          status: "open",
          version: 1,
          content: {
            ...body.content,
            ...(options.tenderIntent
              ? { tender_intent: options.tenderIntent }
              : {}),
          },
          party_id: null,
          party_name: null,
          line_count: 1,
          estimated_gross: "50.00",
          created_by_user_id: "owner",
          created_by_name: "Owner",
          updated_by_user_id: "owner",
          created_at: "2026-09-15T10:00:00Z",
          updated_at: "2026-09-15T10:00:00Z",
          consumed_document_id: null,
          consumed_document_number: null,
          consumed_at: null,
          discarded_at: null,
        }
        if (holds.length === 1 && options.holdResponse)
          return options.holdResponse()
        return json(saved, 201)
      }
      if (input.endsWith("/api/pos-held-carts/held")) {
        if (init?.method === "PUT") {
          const body = JSON.parse(
            typeof init.body === "string" ? init.body : "{}"
          ) as {
            expected_version: number
            content: import("@/lib/types").PosHeldCartContent
          }
          updates.push(body)
          if (options.casResponse) return options.casResponse()
          saved = {
            ...saved!,
            version: saved!.version + 1,
            content: body.content,
          }
        }
        return json(saved)
      }
      if (input.endsWith("/api/sales") && init?.method === "POST") {
        sales.push(
          JSON.parse(
            typeof init.body === "string" ? init.body : "{}"
          ) as Record<string, unknown>
        )
        if (options.saleResponse) return options.saleResponse()
        saved = { ...saved!, status: "consumed" }
        return json({ id: "sale", doc_number: "SI-HELD", party_id: null })
      }
      return json([])
    })
    vi.stubGlobal("fetch", fetch)
    vi.mocked(fetchPosHeldCartPage).mockImplementation(async () => ({
      items: saved?.status === "open" ? [saved] : [],
      next_cursor: null,
    }))
    return { holds, sales, updates }
  }
  async function addSetup(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("tab", { name: "Service" }))
    await user.click(screen.getByRole("combobox", { name: "Service" }))
    await user.click(await screen.findByRole("option", { name: "Setup" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Hold sale" })).toBeEnabled()
    )
  }
  async function holdAndResume(user: ReturnType<typeof userEvent.setup>) {
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
    )
    await user.click(screen.getByRole("button", { name: /^Held/ }))
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
  }
  async function reviewHeld(user: ReturnType<typeof userEvent.setup>) {
    await continueToPayment(user)
    await choosePaymentMethod(user, "Bank transfer")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
  }
  it.each([
    { savedTillId: null, openCount: 1, warning: false },
    { savedTillId: null, openCount: 2, warning: false },
    { savedTillId: "closed", openCount: 1, warning: true },
  ])(
    "resumes cash without a false warning (saved=$savedTillId, open=$openCount)",
    async ({ savedTillId, openCount, warning }) => {
      heldFixture({
        cashSessions: Array.from({ length: openCount }, (_, index) => ({
          id: `till-${index}`,
          status: "open",
          opened_by_user_id: "owner",
          opened_at: "2026-09-14T22:50:00Z",
          closed_at: null,
          opening_cash: `${100 + index}.00`,
          counted_cash: null,
          expected_cash: null,
          variance_amount: null,
          notes: "",
        })),
        tenderIntent: [
          { method: "cash", amount: "50.00", cash_session_id: savedTillId },
        ],
      })
      const user = userEvent.setup()
      renderSellWorkspace("owner")
      await holdAndResume(user)
      await continueToPayment(user)
      expect(
        Boolean(screen.queryByText(/The saved till is closed or unavailable/))
      ).toBe(warning)
      const till = screen.getByRole("combobox", { name: "Till" })
      if (!savedTillId && openCount === 1) {
        expect(till).toHaveTextContent("Till opened 15 Sept 2026, 01:50")
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Continue to review" })
          ).toBeEnabled()
        )
      } else {
        expect(till).toHaveTextContent("Open till")
        expect(
          screen.getByRole("button", { name: "Continue to review" })
        ).toBeDisabled()
        await user.click(till)
        await user.click(
          await screen.findByRole("option", {
            name: /^Till opened 15 Sept 2026, 01:50( · starting cash QAR 100\.00)?$/,
          })
        )
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Continue to review" })
          ).toBeEnabled()
        )
      }
    }
  )

  it("holds, survives a browser-style remount, resumes and completes once with the acknowledged CAS link", async () => {
    const fixture = heldFixture()
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
    )
    // A fresh React tree/query cache models reload; persisted state lives in the API fixture.
    const { cleanup } = await import("@testing-library/react")
    cleanup()
    renderSellWorkspace("owner")
    await user.click(await screen.findByRole("button", { name: /^Held/ }))
    expect(await screen.findByText("Everyone’s held sales")).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Open cart, 1 item" })
    await reviewHeld(user)
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(fixture.holds).toHaveLength(1)
    expect(fixture.updates).toHaveLength(1)
    expect(fixture.updates[0]).toMatchObject({ expected_version: 1 })
    expect(fixture.sales).toHaveLength(1)
    expect(fixture.sales[0]).toMatchObject({
      held_cart_id: "held",
      held_cart_version: 2,
    })
  })
  it("keeps the cart until acknowledgement, locks it during hold, and retries unknown hold identically", async () => {
    const response = deferred<Response>()
    const fixture = heldFixture({ holdResponse: () => response.promise })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    expect(
      screen.getByRole("button", { name: "Open cart, 1 item" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Discard" })).toBeDisabled()
    act(() => response.reject(new TypeError("Lost response")))
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open cart, 0 items" })
      ).toBeInTheDocument()
    )
    expect(fixture.holds).toHaveLength(2)
    expect(fixture.holds[1]).toEqual(fixture.holds[0])
  })
  it("asks before replacing a populated sale with a held sale", async () => {
    heldFixture()
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await holdAndResume(user)
    await user.click(screen.getByRole("button", { name: /^Held/ }))
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    expect(
      await screen.findByRole("alertdialog", {
        name: "Replace the current sale?",
      })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep current sale" }))
    expect(
      screen.getByRole("dialog", { name: "Held sales" })
    ).toBeInTheDocument()
  })
  it("keeps the held link and sale request frozen across unknown posting retries", async () => {
    let attempts = 0
    const fixture = heldFixture({
      saleResponse: async () => {
        if (++attempts === 1) throw new TypeError("Lost sale response")
        return json({ id: "sale", doc_number: "SI-HELD", party_id: null })
      },
    })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await holdAndResume(user)
    await reviewHeld(user)
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(fixture.sales).toHaveLength(2)
    expect(fixture.sales[1]).toEqual(fixture.sales[0])
    expect(fixture.sales[0]).toMatchObject({
      held_cart_id: "held",
      held_cart_version: 2,
    })
  })
  it("requires Reload after a held-cart conflict", async () => {
    const fixture = heldFixture({
      saleResponse: async () =>
        json(
          { error: { code: "pos_held_cart_changed", message: "changed" } },
          409
        ),
    })
    renderSellWorkspace("owner")
    const user = userEvent.setup()
    await holdAndResume(user)
    await reviewHeld(user)
    await user.click(
      await screen.findByRole("button", { name: "Complete sale" })
    )
    expect(await screen.findByRole("button", { name: "Reload" })).toBeEnabled()
    expect(
      screen.queryByText("We couldn’t confirm the sale was saved")
    ).not.toBeInTheDocument()
    expect(fixture.sales).toHaveLength(1)
  })
})
