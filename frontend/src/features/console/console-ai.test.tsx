import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { toast } from "@/lib/toast"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { ThemeProvider } from "@/components/theme-provider"

import { ConsoleAi } from "./console-ai"
import { aiLastDay } from "./console-ai-model"
import type {
  ConsoleAiPayment,
  ConsoleAiPlan,
  ConsoleAiRequest,
  ConsoleAiShop,
  ConsoleAiView,
  ConsoleOperator,
  ConsoleShopAi,
} from "./console-api"
import { ShopAi } from "./console-shop-ai"

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const DAY = 86_400_000
const fromNow = (days: number) =>
  new Date(Date.now() + days * DAY - 60_000).toISOString()

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

const refusal = (code: string, message: string, status: number) =>
  json({ error: { code, message } }, status)

type Call = { method: string; url: string; body: Record<string, unknown> }

/** Answers by `METHOD /path`; anything else is a 404 and is recorded. */
function mockApi(routes: Record<string, () => Response>): Call[] {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString()
      const method = init?.method ?? "GET"
      calls.push({
        method,
        url,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : {},
      })
      return (
        routes[`${method} ${url}`]?.() ?? refusal("not_found", "not_found", 404)
      )
    })
  )
  return calls
}

const OPERATOR: ConsoleOperator = {
  operator_id: "op-1",
  email: "owner@example.test",
  display_name: "Product Owner",
  role: "super_admin",
  locale: "en",
  time_zone: "Asia/Qatar",
  theme: "system",
  photo_version: null,
  session_expires_at: "2026-10-24T20:00:00Z",
  stepped_up_until: null,
  mail_available: true,
  notifications: {
    new_shop: true,
    long_wait: true,
    failed_email: true,
    daily_summary: false,
  },
}
const VIEWER: ConsoleOperator = { ...OPERATOR, role: "viewer" }

function renderAt(page: ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/console/ai",
        component: () => <>{page}</>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/console/ai"] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const STANDARD: ConsoleAiPlan = {
  id: "standard",
  kind: "plan",
  name: "Standard",
  questions: 1000,
  currency: "QAR",
  price_1: "11.000",
  price_6: "60.000",
  price_12: null,
  offered: true,
  position: 1,
  version: 4,
}
const PACK: ConsoleAiPlan = {
  ...STANDARD,
  id: "pack",
  kind: "extra",
  name: "Top up",
  questions: 200,
  price_1: "5.000",
  price_6: null,
  position: 2,
  version: 1,
}

const REQUEST: ConsoleAiRequest = {
  id: "rq-1",
  business_id: "b-3",
  shop_name: "New Corner",
  code: "AI-1042",
  plan_id: "standard",
  kind: "plan",
  plan_name: "Standard",
  months: 6,
  questions: 1000,
  amount: "55.000",
  currency: "QAR",
  requested_at: "2026-12-10T08:00:00Z",
}

function aiShop(overrides: Partial<ConsoleAiShop> = {}): ConsoleAiShop {
  return {
    business_id: "b-1",
    shop_name: "Corner Mobiles",
    payer: "kawave",
    plan_name: "Standard",
    months: 6,
    starts_at: fromNow(-100),
    ends_at: fromNow(40),
    left: 640,
    questions: 1000,
    status: "active",
    ...overrides,
  }
}

function view(overrides: Partial<ConsoleAiView> = {}): ConsoleAiView {
  return {
    service: {
      paused: false,
      how_to_pay: "Pay at the counter.",
      daily_questions: 900,
      version: 7,
      kawave_key_set: true,
      seal_key_set: false,
      asked_today: 12,
    },
    plans: [PACK, STANDARD],
    requests: [REQUEST],
    shops: [
      aiShop(),
      aiShop({
        business_id: "b-2",
        shop_name: "Old Town Phones",
        ends_at: fromNow(3),
        status: "ending",
      }),
      aiShop({
        business_id: "b-4",
        shop_name: "Key Holders",
        payer: "own_key",
        plan_name: null,
        months: null,
        starts_at: null,
        ends_at: null,
        left: null,
        questions: null,
        status: "own_key",
      }),
    ],
    month: { questions: 4321, cost_micros: 12_340_000 },
    ...overrides,
  }
}

