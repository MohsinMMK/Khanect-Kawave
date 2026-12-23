import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { fetchPosHeldCartPage } from "@/lib/api"
import {
  choosePaymentMethod,
  continueToPayment,
  continueToSettled,
  deferred,
  json,
  registerSellWorkspaceTestHooks,
  renderSellWorkspace,
  chooseService,
  entryOffered,
  openCartLine,
  openSaleOptions,
} from "./sell-workspace.test-support"
import { shopSettingsFixture } from "@/test/shop-settings-fixtures"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

describe("persisted held sales", () => {
  /** The ticket the API makes for a first send: every line, station Kitchen. */
  function kitchenTicketFor(
    content: import("@/lib/types").PosHeldCartContent
  ): import("@/lib/types").KitchenTicket {
    return {
      id: "ticket-1",
      station: "kitchen",
      status: "new",
      order_number: 1,
      order_type: content.order_type ?? null,
      table_label: content.table_label ?? null,
      guests: null,
      customer_name: null,
      held_cart_id: "held",
      document_id: null,
      created_by_name: "Owner",
      created_at: "2026-09-15T10:00:00Z",
      ready_at: null,
      done_at: null,
      lines: content.lines.map((line) => ({
        position: 0,
        ticked: false,
        label: "Setup",
        local_label: null,
        options: "",
        quantity: line.quantity ?? "1",
        note: line.note ?? "",
        added: true,
        note_changed: false,
      })),
    }
  }

  function heldFixture(
    options: {
      holdResponse?: () => Promise<Response>
      saleResponse?: () => Promise<Response>
      casResponse?: () => Promise<Response>
      cashSessions?: import("@/lib/types").CashSessionView[]
      tenderIntent?: import("@/lib/types").PosHeldCartContent["tender_intent"]
      tableService?: boolean
      services?: boolean
      tables?: import("@/lib/types").DiningTable[]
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
      if (input.endsWith("/api/dining-tables"))
        return json(options.tables ?? [])
      if (input.includes("/api/pricing/resolve"))
        return json({
          price: "50.00",
          source_type: "base",
          source_label: "Saved price",
          price_group_id: null,
        })
      if (input.endsWith("/api/settings"))
        return json(
          options.tableService
            ? shopSettingsFixture({
                business_profile: "restaurant",
                capabilities: {
                  device_identity: false,
                  trade_ins: false,
                  warranties: false,
                  // The table order adds a service line, so Services stay on.
                  immediate_services: options.services ?? true,
                  delivery: false,
                  table_service: true,
                  rooms: false,
                },
              })
            : shopSettingsFixture()
        )
      if (input.endsWith("/api/pos-held-carts") && init?.method === "POST") {
        const body = JSON.parse(
          typeof init.body === "string" ? init.body : "{}"
        ) as {
          content: import("@/lib/types").PosHeldCartContent
          idempotency_key: string
          send_to_kitchen?: boolean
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
          order_number: null,
          order_business_date: null,
          kitchen_sent_at: null,
          kitchen_status: null,
          kitchen_tickets: [],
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
        // Like the API: the first send numbers the order and returns the
        // tickets it made; reads return none.
        return json(
          body.send_to_kitchen
            ? {
                ...saved,
                order_number: 1,
                kitchen_tickets: [kitchenTicketFor(body.content)],
              }
            : saved,
          201
        )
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
        // Nothing changed for the kitchen since the last send.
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
      items:
        saved?.status === "open"
          ? [
              {
                ...saved,
                order_type: saved.content.order_type ?? null,
                table_label: saved.content.table_label ?? null,
                guests: saved.content.guests ?? null,
              },
            ]
          : [],
      next_cursor: null,
    }))
    return { holds, sales, updates }
  }
  async function addSetup(user: ReturnType<typeof userEvent.setup>) {
    await chooseService(user, "Setup")
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Hold sale" })).toBeEnabled()
    )
  }
  async function openHeldSales(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: /^Held/ }))
  }
  async function holdAndResume(user: ReturnType<typeof userEvent.setup>) {
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 0 items" })
      ).toBeInTheDocument()
    )
    await openHeldSales(user)
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Cart 1 item" })
  }
  async function reviewHeld(user: ReturnType<typeof userEvent.setup>) {
    await continueToPayment(user)
    await choosePaymentMethod(user, "Bank transfer")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
  }
  // held-cart-content owns the full saved-till matrix; this checks the screen.
  it("resumes cash with a closed saved till by warning and asking for an open till", async () => {
    heldFixture({
      cashSessions: [
        {
          id: "till-0",
          status: "open",
          opened_by_user_id: "owner",
          opened_at: "2026-09-14T22:50:00Z",
          closed_at: null,
          opening_cash: "100.00",
          counted_cash: null,
          expected_cash: null,
          variance_amount: null,
          notes: "",
        },
      ],
      tenderIntent: [
        { method: "cash", amount: "50.00", cash_session_id: "closed" },
      ],
    })
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await holdAndResume(user)
    await continueToSettled(user)
    expect(
      screen.getByText(/The saved till is closed or unavailable/)
    ).toBeInTheDocument()
    const till = screen.getByRole("combobox", { name: "Till" })
    expect(till).toHaveTextContent("Open till")
    expect(screen.getByRole("button", { name: "Complete sale" })).toBeDisabled()
    await user.click(till)
    await user.click(
      await screen.findByRole("option", {
        name: /^Till opened 15 Sept 2026, 01:50( · starting cash QAR 100\.00)?$/,
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
  })

  it("holds, survives a browser-style remount, resumes and completes once with the acknowledged CAS link", async () => {
    const fixture = heldFixture()
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await addSetup(user)
    await user.click(screen.getByRole("button", { name: "Hold sale" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 0 items" })
      ).toBeInTheDocument()
    )
    // A fresh React tree/query cache models reload; persisted state lives in the API fixture.
    const { cleanup } = await import("@testing-library/react")
    cleanup()
    renderSellWorkspace("owner")
    await openHeldSales(user)
    expect(await screen.findByText("Everyone’s held sales")).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Cart 1 item" })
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
      screen.getByRole("button", { name: "Cart 1 item" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Cart actions" })).toBeDisabled()
    act(() => response.reject(new TypeError("Lost response")))
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cart 0 items" })
      ).toBeInTheDocument()
    )
    expect(fixture.holds).toHaveLength(2)
    expect(fixture.holds[1]).toEqual(fixture.holds[0])
  })
  it("asks before replacing a populated sale and keeps the held link and sale request frozen across unknown posting retries", async () => {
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
    await openHeldSales(user)
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    expect(
      await screen.findByRole("alertdialog", {
        name: "Replace the current sale?",
      })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Keep current sale" }))
    expect(
      screen.getByRole("heading", { level: 1, name: "Held sales" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back to sale" }))
    await screen.findByRole("button", { name: "Cart 1 item" })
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

  it("leaves the Service tab out when the shop's Services switch is off", async () => {
    heldFixture({ tableService: true, services: false })
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await openSaleOptions(user)
    expect(
      await screen.findByRole("button", { name: "Dine in" })
    ).toHaveAttribute("aria-pressed", "true")
    await user.keyboard("{Escape}")
    expect(await entryOffered("service")).toBe(false)
  })

  it("sends a table order to the kitchen, prints only changes and lists it by table", async () => {
    const fixture = heldFixture({ tableService: true })
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await openSaleOptions(user)
    expect(
      await screen.findByRole("button", { name: "Dine in" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("button", { name: "Delivery" })).toBeNull()
    // A chosen order type cannot be cleared by choosing it again.
    await user.click(screen.getByRole("button", { name: "Dine in" }))
    expect(screen.getByRole("button", { name: "Dine in" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    await user.type(screen.getByLabelText("Table"), "4")
    await user.keyboard("{Escape}")
    await chooseService(user, "Setup")
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await screen.findByRole("list", { name: "Cart items" })
    await openCartLine(user, "Setup")
    const note = screen.getByRole("textbox", { name: "Kitchen note for Setup" })
    await user.type(note, "4111 1111 1111 1111{Enter}")
    expect(
      await screen.findByText("Leave card numbers out of kitchen notes.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Send to kitchen" }))
    expect(fixture.holds).toHaveLength(0)
    await user.clear(note)
    await user.type(note, "No ice{Enter}")
    await user.click(screen.getByRole("button", { name: "Send to kitchen" }))
    await waitFor(() => expect(fixture.holds).toHaveLength(1))
    expect(fixture.holds[0]!.content).toMatchObject({
      order_type: "dine_in",
      table_label: "4",
      lines: [expect.objectContaining({ note: "No ice" })],
    })
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    expect(document.querySelector(".kitchen-ticket-root")?.textContent).toMatch(
      /#1 · Table 4 · Dine in.*1 ×Setup.*No ice/
    )
    window.dispatchEvent(new Event("afterprint"))

    await user.click(await screen.findByRole("button", { name: /^Orders/ }))
    expect(await screen.findByText("Table 4")).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "Resume" }))
    await screen.findByRole("button", { name: "Cart 1 item" })
    await openSaleOptions(user)
    expect(screen.getByLabelText("Table")).toHaveValue("4")
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: "Cart actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "Reprint ticket" })
    )
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2))
    expect(document.querySelector(".kitchen-ticket-root")?.textContent).toMatch(
      /Kitchen · reprint.*Table 4 · Dine in.*1 ×Setup.*No ice/
    )
    window.dispatchEvent(new Event("afterprint"))
    await user.click(screen.getByRole("button", { name: "Send to kitchen" }))
    await waitFor(() => expect(fixture.updates).toHaveLength(1))
    expect(print).toHaveBeenCalledTimes(2)
  })

  it("picks a table from the plan and counts guests with − and +", async () => {
    const table = (
      id: string,
      label: string,
      area: string | null,
      seats: number | null
    ) => ({ id, label, area, seats, sort_order: 0, updated_at: "" })
    const fixture = heldFixture({
      tableService: true,
      tables: [
        table("t1", "T1", "Terrace", 4),
        table("b1", "Bar 1", null, null),
      ],
    })
    vi.spyOn(window, "print").mockImplementation(() => {})
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await openSaleOptions(user)
    const pickTable = await screen.findByRole("button", { name: /^Table/ })
    expect(pickTable).toHaveTextContent("Choose")
    await user.click(pickTable)
    expect(await screen.findByText("Terrace")).toBeInTheDocument()
    expect(screen.getByText("Other tables")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "T1, 4 seats" }))
    await waitFor(() =>
      expect(screen.queryByText("Terrace")).not.toBeInTheDocument()
    )
    expect(screen.getByRole("button", { name: /^Table/ })).toHaveAccessibleName(
      "Table, T1"
    )
    // A table that is not on the plan is typed in the same grid.
    await user.click(screen.getByRole("button", { name: /^Table/ }))
    await user.type(await screen.findByLabelText("Another table"), "Patio 9")
    await user.click(screen.getByRole("button", { name: "Use" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Table/ })).toHaveTextContent(
        "Patio 9"
      )
    )
    // The typed table opens in the field again; No table clears it.
    await user.click(screen.getByRole("button", { name: /^Table/ }))
    expect(await screen.findByLabelText("Another table")).toHaveValue("Patio 9")
    await user.click(screen.getByRole("button", { name: "No table" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Table/ })).toHaveTextContent(
        "Choose"
      )
    )
    await user.click(screen.getByRole("button", { name: /^Table/ }))
    await user.click(await screen.findByRole("button", { name: "Bar 1" }))

    // Guests start blank; + counts from one and − back to blank.
    const fewer = screen.getByRole("button", { name: "One fewer: Guests" })
    const more = screen.getByRole("button", { name: "One more: Guests" })
    expect(fewer).toBeDisabled()
    await user.click(more)
    await user.click(more)
    expect(screen.getByRole("group", { name: "Guests" })).toHaveTextContent("2")
    await user.click(fewer)
    await user.click(fewer)
    expect(screen.getByRole("group", { name: "Guests" })).toHaveTextContent("–")
    expect(fewer).toBeDisabled()
    await user.click(more)
    await user.click(more)
    await user.click(more)

    await chooseService(user, "Setup")
    await waitFor(() =>
      expect(screen.getByLabelText("Fee (QAR)")).toHaveValue("50.00")
    )
    await user.click(screen.getByRole("button", { name: "Add service" }))
    await user.click(
      await screen.findByRole("button", { name: "Send to kitchen" })
    )
    await waitFor(() => expect(fixture.holds).toHaveLength(1))
    expect(fixture.holds[0]!.content).toMatchObject({
      order_type: "dine_in",
      table_label: "Bar 1",
      guests: 3,
    })
  })

  it("marks tables that other open dine-in orders hold", async () => {
    const table = (id: string, label: string, seats: number | null) => ({
      id,
      label,
      area: null,
      seats,
      sort_order: 0,
      updated_at: "",
    })
    heldFixture({
      tableService: true,
      tables: [
        table("t1", "T1", 4),
        table("t2", "T2", null),
        table("b1", "Bar 1", null),
      ],
    })
    const order = (
      id: string,
      table_label: string,
      order_type: "dine_in" | "takeaway",
      order_number: number | null
    ) => ({
      id,
      status: "open" as const,
      version: 1,
      party_id: null,
      party_name: null,
      line_count: 1,
      estimated_gross: "10.00",
      order_type,
      table_label,
      guests: null,
      order_number,
      kitchen_status: null,
      created_by_user_id: "owner",
      created_by_name: "Owner",
      created_at: "2026-09-15T10:00:00Z",
      updated_at: "2026-09-15T10:00:00Z",
    })
    vi.mocked(fetchPosHeldCartPage).mockImplementation(async () => ({
      // Matched without case; a takeaway order does not hold its table.
      items: [
        order("a", "t1", "dine_in", 12),
        order("b", "T2", "dine_in", null),
        order("c", "Bar 1", "takeaway", 3),
      ],
      next_cursor: null,
    }))
    const user = userEvent.setup()
    renderSellWorkspace("owner")
    await openSaleOptions(user)
    await user.click(await screen.findByRole("button", { name: /^Table/ }))
    expect(
      await screen.findByRole("button", { name: "T1, 4 seats, order 12" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "T2, open order" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Bar 1" })).toBeInTheDocument()
    // A held table can still be chosen, for a second order there.
    await user.click(
      screen.getByRole("button", { name: "T1, 4 seats, order 12" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Table/ })
      ).toHaveAccessibleName("Table, T1")
    )
  })
})
