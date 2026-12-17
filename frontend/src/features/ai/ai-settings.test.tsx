import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { AppearanceProvider } from "@/lib/appearance-context"
import { SettingsAiSection } from "@/features/settings/settings-ai"
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
} from "@/lib/appearance"
import { loadMessages } from "@/lib/i18n/i18n"

import type { AiPage } from "./ai-api"
import { TEST_PLANS, testAiPage } from "./ai-test-page"

await Promise.all([loadMessages("ai", "en"), loadMessages("ai", "ar")])

/** Not like a real key on purpose. */
const KEY = "test-key-one-1234"
const PASSWORD = "test password one"

type Call = { path: string; method: string; body: Record<string, unknown> }
type Reply = { status?: number; body: unknown }

let page: AiPage
let calls: Call[]
/** Reading the page fails. */
let broken = false
/** What the next change answers; without it the saved page comes back. */
let next: ((call: Call) => Reply | Promise<Reply>) | null

const refusal = (status: number, code: string): Reply => ({
  status,
  body: { error: { code, message: "Server words", details: {} } },
})

class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  page = testAiPage()
  calls = []
  next = null
  broken = false
  vi.stubGlobal("ResizeObserver", QuietResizeObserver)
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const call = {
        path,
        method,
        body: init?.body ? JSON.parse(init.body as string) : {},
      }
      calls.push(call)
      const reply: Reply =
        next && method !== "GET"
          ? await next(call)
          : broken
            ? refusal(500, "internal")
            : { body: page }
      return new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { "Content-Type": "application/json" },
      })
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

function renderAi(over: Partial<AiPage> = {}) {
  page = { ...page, ...over }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retryDelay: 1 } },
  })
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <AppearanceProvider>
        <SettingsAiSection />
      </AppearanceProvider>
    </QueryClientProvider>
  )
  return { queryClient, container, user: userEvent.setup() }
}

const changes = () => calls.filter(({ method }) => method !== "GET")
const choice = (name: RegExp) => screen.findByRole("radio", { name })
const button = (name: string) => screen.findByRole("button", { name })
const dialog = () => screen.findByRole("dialog")

const PLAN = {
  name: "Small test",
  months: 1,
  starts_at: "2026-12-16T21:00:00Z",
  ends_at: "2027-01-16T21:00:00Z",
  resets_at: "2027-01-16T21:00:00Z",
  questions: 100,
  used: 30,
  state: "active" as const,
  next_starts_at: null,
}
const KAWAVE = {
  payer: "kawave" as const,
  plan: PLAN,
  left: 70,
  usage: {
    starts_at: PLAN.starts_at,
    ends_at: PLAN.ends_at,
    total: 30,
    people: [
      { name: "Sara", questions: 29 },
      { name: "Omar", questions: 1 },
    ],
  },
}
const SAVED_KEY = {
  provider: "openai" as const,
  last_four: "1234",
  added_by: "Sara",
  added_at: "2026-12-02T09:00:00Z",
  checked_at: "2026-12-03T09:00:00Z",
  status: "ok" as const,
}
const OWN_KEY = { payer: "own_key" as const, key: SAVED_KEY }
const REQUEST = {
  id: "r1",
  code: "AI-1042",
  kind: "plan" as const,
  plan_name: "Large test",
  months: 12,
  questions: 1_000,
  amount: "12.12",
  currency: "QAR",
  requested_at: "2026-12-17T09:00:00Z",
}