function shopAi(overrides: Partial<ConsoleShopAi> = {}): ConsoleShopAi {
  return {
    payer: "off",
    allowances: [],
    payments: [],
    request: REQUEST,
    month: { questions: 0, cost_micros: 0 },
    ...overrides,
  }
}

const PAYMENT: ConsoleAiPayment = {
  id: "pay-1",
  kind: "plan",
  plan_id: "standard",
  plan_name: "Standard",
  months: 1,
  questions: 1000,
  amount: "11.000",
  currency: "QAR",
  method: "cash",
  reference: "R-77",
  received_on: "2026-12-01",
  operator_name: "Product Owner",
  created_at: "2026-12-01T09:00:00Z",
  reverses_payment_id: null,
}

const choose = async (
  user: ReturnType<typeof userEvent.setup>,
  control: HTMLElement,
  name: string | RegExp
) => {
  await user.click(control)
  await user.click(await screen.findByRole("option", { name }))
}

describe("Console AI page", () => {
  it("lists shops with open requests first, this month and the settings", async () => {
    mockApi({ "GET /api/console/ai": () => json(view()) })
    renderAt(<ConsoleAi operator={VIEWER} />)

    const table = await screen.findByRole("table", { name: "All shops" })
    const rows = within(table).getAllByRole("row").slice(1)
    const names = rows.map(
      (row) => within(row).queryByRole("textbox")?.getAttribute("value") ?? ""
    )
    expect(names.filter(Boolean)).toEqual([
      "New Corner",
      "Corner Mobiles",
      "Old Town Phones",
      "Key Holders",
    ])
    expect(within(table).getByText("Waiting for payment")).toBeInTheDocument()
    expect(within(table).getByText("Ends in 3 days")).toBeInTheDocument()
    expect(within(table).getAllByText("640 of 1,000")).toHaveLength(2)
    expect(within(table).getAllByText("Own key")).toHaveLength(2)

    expect(screen.getByText("4,321")).toBeInTheDocument()
    expect(screen.getByText(/\$12\.34/)).toBeInTheDocument()
    expect(screen.getByText("12 of 900")).toBeInTheDocument()
    expect(screen.getByText("Pay at the counter.")).toBeInTheDocument()
    expect(screen.getByText("Set")).toBeInTheDocument()
    expect(screen.getByText("Not set")).toBeInTheDocument()
    expect(
      screen.getAllByText(/added only in the app’s setup, never here/)
    ).toHaveLength(2)

    // A viewer reads all of it and can change none.
    for (const name of ["Record payment", "Change"])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument()
    await userEvent.click(
      screen.getByRole("button", { name: "More AI actions" })
    )
    expect(
      await screen.findByRole("menuitem", { name: "Refresh" })
    ).toBeVisible()
    expect(
      screen.queryByRole("menuitem", { name: "New plan or pack" })
    ).not.toBeInTheDocument()
  })

  it("says so when it can’t load, tries again, and shows an empty list", async () => {
    const user = userEvent.setup()
    let broken = true
    mockApi({
      "GET /api/console/ai": () =>
        broken
          ? refusal("internal", "Something went wrong.", 500)
          : json(view({ shops: [], requests: [], plans: [] })),
    })
    renderAt(<ConsoleAi operator={OPERATOR} />)
    expect(await screen.findByText("We couldn’t load AI")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Record payment" })
    ).toBeDisabled()
    broken = false
    await user.click(screen.getByRole("button", { name: /try again/i }))
    expect(await screen.findByText("No shop uses AI yet")).toBeInTheDocument()
    expect(screen.getByText("No plans yet")).toBeInTheDocument()
  })

  it("changes the shared settings and keeps the version it opened", async () => {
    const user = userEvent.setup()
    let conflict = true
    const calls = mockApi({
      "GET /api/console/ai": () => json(view()),
      "PUT /api/console/ai/service": () =>
        conflict
          ? refusal(
              "conflict",
              "This changed since you opened it. Reload and try again.",
              409
            )
          : json({}),
    })
    renderAt(<ConsoleAi operator={OPERATOR} />)
    await user.click(await screen.findByRole("button", { name: "Change" }))
    const sheet = await screen.findByRole("dialog", {
      name: "Change AI settings",
    })
    await user.click(
      within(sheet).getByRole("switch", { name: "Pause Kawave AI" })
    )
    const daily = within(sheet).getByLabelText("Questions a day, all shops")
    await user.clear(daily)
    await user.type(daily, "a lot")
    await user.type(within(sheet).getByLabelText("Reason"), "Costs too much")
    await user.click(within(sheet).getByRole("button", { name: "Save" }))
    expect(
      within(sheet).getByText("Use a whole number from 0 to 1,000,000.")
    ).toBeInTheDocument()
    expect(calls.some((call) => call.method === "PUT")).toBe(false)

    await user.clear(daily)
    await user.type(daily, "500")
    await user.click(within(sheet).getByRole("button", { name: "Save" }))
    expect(
      await within(sheet).findByText(/This changed since you opened it/)
    ).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
    conflict = false
    await user.click(within(sheet).getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("AI settings saved.")
    )
    expect(calls.filter((call) => call.method === "PUT").at(-1)?.body).toEqual({
      paused: true,
      how_to_pay: "Pay at the counter.",
      daily_questions: 500,
      expected_version: 7,
      reason: "Costs too much",
      idempotency_key: expect.any(String),
    })
  })

  it("adds an extra pack with one price and edits a plan at its version", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/ai": () => json(view()),
      "POST /api/console/ai/plans": () => json({}),
      "PATCH /api/console/ai/plans/standard": () => json({}),
    })
    renderAt(<ConsoleAi operator={OPERATOR} />)
    await screen.findByRole("table", { name: "All shops" })
    await user.click(screen.getByRole("button", { name: "More AI actions" }))
    await user.click(
      await screen.findByRole("menuitem", { name: "New plan or pack" })
    )
    const sheet = await screen.findByRole("dialog", {
      name: "New plan or pack",
    })
    expect(within(sheet).getByLabelText("Price for 6 months")).toBeVisible()
    await choose(user, within(sheet).getByLabelText("Type"), "Extra pack")
    expect(
      within(sheet).queryByLabelText("Price for 6 months")
    ).not.toBeInTheDocument()
    await user.type(within(sheet).getByLabelText("Name"), "Big pack")
    await user.type(within(sheet).getByLabelText("Questions"), "300")
    await user.type(within(sheet).getByLabelText("Reason"), "Asked for")
    await user.click(within(sheet).getByRole("button", { name: "Add" }))
    expect(within(sheet).getByText("Enter the price.")).toBeInTheDocument()
    await user.type(within(sheet).getByLabelText(/^Price/), "7.5")
    await user.click(within(sheet).getByRole("button", { name: "Add" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Added."))
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      kind: "extra",
      name: "Big pack",
      questions: 300,
      currency: "QAR",
      price_1: "7.50",
      price_6: null,
      price_12: null,
      offered: true,
      position: 3,
      reason: "Asked for",
      idempotency_key: expect.any(String),
    })

    await user.click(
      await screen.findByRole("button", { name: /^Open Standard/ })
    )
    await user.click(
      await screen.findByRole("button", { name: "Edit Standard" })
    )
    const edit = await screen.findByRole("dialog", { name: "Edit Standard" })
    expect(within(edit).queryByLabelText("Type")).not.toBeInTheDocument()
    expect(within(edit).getByLabelText(/^Price for 1 month/)).toHaveValue(
      "11.00"
    )
    await user.click(
      within(edit).getByRole("switch", { name: "Offer it to shops" })
    )
    await user.type(within(edit).getByLabelText("Reason"), "Retired")
    await user.click(within(edit).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved."))
    expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({
      kind: "plan",
      price_1: "11.00",
      price_6: "60.00",
      price_12: null,
      offered: false,
      expected_version: 4,
    })
  })
})

