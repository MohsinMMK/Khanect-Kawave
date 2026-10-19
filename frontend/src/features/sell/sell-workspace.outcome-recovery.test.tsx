import { hasRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { foundationDateReadiness } from "@/test/transaction-date-fixtures"
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vite-plus/test"
import { previewPromotions } from "@/lib/api"
import { businessQueryKey } from "@/lib/session-runtime"
import {
  choosePaymentMethod,
  continueToPayment,
  deferred,
  json,
  openMoreDetails,
  registerSellWorkspaceTestHooks,
  removePaymentIfApplied,
  renderSellWorkspace,
} from "./sell-workspace.test-support"

vi.mock("@/lib/api", async (importOriginal) =>
  (await import("./sell-workspace.test-mocks")).saleApiMock(importOriginal)
)
vi.mock("@/components/ui/sidebar", async () =>
  (await import("./sell-workspace.test-mocks")).sidebarMock()
)

registerSellWorkspaceTestHooks()

describe("sale outcome recovery", () => {
  const rejection = (code: string, status = 400) =>
    json({ error: { code, message: "Sale rejected" } }, status)

  function recoveryFixture(responses: (() => Promise<Response>)[]) {
    const commands: Record<string, unknown>[] = []
    let date = "2026-09-15"
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith("/api/auth/me"))
          return json({ id: "owner", username: "owner", role: "owner" })
        if (input.endsWith("/api/transaction-date"))
          return json(foundationDateReadiness(date))
        if (input.endsWith("/api/periods/open"))
          return json([
            {
              id: "period",
              name: "September",
              starts_on: "2026-09-01",
              ends_on: "2026-09-30",
            },
          ])
        if (input.endsWith("/api/variants"))
          return json([
            {
              id: "accessory",
              sku: "CASE",
              name: "Case",
              tracking_mode: "quantity",
              is_active: true,
            },
          ])
        if (input.endsWith("/api/services"))
          return json([{ id: "service", name: "Setup", is_active: true }])
        if (input.endsWith("/api/settings"))
          return json({ tax_status: "not_configured" })
        if (input.includes("/api/pricing/resolve"))
          return json({
            price: "50.00",
            source_type: "saved",
            source_label: "Saved price",
          })
        if (input.endsWith("/api/sales") && init?.method === "POST") {
          commands.push(
            JSON.parse(
              typeof init.body === "string" ? init.body : "{}"
            ) as Record<string, unknown>
          )
          const response = responses[commands.length - 1]
          return response
            ? response()
            : json({ id: "sale", doc_number: "SI-REPLAY", party_id: null })
        }
        return json([])
      })
    )
    // The app shows Sell only after sign-in, so the sale task starts in the
    // signed-in session.
    const queryClient = renderSellWorkspace("owner")
    return {
      queryClient,
      commands,
      changeDate: () => {
        date = "2026-09-16"
      },
    }
  }

  // Lets one test render the sale more than once.
  function resetBetweenRenders() {
    cleanup()
    window.localStorage.clear()
    vi.mocked(previewPromotions).mockReset()
  }

  async function prepareReview(
    user: ReturnType<typeof userEvent.setup>,
    itemKind: "service" | "accessory" = "service"
  ) {
    const accessory = itemKind === "accessory"
    await user.click(
      await screen.findByRole("tab", {
        name: accessory ? "Accessory" : "Service",
      })
    )
    await user.click(
      screen.getByRole("combobox", {
        name: accessory ? "Accessory" : "Service",
      })
    )
    await user.click(
      await screen.findByRole("option", {
        name: accessory ? /^Case .*CASE$/ : "Setup",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByLabelText(accessory ? "Unit price (QAR)" : "Fee (QAR)")
      ).toHaveValue("50.00")
    )
    await user.click(
      screen.getByRole("button", {
        name: accessory ? "Add accessory" : "Add service",
      })
    )
    await continueToPayment(user)
    await openMoreDetails(user)
    await user.click(
      screen.getByRole("combobox", { name: "Accounting period" })
    )
    await user.click(await screen.findByRole("option", { name: "September" }))
    await choosePaymentMethod(user, "Bank transfer")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "50")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Continue to review" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Continue to review" }))
  }

  // One failure-shaped and one success-shaped unknown outcome; the full
  // response matrix lives in lib/http.test.ts.
  it("freezes server-error and malformed-success outcomes and retries the exact original command", async () => {
    for (const response of [
      async () => rejection("internal", 500),
      async () => json({ id: "sale" }, 201),
    ]) {
      resetBetweenRenders()
      const { commands, changeDate, queryClient } = recoveryFixture([response])
      const user = userEvent.setup()
      await prepareReview(user)
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Complete sale" })
        ).toBeEnabled()
      )
      await user.click(screen.getByRole("button", { name: "Complete sale" }))
      expect(
        await screen.findByText("We couldn’t confirm the sale was saved")
      ).toBeInTheDocument()
      expect(hasRetainedPosting()).toBe(true)
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
      await user.click(screen.getByRole("button", { name: "Back" }))
      await user.keyboard("{Escape}")
      expect(
        screen.getByRole("dialog", { name: "Review sale" })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Discard" })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("heading", { name: "Sale complete" })
      ).not.toBeInTheDocument()
      const review = screen.getByRole("region", {
        name: "Check before saving",
      })
      expect(within(review).getByText("September")).toBeInTheDocument()
      expect(within(review).getByText("1 × QAR 50.00")).toBeInTheDocument()
      expect(
        within(review).getByText("Payment 1 · Bank transfer").nextElementSibling
      ).toHaveTextContent("QAR 50.00")
      changeDate()
      vi.mocked(previewPromotions).mockResolvedValue({
        discount: "10.00",
        net: "40.00",
        token: "changed-token",
      })
      await act(async () => {
        await queryClient.refetchQueries({ type: "active" })
      })
      await waitFor(() =>
        expect(
          queryClient
            .getQueriesData<{ token: string }>({
              queryKey: businessQueryKey(["promotion-preview"]),
            })
            .some(([, data]) => data?.token === "changed-token")
        ).toBe(true)
      )
      expect(within(review).getByText("1 × QAR 50.00")).toBeInTheDocument()
      expect(within(review).queryByText("QAR 40.00")).not.toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: "Try again" }))
      expect(
        await screen.findByRole("heading", { name: "Sale complete" })
      ).toBeInTheDocument()
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
      expect(screen.getByText("SI-REPLAY is saved")).toBeInTheDocument()
    }
  })

  it("does not release prior uncertainty after a later promotion rejection", async () => {
    const response = () =>
      json(
        {
          error: {
            code: "conflict",
            message: "The discounts changed. Review them and try again.",
          },
        },
        409
      )
    const { commands } = recoveryFixture([
      async () => {
        throw new TypeError("Lost response")
      },
      async () => response(),
    ])
    const user = userEvent.setup()
    await prepareReview(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByText("We couldn’t confirm the sale was saved")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
    )
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(
      screen.getByText("We couldn’t confirm the sale was saved")
    ).toBeInTheDocument()
    expect(screen.queryByText("Request failed")).not.toBeInTheDocument()
    expect(screen.queryByText(/Sale rejected/)).not.toBeInTheDocument()
    expect(
      screen.queryByText("Promotion changed. Check the total.")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(3)
    expect(commands[1]).toEqual(commands[0])
    expect(commands[2]).toEqual(commands[0])
  })

  it("releases an initial 409 stock rollback or validation rejection for retained correction", async () => {
    const { commands } = recoveryFixture([
      async () =>
        json(
          {
            error: {
              code: "conflict",
              message: "insufficient accessory quantity",
            },
          },
          409
        ),
    ])
    const user = userEvent.setup()
    await prepareReview(user, "accessory")
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByText("insufficient accessory quantity")
    expect(
      screen.queryByText("We couldn’t confirm the sale was saved")
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      screen.getByRole("button", { name: /^Remove Bank transfer payment/ })
    ).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Back" }))
    const edit = screen.getByRole("button", { name: "Edit Case" })
    expect(edit).toBeEnabled()
    await user.click(edit)
    const price = screen.getByLabelText("Unit price for Case")
    expect(price).toBeEnabled()
    await user.clear(price)
    await user.type(price, "49")
    expect(price).toHaveValue("49")
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled()
    expect(commands).toHaveLength(1)

    // A recognized validation rejection also returns to editable payment.
    resetBetweenRenders()
    const validation = recoveryFixture([
      async () => rejection("validation_failed"),
    ])
    await prepareReview(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await screen.findByText("Sale rejected")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
    )
    expect(
      screen.queryByText("We couldn’t confirm the sale was saved")
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      screen.getByRole("button", { name: /^Remove Bank transfer payment/ })
    ).toBeEnabled()
    await removePaymentIfApplied(user, "Bank transfer")
    await user.clear(screen.getByLabelText("Amount paid"))
    await user.type(screen.getByLabelText("Amount paid"), "49")
    expect(
      screen.getByRole("button", { name: "Continue to review" })
    ).toBeDisabled()
    expect(validation.commands).toHaveLength(1)
  })

  it("keeps one attempted review, command and presentation through pending and unknown resizes", async () => {
    const notifications = new Set<() => void>()
    type ViewportListener =
      | EventListenerOrEventListenerObject
      | ((this: MediaQueryList, event: MediaQueryListEvent) => void)
    vi.stubGlobal("matchMedia", (query: string): MediaQueryList => {
      const listeners = new Map<ViewportListener, () => void>()
      const addListener = (listener: ViewportListener | null) => {
        if (!listener || listeners.has(listener)) return
        const notify = () => {
          const event = Object.assign(new Event("change"), {
            matches: mediaQuery.matches,
            media: query,
          })
          if (typeof listener === "function") listener.call(mediaQuery, event)
          else listener.handleEvent(event)
        }
        listeners.set(listener, notify)
        notifications.add(notify)
      }
      const removeListener = (listener: ViewportListener | null) => {
        if (!listener) return
        const notify = listeners.get(listener)
        if (notify) notifications.delete(notify)
        listeners.delete(listener)
      }
      const mediaQuery: MediaQueryList = {
        get matches() {
          return window.innerWidth < 768
        },
        media: query,
        onchange: null,
        addListener,
        removeListener,
        addEventListener: (_type: string, listener: ViewportListener | null) =>
          addListener(listener),
        removeEventListener: (
          _type: string,
          listener: ViewportListener | null
        ) => removeListener(listener),
        dispatchEvent: () => false,
      }
      return mediaQuery
    })
    const resize = (width: number) =>
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          value: width,
        })
        notifications.forEach((notify) => notify())
      })
    resize(1440)
    const pending = deferred<Response>()
    const { commands } = recoveryFixture([() => pending.promise])
    const user = userEvent.setup()
    await prepareReview(user)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Complete sale" })
      ).toBeEnabled()
    )
    await user.click(screen.getByRole("button", { name: "Complete sale" }))
    await waitFor(() => expect(commands).toHaveLength(1))
    // An open task keeps the sheet it opened in across the 768px breakpoint.
    resize(390)
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="drawer-popup"]')
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: /Completing/ })).toBeDisabled()
    expect(
      screen.getByText("Payment 1 · Bank transfer").nextElementSibling
    ).toHaveTextContent("QAR 50.00")
    await act(async () => {
      pending.reject(new TypeError("Lost response"))
    })
    await screen.findByText("We couldn’t confirm the sale was saved")
    resize(1440)
    expect(
      document.querySelector('[data-slot="sheet-content"]')
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    expect(
      screen.getByText("Payment 1 · Bank transfer").nextElementSibling
    ).toHaveTextContent("QAR 50.00")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(2)
    expect(commands[1]).toEqual(commands[0])
  })

  it("synchronously ignores duplicate posting dispatches", async () => {
    const pending = deferred<Response>()
    const { commands } = recoveryFixture([() => pending.promise])
    const user = userEvent.setup()
    await prepareReview(user)
    const post = screen.getByRole("button", { name: "Complete sale" })
    act(() => {
      fireEvent.click(post)
      fireEvent.click(post)
    })
    await waitFor(() => expect(commands).toHaveLength(1))
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled()
    pending.resolve(json({ id: "sale", doc_number: "SI-ONCE" }))
    await screen.findByRole("heading", { name: "Sale complete" })
    expect(commands).toHaveLength(1)
  })
})