describe("Settings, AI", () => {
  it("shows that it loads, then says what failed and reads again", async () => {
    broken = true
    const { user } = renderAi()
    expect(screen.queryByRole("radio")).toBeNull()
    const again = await screen.findByRole("button", { name: /again|retry/i })
    broken = false
    await user.click(again)
    expect(await choice(/^Off/)).toBeChecked()
  })

  it("has words where there are no plans yet, and nothing to press", async () => {
    const { user } = renderAi({ plans: [] })
    await user.click(await choice(/^Kawave AI/))
    expect(
      await screen.findByText("Plans are not ready yet. Contact Kawave.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Request plan" })).toBeNull()
    expect(changes()).toEqual([])
  })

  it("does not offer a way to pay that this server lacks", async () => {
    renderAi({ available: { kawave: false, own_key: false, providers: [] } })
    expect(await choice(/^Kawave AI/)).toHaveAttribute("aria-disabled", "true")
    expect(await choice(/^Your own key/)).toHaveAttribute(
      "aria-disabled",
      "true"
    )
    expect(screen.getAllByText("Not available right now")).toHaveLength(2)
  })

  it("offers only terms with a price and asks for the chosen one", async () => {
    const { user } = renderAi()
    await user.click(await choice(/^Kawave AI/))
    const terms = await screen.findByRole("group", {
      name: "How long to pay for",
    })
    expect(
      within(terms)
        .getAllByRole("button")
        .map((term) => term.textContent)
    ).toEqual(["Monthly", "Yearly"])
    expect(await choice(/^Small test/)).toBeChecked()
    expect(screen.getByText("QAR 1.11")).toBeInTheDocument()
    expect(screen.getByText("1,000 questions a month")).toBeInTheDocument()
    // Only one plan is sold for a year.
    await user.click(within(terms).getByRole("button", { name: "Yearly" }))
    expect(screen.queryByText("Large test")).toBeNull()
    expect(screen.getByText("QAR 12.12")).toBeInTheDocument()

    next = () => {
      page = testAiPage({ request: REQUEST })
      return { body: page }
    }
    await user.click(await button("Request plan"))
    expect(await screen.findByText("Waiting for your payment")).toBeVisible()
    expect(changes()).toEqual([
      {
        path: "/api/ai/requests",
        method: "POST",
        body: {
          plan_id: "p-small",
          months: 12,
          idempotency_key: expect.stringMatching(/.+/),
        },
      },
    ])
  })

  it("asks again with the same key after an answer got lost", async () => {
    const { user } = renderAi()
    await user.click(await choice(/^Kawave AI/))
    next = () => refusal(500, "internal")
    await user.click(await button("Request plan"))
    expect(await screen.findByText("Nothing was saved")).toBeInTheDocument()
    await user.click(await button("Request plan"))
    await waitFor(() => expect(changes()).toHaveLength(2))
    const [first, second] = changes()
    expect(second!.body.idempotency_key).toBe(first!.body.idempotency_key)
  })

  it("shows how to pay and cancels the request", async () => {
    const { user } = renderAi({ request: REQUEST })
    expect(await screen.findByText("AI-1042")).toBeInTheDocument()
    expect(screen.getByText("Large test, yearly")).toBeInTheDocument()
    expect(screen.getByText("QAR 12.12")).toBeInTheDocument()
    expect(screen.getByText("Requested 17 December 2026")).toBeInTheDocument()
    expect(
      screen.getByText("Bank transfer to the test account")
    ).toBeInTheDocument()
    // Asking never starts anything.
    expect(await choice(/^Kawave AI/)).toBeChecked()
    expect(screen.queryByRole("button", { name: "Request plan" })).toBeNull()
    next = () => {
      page = testAiPage()
      return { body: page }
    }
    await user.click(await button("Cancel request"))
    expect(await choice(/^Off/)).toBeChecked()
    expect(changes()[0]!.path).toBe("/api/ai/requests/r1/cancel")
  })

  it("can switch Kawave AI on again while a payment is open", async () => {
    const { user } = renderAi({ ...KAWAVE, payer: "off", request: REQUEST })
    expect(await choice(/^Off/)).toBeChecked()
    expect(screen.getByText("AI-1042")).toBeInTheDocument()
    await user.click(await choice(/^Kawave AI/))
    expect(await dialog()).toBeInTheDocument()
  })

  it("shows Off once it is chosen while a renewal is open", async () => {
    const ended = {
      ...KAWAVE,
      plan: { ...PLAN, state: "ended" as const },
      left: 0,
      request: REQUEST,
    }
    const { user } = renderAi(ended)
    expect(await choice(/^Kawave AI/)).toBeChecked()
    await user.click(await choice(/^Off/))
    next = () => {
      page = { ...page, payer: "off", version: 4 }
      return { body: page }
    }
    const box = within(await dialog())
    await user.type(box.getByLabelText("Password"), PASSWORD)
    await user.click(box.getByRole("button", { name: "Continue" }))
    await waitFor(async () => expect(await choice(/^Off/)).toBeChecked())
    expect(screen.getByText("AI-1042")).toBeInTheDocument()
  })

  it("lets Off be chosen while a first payment is open", async () => {
    const { user } = renderAi({ request: REQUEST })
    expect(await choice(/^Kawave AI/)).toBeChecked()
    await user.click(await choice(/^Off/))
    expect(await choice(/^Off/)).toBeChecked()
    await user.click(await choice(/^Kawave AI/))
    expect(await choice(/^Kawave AI/)).toBeChecked()
    expect(changes()).toEqual([])
  })

  it("shows a running plan, who used it, and saves a limit at once", async () => {
    const { user } = renderAi(KAWAVE)
    expect(
      await screen.findByText("70 of 100 questions left")
    ).toBeInTheDocument()
    expect(screen.getByText("Resets 17 January")).toBeInTheDocument()
    expect(screen.getByText("Small test, monthly")).toBeInTheDocument()
    // A term that ends at midnight is paid until the day before.
    expect(screen.getByText("16 January 2027")).toBeInTheDocument()
    expect(screen.getByText("29 questions")).toBeInTheDocument()
    expect(screen.getByText("1 question")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()

    next = () => {
      page = { ...page, person_limit: 50, version: 4 }
      return { body: page }
    }
    await user.click(
      screen.getByRole("combobox", { name: "Most one person can ask a month" })
    )
    await user.click(await screen.findByRole("option", { name: "50" }))
    await waitFor(() =>
      expect(changes()).toEqual([
        {
          path: "/api/ai/settings",
          method: "PUT",
          body: {
            payer: "kawave",
            person_limit: 50,
            month_limit: null,
            expected_version: 3,
          },
        },
      ])
    )
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("reads the page again when it changed elsewhere", async () => {
    const { user } = renderAi(KAWAVE)
    next = () => {
      page = { ...page, person_limit: 20, version: 9 }
      return refusal(409, "conflict")
    }
    const limit = await screen.findByRole("combobox", {
      name: "Most one person can ask a month",
    })
    await user.click(limit)
    await user.click(await screen.findByRole("option", { name: "50" }))
    await waitFor(() => expect(limit).toHaveTextContent("20"))
  })

  it.each([
    ["2026-12-18T12:00:00Z", "Your AI plan ends tomorrow"],
    ["2026-12-17T18:00:00Z", "Your AI plan ends today"],
    ["2026-12-22T21:00:00Z", "Your AI plan ends in 5 days"],
  ])("warns before a plan ends on %s", async (ends_at, words) => {
    vi.useFakeTimers({
      now: new Date("2026-12-17T09:00:00Z"),
      toFake: ["Date"],
    })
    const { user } = renderAi({
      ...KAWAVE,
      plan: { ...PLAN, state: "ending", ends_at },
    })
    expect(await screen.findByText(words)).toBeInTheDocument()
    await user.click(await button("Renew"))
    expect(await choice(/^Small test/)).toBeChecked()
    expect(await button("Request plan")).toBeInTheDocument()
    await user.click(await button("Cancel"))
    expect(screen.queryByRole("button", { name: "Request plan" })).toBeNull()
    expect(await button("Renew")).toHaveFocus()
  })

  it("offers to renew an ended plan while something else pays", async () => {
    const { user } = renderAi({
      ...OWN_KEY,
      plan: { ...PLAN, state: "ended" },
    })
    await screen.findByText("Working")
    expect(screen.queryByRole("button", { name: "Renew" })).toBeNull()
    await user.click(await choice(/^Kawave AI/))
    await user.click(await button("Renew"))
    expect(await button("Request plan")).toBeInTheDocument()
    expect(changes()).toEqual([])
  })

  it("blames no password when a change that asks for none is refused", async () => {
    const { user } = renderAi()
    await user.click(await choice(/^Kawave AI/))
    next = () => refusal(401, "unauthenticated")
    await user.click(await button("Request plan"))
    expect(await screen.findByText("Nothing was saved")).toBeInTheDocument()
    expect(screen.queryByText(/password/i)).toBeNull()
  })

  it("has words for a person whose account is gone", async () => {
    renderAi({
      ...OWN_KEY,
      key: { ...SAVED_KEY, added_by: "" },
      usage: { ...KAWAVE.usage, people: [{ name: "", questions: 3 }] },
    })
    expect(await screen.findByText("Someone who left")).toBeInTheDocument()
    expect(screen.getByText("2 December 2026")).toBeInTheDocument()
  })

  it("shades the chosen way to pay and not the chosen plan", async () => {
    const { user } = renderAi()
    await user.click(await choice(/^Kawave AI/))
    await screen.findByRole("button", { name: "Request plan" })
    const group = (name: string) => screen.getByRole("radiogroup", { name })
    expect(group("AI comes from")).toHaveAttribute("data-tinted")
    expect(group("Kawave AI plan")).not.toHaveAttribute("data-tinted")
  })

  it("says when the plan ended, with extra questions still left", async () => {
    renderAi({
      ...KAWAVE,
      plan: { ...PLAN, state: "ended" },
      left: 5,
      extra: { left: 5, ends_at: "2027-06-30T21:00:00Z" },
    })
    expect(
      await screen.findByText("Your AI plan ended on 16 January")
    ).toBeInTheDocument()
    expect(screen.getByText("No questions left")).toBeInTheDocument()
    expect(
      screen.getByText("5 questions left, until 30 June")
    ).toBeInTheDocument()
  })

  const INCLUDED = {
    plan_name: "Starter",
    questions: 100,
    used: 30,
    resets_at: "2026-12-31T21:00:00Z",
    ends_at: "2026-12-31T21:00:00Z",
  }
  const PACKS = TEST_PLANS.filter(({ kind }) => kind === "extra")

  it("switches on the questions in the shop's plan without selling one", async () => {
    const { user } = renderAi({ included: INCLUDED, left: 70, plans: PACKS })
    expect(await choice(/^Off/)).toBeChecked()
    expect(
      screen.getByText("Questions each month in your plan")
    ).toBeInTheDocument()
    await user.click(await choice(/^Kawave AI/))
    expect(await dialog()).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Request plan" })).toBeNull()
    expect(
      screen.queryByText("Plans are not ready yet. Contact Kawave.")
    ).toBeNull()
  })

  it("shows the plan's questions, when new ones start, and sells more", async () => {
    const { user } = renderAi({
      payer: "kawave",
      included: INCLUDED,
      left: 70,
      plans: PACKS,
    })
    expect(
      await screen.findByText("70 of 100 questions left")
    ).toBeInTheDocument()
    expect(screen.getByText("Resets 1 January")).toBeInTheDocument()
    expect(screen.getByText("Starter")).toBeInTheDocument()
    expect(screen.getByText("100 questions a month")).toBeInTheDocument()
    await user.click(await button("Add questions"))
    expect(within(await dialog()).getByText("QAR 3.33")).toBeInTheDocument()
  })

  it("can switch on a plan whose questions are used up", async () => {
    const { user } = renderAi({
      included: { ...INCLUDED, used: 120, resets_at: null },
      left: 0,
      plans: [],
    })
    await user.click(await choice(/^Kawave AI/))
    expect(await dialog()).toBeInTheDocument()
    expect(await screen.findByText("No questions left")).toBeInTheDocument()
    expect(screen.getByText("Until 31 December")).toBeInTheDocument()
  })

  it("names both plans while a paid one runs beside the shop's", async () => {
    renderAi({ ...KAWAVE, included: INCLUDED, left: 140, plans: PACKS })
    expect(await screen.findByText("Your Kawave plan")).toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: /^Starter/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("progressbar", { name: /^Small test/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Change plan" })).toBeNull()
  })

  it("says nothing about an ended AI plan once the shop's has questions", async () => {
    renderAi({
      ...KAWAVE,
      plan: { ...PLAN, state: "ended" },
      included: INCLUDED,
      left: 70,
    })
    await screen.findByText("70 of 100 questions left")
    expect(screen.queryByRole("button", { name: "Renew" })).toBeNull()
    expect(screen.queryByText("Plan ended")).toBeNull()
  })

  it("shows a paid plan that waits to start, with nothing to renew", async () => {
    renderAi({
      ...KAWAVE,
      left: 0,
      plan: {
        ...PLAN,
        state: "ended",
        next_starts_at: "2027-01-31T21:00:00Z",
      },
    })
    expect(await screen.findByText("Starts 1 February")).toBeInTheDocument()
    expect(screen.getByText("1 February 2027")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Renew" })).toBeNull()
  })

  it("asks for extra questions", async () => {
    const { user } = renderAi(KAWAVE)
    await user.click(await button("Add questions"))
    const box = within(await dialog())
    expect(box.getByRole("radio", { name: /^50 questions/ })).toBeChecked()
    expect(box.getByText("QAR 3.33")).toBeInTheDocument()
    next = () => refusal(409, "conflict")
    await user.click(box.getByRole("button", { name: "Request" }))
    expect(
      await box.findByText(
        "These settings changed meanwhile. Check them, then try again."
      )
    ).toBeInTheDocument()
    next = () => {
      page = {
        ...page,
        request: { ...REQUEST, kind: "extra", questions: 50 },
      }
      return { body: page }
    }
    await user.click(box.getByRole("button", { name: "Request" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(changes()[1]!.body).toMatchObject({ plan_id: "p-extra" })
    expect(await screen.findByText("50 questions")).toBeInTheDocument()
  })

  it("hides Add questions while no pack is sold", async () => {
    renderAi({
      ...KAWAVE,
      plans: TEST_PLANS.filter(({ kind }) => kind === "plan"),
    })
    await screen.findByText("70 of 100 questions left")
    expect(screen.queryByRole("button", { name: "Add questions" })).toBeNull()
  })

  it("asks for the password before it changes who pays", async () => {
    const { user, queryClient } = renderAi(KAWAVE)
    await user.click(await choice(/^Off/))
    let box = within(await dialog())
    await user.click(box.getByRole("button", { name: "Continue" }))
    expect(changes()).toEqual([])
    const field = box.getByLabelText("Password")
    expect(field).toHaveAttribute("aria-invalid", "true")
    await user.type(field, PASSWORD)
    next = () => refusal(401, "unauthenticated")
    await user.click(box.getByRole("button", { name: "Continue" }))
    expect(
      await box.findByText(/current password is (wrong|incorrect|not)/i)
    ).toBeInTheDocument()
    expect(field).toHaveValue("")
    expect(field).toHaveFocus()

    // Leaving it changes nothing, and the cursor goes back to the choices.
    await user.click(box.getByRole("button", { name: "Cancel" }))
    expect(await choice(/^Kawave AI/)).toBeChecked()
    await waitFor(() =>
      expect(
        screen
          .getByRole("radiogroup", { name: "AI comes from" })
          .contains(document.activeElement)
      ).toBe(true)
    )

    await user.click(await choice(/^Off/))
    box = within(await dialog())
    expect(box.getByLabelText("Password")).toHaveValue("")
    await user.type(box.getByLabelText("Password"), PASSWORD)
    next = () => {
      page = { ...page, payer: "off", version: 4 }
      return { body: page }
    }
    await user.click(box.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(await choice(/^Off/)).toBeChecked()
    expect(changes()[1]!.body).toEqual({
      payer: "off",
      person_limit: null,
      month_limit: null,
      expected_version: 3,
      current_password: PASSWORD,
    })
    expectNowhere(queryClient, PASSWORD)
  })
})

/** Not in a query, a mutation, the browser's storage or on the page. */
function expectNowhere(queryClient: QueryClient, secret: string) {
  const kept = JSON.stringify([
    queryClient
      .getQueryCache()
      .getAll()
      .map(({ queryKey, state }) => [queryKey, state]),
    queryClient
      .getMutationCache()
      .getAll()
      .map(({ options, state }) => [options, state]),
    ...[localStorage, sessionStorage].flatMap((storage) =>
      Array.from({ length: storage.length }, (_, index) =>
        storage.getItem(storage.key(index)!)
      )
    ),
  ])
  expect(kept).not.toContain(secret)
  expect(document.body.innerHTML).not.toContain(secret)
  for (const input of document.querySelectorAll("input"))
    expect(input.value).not.toContain(secret)
}

describe("the shop's own key", () => {
  const open = async () => {
    const view = renderAi()
    await view.user.click(await choice(/^Your own key/))
    return { ...view, box: within(await dialog()) }
  }

  it("checks the key with the password and keeps neither", async () => {
    const { user, box, queryClient } = await open()
    const save = box.getByRole("button", { name: "Check and save" })
    expect(save).toBeDisabled()
    const field = box.getByLabelText("Key")
    expect(field).toHaveAttribute("type", "password")
    expect(field).toHaveAttribute("autocomplete", "off")
    await user.click(field)
    await user.paste(` ${KEY} `)
    await user.click(save)
    expect(changes()).toEqual([])
    expect(box.getByLabelText("Password")).toHaveFocus()
    await user.type(box.getByLabelText("Password"), PASSWORD)

    let answer = () => {}
    next = () =>
      new Promise((resolve) => {
        answer = () => {
          page = testAiPage(OWN_KEY)
          resolve({ body: page })
        }
      })
    await user.click(box.getByRole("button", { name: "Continue" }))
    expect(await box.findByText("Checking…")).toBeInTheDocument()
    // It cannot be closed half way.
    await user.keyboard("{Escape}")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    const held = JSON.stringify(
      queryClient
        .getMutationCache()
        .getAll()
        .map(({ state }) => state)
    )
    expect(held).not.toContain(KEY)
    answer()

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(changes()).toEqual([
      {
        path: "/api/ai/key",
        method: "PUT",
        body: { provider: "openai", key: KEY, current_password: PASSWORD },
      },
    ])
    expect(await screen.findByText("Working")).toBeInTheDocument()
    expect(screen.getByText(/Ends in .*1234/)).toBeInTheDocument()
    expectNowhere(queryClient, KEY)
    expectNowhere(queryClient, PASSWORD)
  })

  it.each([
    [400, "validation_failed", "Paste the whole key"],
    [422, "ai_key_refused", "DeepSeek refused this key."],
    [422, "ai_key_no_credit", "DeepSeek says the account has no money left."],
    [503, "ai_key_unreachable", "DeepSeek did not answer."],
  ])(
    "stays open after %i %s and asks no password twice",
    async (status, code, words) => {
      const { user, box } = await open()
      await user.click(box.getByRole("combobox", { name: "Company" }))
      await user.click(await screen.findByRole("option", { name: "DeepSeek" }))
      await user.type(box.getByLabelText("Key"), KEY)
      await user.click(box.getByRole("button", { name: "Check and save" }))
      await user.type(box.getByLabelText("Password"), PASSWORD)
      next = () => refusal(status, code)
      await user.click(box.getByRole("button", { name: "Continue" }))
      expect(
        await box.findByText((text) => text.startsWith(words))
      ).toBeInTheDocument()
      const field = box.getByLabelText("Key")
      expect(field).toHaveValue(KEY)
      expect(field).toHaveFocus()
      // A company that does not answer says nothing about the key.
      if (code === "ai_key_unreachable") {
        expect(field).not.toHaveAttribute("aria-invalid", "true")
        expect(field).not.toHaveAccessibleDescription()
      } else {
        expect(field).toHaveAttribute("aria-invalid", "true")
        expect(field.getAttribute("aria-describedby")).toBeTruthy()
        expect(field).toHaveAccessibleDescription(
          expect.stringContaining(words)
        )
        expect(box.queryByText("Nothing was saved")).toBeNull()
      }
      await user.click(box.getByRole("button", { name: "Check and save" }))
      await waitFor(() => expect(changes()).toHaveLength(2))
      expect(changes()[1]!.body).toEqual({
        provider: "deepseek",
        key: KEY,
        current_password: PASSWORD,
      })
    }
  )

  it.each([
    [401, "unauthenticated", /current password/i],
    [429, "rate_limited", /Too many tries/],
    [409, "ai_own_key_unavailable", /cannot be used yet/],
  ])(
    "says why after %i %s and asks the password again",
    async (status, code, words) => {
      const { user, box } = await open()
      await user.type(box.getByLabelText("Key"), KEY)
      await user.click(box.getByRole("button", { name: "Check and save" }))
      await user.type(box.getByLabelText("Password"), PASSWORD)
      next = () => refusal(status, code)
      await user.click(box.getByRole("button", { name: "Continue" }))
      expect(await box.findByText(words)).toBeInTheDocument()
      expect(box.getByLabelText("Password")).toHaveValue("")
      expect(box.getByLabelText("Password")).toHaveFocus()
    }
  )

  it("forgets the key when it closes", async () => {
    const { user, box, queryClient } = await open()
    await user.type(box.getByLabelText("Key"), KEY)
    await user.click(box.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expectNowhere(queryClient, KEY)
    expect(await choice(/^Off/)).toBeChecked()
    await user.click(await choice(/^Your own key/))
    expect(within(await dialog()).getByLabelText("Key")).toHaveValue("")
  })

  it("checks a saved key and shows why it stopped", async () => {
    const { user } = renderAi(OWN_KEY)
    expect(await screen.findByText("2 December 2026 by Sara")).toBeVisible()
    // No answer says nothing about the key.
    next = () => refusal(503, "ai_key_unreachable")
    await user.click(await button("Check now"))
    await waitFor(async () => expect(await button("Check now")).toBeEnabled())
    expect(screen.getByText("Working")).toBeInTheDocument()

    // A key that stopped is an answer, not a refusal.
    next = () => {
      page = { ...page, key: { ...SAVED_KEY, status: "no_credit" } }
      return { body: page }
    }
    await user.click(await button("Check now"))
    expect(
      await screen.findByText("OpenAI says the account has no money left")
    ).toBeInTheDocument()
    expect(screen.getByText("No money left")).toBeInTheDocument()
    expect(changes()[0]).toMatchObject({
      path: "/api/ai/key/check",
      method: "POST",
    })
  })

  it("replaces a key of the same company", async () => {
    const { user } = renderAi({
      ...OWN_KEY,
      key: { ...SAVED_KEY, provider: "deepseek", status: "refused" },
    })
    expect(
      await screen.findByText("DeepSeek refused this key")
    ).toBeInTheDocument()
    await user.click(await button("Replace"))
    const box = within(await dialog())
    expect(box.getByText("Replace your key")).toBeInTheDocument()
    expect(box.getByRole("combobox", { name: "Company" })).toHaveTextContent(
      "DeepSeek"
    )
    await user.type(box.getByLabelText("Key"), KEY)
    await user.click(box.getByRole("button", { name: "Check and save" }))
    await user.type(box.getByLabelText("Password"), PASSWORD)
    next = () => {
      page = { ...page, key: { ...SAVED_KEY, provider: "deepseek" } }
      return { body: page }
    }
    await user.click(box.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(changes()[0]).toEqual({
      path: "/api/ai/key",
      method: "PUT",
      body: { provider: "deepseek", key: KEY, current_password: PASSWORD },
    })
    expect(screen.queryByText("DeepSeek refused this key")).toBeNull()
    expect(screen.getByText("Working")).toBeInTheDocument()
  })

  it.each([
    ["own_key", /^Your own key/, { ...KAWAVE, key: SAVED_KEY }],
    ["kawave", /^Kawave AI/, { ...KAWAVE, ...OWN_KEY }],
  ] as const)(
    "switches to %s with the password alone",
    async (payer, name, from) => {
      const { user } = renderAi(from)
      await user.click(await choice(name))
      const box = within(await dialog())
      expect(box.queryByLabelText("Key")).toBeNull()
      await user.type(box.getByLabelText("Password"), PASSWORD)
      next = () => {
        page = { ...page, payer, version: 4 }
        return { body: page }
      }
      await user.click(box.getByRole("button", { name: "Continue" }))
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      expect(await choice(name)).toBeChecked()
      expect(changes()).toEqual([
        {
          path: "/api/ai/settings",
          method: "PUT",
          body: expect.objectContaining({ payer, current_password: PASSWORD }),
        },
      ])
    }
  )

  it("removes a key with the password", async () => {
    const { user } = renderAi(OWN_KEY)
    await user.click(await button("Remove"))
    const box = within(await dialog())
    expect(box.getByText("Remove this key?")).toBeInTheDocument()
    await user.type(box.getByLabelText("Password"), PASSWORD)
    next = () => {
      page = testAiPage()
      return { body: page }
    }
    await user.click(box.getByRole("button", { name: "Remove" }))
    expect(await choice(/^Off/)).toBeChecked()
    expect(changes()[0]).toMatchObject({
      path: "/api/ai/key/remove",
      body: { current_password: PASSWORD },
    })
  })

  it("counts its questions and lets the owner set a month's most", async () => {
    const { user } = renderAi({
      ...OWN_KEY,
      usage: { ...testAiPage().usage, total: 1_234 },
    })
    expect(await screen.findByText("1,234")).toBeInTheDocument()
    await user.click(
      screen.getByRole("combobox", { name: "Most questions a month" })
    )
    await user.click(await screen.findByRole("option", { name: "300" }))
    await waitFor(() =>
      expect(changes()[0]!.body).toMatchObject({ month_limit: 300 })
    )
  })

  it("keeps answering while the owner looks at plans", async () => {
    const { user } = renderAi(OWN_KEY)
    await user.click(await choice(/^Kawave AI/))
    expect(
      await screen.findByText(
        "Your own key answers until you switch to Kawave AI"
      )
    ).toBeInTheDocument()
    expect(await button("Request plan")).toBeInTheDocument()
    expect(changes()).toEqual([])
  })
})

describe("in Arabic", () => {
  it("counts in Arabic and keeps codes and money left to right", async () => {
    localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, language: "ar" })
    )
    const { container } = renderAi({
      ...KAWAVE,
      plan: { ...PLAN, questions: 11, used: 8 },
      request: REQUEST,
      extra: { left: 2, ends_at: null },
      left: 5,
    })
    expect(await screen.findByText("متبقٍ 3 من 11 سؤالًا")).toBeInTheDocument()
    expect(screen.getByText("متبقٍ سؤالان")).toBeInTheDocument()
    expect(screen.getByText("يتجدد في 17 يناير")).toBeInTheDocument()
    expect(screen.getByText("AI-1042").closest("bdi")).toHaveAttribute(
      "dir",
      "ltr"
    )
    expect(container.textContent).not.toMatch(/settings\.ai|[{}]/)
  })
})