describe("Recording an AI payment", () => {
  it("fills in the open request, says what it will do, and resends the same payment after a fresh code", async () => {
    const user = userEvent.setup()
    let confirmed = false
    let tries = 0
    const calls = mockApi({
      "GET /api/console/ai": () => json(view()),
      "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
      "GET /api/console/shops/b-3/ai": () => json(shopAi()),
      "POST /api/console/auth/step-up": () => {
        tries += 1
        if (tries === 1) return refusal("two_factor_invalid", "Wrong.", 403)
        confirmed = true
        return json({ stepped_up_until: null })
      },
      "POST /api/console/shops/b-3/ai/payments": () =>
        confirmed
          ? json({})
          : refusal("step_up_required", "Enter a code.", 403),
    })
    renderAt(<ConsoleAi operator={OPERATOR} />)
    await user.click(
      await screen.findByRole("button", { name: /^Open New Corner/ })
    )
    expect(await screen.findByText("AI-1042")).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", {
        name: "Record a payment from New Corner",
      })
    )
    const sheet = await screen.findByRole("dialog", { name: "Record payment" })
    expect(await within(sheet).findByLabelText(/Amount received/)).toHaveValue(
      "55.00"
    )
    expect(within(sheet).getByLabelText("Shop")).toHaveValue("New Corner")
    expect(within(sheet).getByText(/^Runs .* to /)).toBeInTheDocument()
    expect(
      within(sheet).getByText(
        "1,000 questions each month. Unused ones do not carry over."
      )
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText("Closes the request AI-1042.")
    ).toBeInTheDocument()
    // Nothing is paid yet, so there is nothing to start after.
    expect(within(sheet).queryByLabelText("Starts")).not.toBeInTheDocument()

    await user.type(within(sheet).getByLabelText("Reference"), " TR-9 ")
    await user.type(within(sheet).getByLabelText("Reason"), "Seen in the bank")
    await user.click(
      within(sheet).getByRole("button", { name: "Save and switch on" })
    )
    const code = await within(sheet).findByLabelText(/code/i)
    await user.type(code, "111111")
    await user.click(
      within(sheet).getByRole("button", { name: "Save and switch on" })
    )
    // A refused code sends nothing again and keeps the payment as it is.
    expect(
      await within(sheet).findByText(
        "That code did not work. Check the time on your phone and try the newest code."
      )
    ).toBeInTheDocument()
    expect(
      calls.filter((call) => call.url.endsWith("/ai/payments"))
    ).toHaveLength(1)
    await user.clear(code)
    await user.type(code, "123456")
    await user.click(
      within(sheet).getByRole("button", { name: "Save and switch on" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Payment saved.")
    )
    const sent = calls.filter((call) => call.url.endsWith("/ai/payments"))
    expect(sent).toHaveLength(2)
    expect(sent[1].body).toEqual(sent[0].body)
    expect(sent[0].body).toEqual({
      plan_id: "standard",
      months: 6,
      amount: "55.00",
      currency: "QAR",
      method: "bank_transfer",
      reference: "TR-9",
      received_on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
      request_id: "rq-1",
      // The server starts it now when nothing runs.
      start: "after_current",
      reason: "Seen in the bank",
      idempotency_key: expect.any(String),
    })
  })

  it.each([
    // 22:30 in Qatar on the 16th is already the 17th further east.
    ["Pacific/Auckland", "Runs 17 Jan 2027 to 17 Jul 2027", "17 Jan 2027"],
    [undefined, "Runs 16 Jan 2027 to 16 Jul 2027", "16 Jan 2027"],
  ])(
    "shows paid days on the shop's clock (%s)",
    async (time_zone, runs, until) => {
      vi.useFakeTimers({
        now: new Date("2026-12-20T09:00:00Z"),
        toFake: ["Date"],
      })
      try {
        const user = userEvent.setup()
        mockApi({
          "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
          "GET /api/console/ai": () => json(view()),
          "GET /api/console/shops/b-3/ai": () =>
            json(
              shopAi({
                time_zone,
                allowances: [
                  {
                    id: "al-1",
                    source: "plan",
                    plan_name: "Standard",
                    questions: 1000,
                    used: 10,
                    starts_at: "2026-12-16T19:30:00Z",
                    ends_at: "2027-01-16T19:30:00Z",
                    payment_id: "pay-1",
                    cancelled_at: null,
                  },
                ],
              })
            ),
        })
        renderAt(<ShopAi businessId="b-3" shopName="New Corner" />)
        expect(await screen.findByText(until)).toBeInTheDocument()
        await user.click(
          await screen.findByRole("button", { name: "Record payment" })
        )
        const sheet = await screen.findByRole("dialog", {
          name: "Record payment",
        })
        expect(await within(sheet).findByText(runs)).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it("puts a payment after a plan that began since the sheet's clock ticked", async () => {
    vi.useFakeTimers({
      now: new Date("2026-12-20T09:00:00Z"),
      toFake: ["Date"],
    })
    try {
      const user = userEvent.setup()
      mockApi({
        "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
        "GET /api/console/ai": () => json(view()),
        "GET /api/console/shops/b-3/ai": () =>
          json(
            shopAi({
              payer: "kawave",
              allowances: [
                {
                  id: "al-1",
                  source: "plan",
                  plan_name: "Standard",
                  questions: 1000,
                  used: 0,
                  starts_at: "2026-12-20T09:00:20Z",
                  ends_at: "2027-01-20T09:00:20Z",
                  payment_id: "pay-1",
                  cancelled_at: null,
                },
              ],
            })
          ),
      })
      renderAt(<ShopAi businessId="b-3" shopName="New Corner" />)
      const record = await screen.findByRole("button", {
        name: "Record payment",
      })
      // Forty seconds on, with no tick of the clock between.
      vi.setSystemTime(new Date("2026-12-20T09:00:40Z"))
      await user.click(record)
      const sheet = await screen.findByRole("dialog", {
        name: "Record payment",
      })
      expect(await within(sheet).findByLabelText("Starts")).toHaveTextContent(
        "After the days already paid for"
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("prices another length by the plan, still closes the request, and keeps the form on a refusal", async () => {
    const user = userEvent.setup()
    const until = fromNow(40)
    const calls = mockApi({
      "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
      "GET /api/console/ai": () => json(view()),
      "GET /api/console/shops/b-3/ai": () =>
        json(
          shopAi({
            payer: "kawave",
            allowances: [
              {
                id: "al-1",
                source: "plan",
                plan_name: "Standard",
                questions: 1000,
                used: 10,
                starts_at: fromNow(-20),
                ends_at: until,
                payment_id: "pay-1",
                cancelled_at: null,
              },
            ],
          })
        ),
      "POST /api/console/shops/b-3/ai/payments": () =>
        refusal("conflict", "The owner cancelled this request.", 409),
    })
    renderAt(<ShopAi businessId="b-3" shopName="New Corner" />)
    await user.click(
      await screen.findByRole("button", { name: "Record payment" })
    )
    const sheet = await screen.findByRole("dialog", { name: "Record payment" })
    const length = await within(sheet).findByLabelText("Paid for")
    expect(within(sheet).getByLabelText("Starts")).toHaveTextContent(
      "After the days already paid for"
    )
    expect(
      within(sheet).getByText("Starts after the days already paid for.")
    ).toBeInTheDocument()
    await choose(user, length, "1 month")
    expect(within(sheet).getByLabelText(/Amount received/)).toHaveValue("11.00")
    expect(
      within(sheet).getByText("Closes the request AI-1042.")
    ).toBeInTheDocument()
    // A pack is another kind of payment: it starts now and leaves the request.
    await choose(user, within(sheet).getByLabelText("Plan"), /^Top up/)
    expect(
      within(sheet).queryByText("Closes the request AI-1042.")
    ).not.toBeInTheDocument()
    expect(within(sheet).queryByLabelText("Starts")).not.toBeInTheDocument()
    await choose(user, within(sheet).getByLabelText("Plan"), /^Standard/)
    await choose(user, within(sheet).getByLabelText("Paid for"), "1 month")
    await choose(user, within(sheet).getByLabelText("Starts"), "Now")
    await user.clear(within(sheet).getByLabelText(/Amount received/))
    await user.type(within(sheet).getByLabelText("Reason"), "Paid in cash")
    await user.click(
      within(sheet).getByRole("button", { name: "Save payment" })
    )
    expect(
      within(sheet).getByText("Enter the QAR amount received, above zero.")
    ).toBeInTheDocument()
    await user.type(within(sheet).getByLabelText(/Amount received/), "10")
    await user.click(
      within(sheet).getByRole("button", { name: "Save payment" })
    )
    expect(
      await within(sheet).findByText(/The owner cancelled this request/)
    ).toBeInTheDocument()
    expect(within(sheet).getByLabelText(/Amount received/)).toHaveValue("10")
    const sent = calls.find((call) => call.method === "POST")?.body
    expect(sent).toMatchObject({
      months: 1,
      amount: "10.00",
      request_id: "rq-1",
      start: "now",
    })
  })
})

describe("A shop’s AI", () => {
  it("shows the questions in its plan, by name and by use", async () => {
    mockApi({
      "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
      "GET /api/console/shops/b-3/ai": () =>
        json(
          shopAi({
            payer: "kawave",
            request: null,
            included: { plan_name: "Starter", questions: 100, used: 30 },
            allowances: [
              {
                id: "al-9",
                source: "included",
                plan_name: null,
                questions: 100,
                used: 30,
                starts_at: fromNow(-10),
                ends_at: fromNow(20),
                payment_id: null,
                cancelled_at: null,
              },
            ],
          })
        ),
    })
    renderAt(<ShopAi businessId="b-3" shopName="New Corner" />)
    expect(
      await screen.findByText("Starter: 30 of 100 used this month")
    ).toBeInTheDocument()
    expect(screen.getAllByText("Included in plan").length).toBeGreaterThan(1)
    expect(screen.getByText("Nothing paid")).toBeInTheDocument()
  })

  const running = {
    id: "al-1",
    source: "plan" as const,
    plan_name: "Standard",
    questions: 1000,
    used: 360,
    starts_at: fromNow(-20),
    ends_at: fromNow(10),
    payment_id: "pay-1",
    cancelled_at: null,
  }
  const reversed = { ...PAYMENT, id: "pay-0", reference: "R-76" }
  const ai = () =>
    shopAi({
      payer: "kawave",
      request: null,
      allowances: [
        running,
        {
          ...running,
          id: "al-2",
          source: "gift",
          plan_name: null,
          questions: 50,
          used: 50,
        },
      ],
      payments: [
        PAYMENT,
        {
          ...reversed,
          id: "pay-9",
          kind: "reversal",
          amount: "-11.000",
          reverses_payment_id: "pay-0",
        },
        reversed,
      ],
      month: { questions: 360, cost_micros: 900_000 },
    })

  it("shows who pays, what is left, gifts and payments to everyone", async () => {
    mockApi({
      "GET /api/console/auth/me": () => json({ operator: VIEWER }),
      "GET /api/console/shops/b-1/ai": () => json(ai()),
    })
    renderAt(<ShopAi businessId="b-1" shopName="Corner Mobiles" />)
    expect(await screen.findByText("Kawave AI")).toBeInTheDocument()
    expect(
      screen.getByText(aiLastDay(running.ends_at, "en", "Asia/Qatar"))
    ).toBeInTheDocument()
    expect(screen.getByText(/360 asked, cost .*0\.90/)).toBeInTheDocument()
    const given = screen.getByRole("table", { name: "Questions given" })
    expect(within(given).getByText("640 of 1,000")).toBeInTheDocument()
    expect(within(given).getByText("Gift from Kawave")).toBeInTheDocument()
    expect(within(given).getByText("Used up")).toBeInTheDocument()
    const payments = screen.getByRole("table", { name: "Payments" })
    expect(within(payments).getByText("Reversal")).toBeInTheDocument()
    expect(within(payments).getByText("Reversed")).toBeInTheDocument()
    for (const name of [/Record payment/, /Give questions/, / actions$/])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument()
  })

  it("reverses a payment once, after saying what stops", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
      "GET /api/console/shops/b-1/ai": () => json(ai()),
      "POST /api/console/shops/b-1/ai/payments/pay-1/reverse": () =>
        json({
          payment_id: "pay-10",
          reverses_payment_id: "pay-1",
          moved: [],
        }),
    })
    renderAt(<ShopAi businessId="b-1" shopName="Corner Mobiles" />)
    // Only the payment that still stands can be reversed.
    const menus = await screen.findAllByRole("button", { name: / actions$/ })
    expect(menus).toHaveLength(1)
    await user.click(menus[0])
    await user.click(
      await screen.findByRole("menuitem", { name: "Reverse payment" })
    )
    const dialog = await screen
      .findByRole("alertdialog")
      .catch(() => screen.findByRole("dialog"))
    expect(
      within(dialog).getByText(/The questions this payment gave Corner Mobiles/)
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/move forward/)).not.toBeInTheDocument()
    await user.type(within(dialog).getByLabelText("Reason"), "Wrong amount")
    await user.click(
      within(dialog).getByRole("button", { name: "Reverse payment" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Payment reversed.")
    )
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      reason: "Wrong amount",
      idempotency_key: expect.any(String),
    })
  })

  it("says that a later plan moves forward, then its new dates", async () => {
    const user = userEvent.setup()
    const later = { ...PAYMENT, id: "pay-2", plan_name: "Large" }
    const now = ai()
    mockApi({
      "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
      "GET /api/console/shops/b-1/ai": () =>
        json({
          ...now,
          time_zone: "Asia/Qatar",
          allowances: [
            ...now.allowances,
            {
              ...running,
              id: "al-3",
              plan_name: "Large",
              used: 0,
              starts_at: running.ends_at,
              ends_at: fromNow(40),
              payment_id: "pay-2",
            },
          ],
          payments: [...now.payments, later],
        }),
      "POST /api/console/shops/b-1/ai/payments/pay-1/reverse": () =>
        json({
          payment_id: "pay-10",
          reverses_payment_id: "pay-1",
          moved: [
            {
              payment_id: "pay-2",
              starts_at: "2026-12-17T05:00:00Z",
              ends_at: "2027-01-17T05:00:00Z",
            },
          ],
        }),
    })
    renderAt(<ShopAi businessId="b-1" shopName="Corner Mobiles" />)
    await user.click(
      await screen.findByRole("button", { name: /^Standard.* actions$/ })
    )
    await user.click(
      await screen.findByRole("menuitem", { name: "Reverse payment" })
    )
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByText(/Plans paid for after this one move forward/)
    ).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText("Reason"), "Wrong amount")
    await user.click(
      within(dialog).getByRole("button", { name: "Reverse payment" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Payment reversed.",
        expect.objectContaining({
          description: "Large now runs 17 Dec 2026 to 17 Jan 2027.",
        })
      )
    )
  })

  it("gives free questions for a number of days", async () => {
    const user = userEvent.setup()
    const calls = mockApi({
      "GET /api/console/auth/me": () => json({ operator: OPERATOR }),
      "GET /api/console/shops/b-1/ai": () => json(ai()),
      "POST /api/console/shops/b-1/ai/gift": () => json({}),
    })
    renderAt(<ShopAi businessId="b-1" shopName="Corner Mobiles" />)
    await user.click(
      await screen.findByRole("button", { name: "Give questions" })
    )
    const sheet = await screen.findByRole("dialog", {
      name: "Give Corner Mobiles questions",
    })
    await user.type(within(sheet).getByLabelText("Reason"), "Sorry")
    await user.click(
      within(sheet).getByRole("button", { name: "Give questions" })
    )
    expect(
      within(sheet).getByText("Use a whole number from 1 to 100,000.")
    ).toBeInTheDocument()
    await user.type(within(sheet).getByLabelText("Questions"), "100")
    await user.click(
      within(sheet).getByRole("button", { name: "Give questions" })
    )
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Questions given.")
    )
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      questions: 100,
      days: 30,
      reason: "Sorry",
      idempotency_key: expect.any(String),
    })
  })
})
