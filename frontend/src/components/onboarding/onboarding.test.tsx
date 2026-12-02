import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { OnboardingTip } from "./onboarding-tip"
import { SpotlightTour } from "./spotlight-tour"
import { useOnboarding } from "./use-onboarding"
import { WelcomeDialog } from "./welcome-dialog"

const state = vi.hoisted(() => ({
  marks: ["welcome"] as string[] | null,
  direction: "ltr" as "ltr" | "rtl",
}))

const api = vi.hoisted(() => ({
  fetchOnboardingMarks: vi.fn(),
  saveOnboardingMark: vi.fn(),
  resetOnboardingMarks: vi.fn(),
}))

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", username: "staff", role: "owner" },
    isLoading: false,
    isError: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock("@/lib/account-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/account-api")>()),
  ...api,
}))

vi.mock("@/lib/direction-context", () => ({
  useDirectionSetting: () => ({ direction: state.direction }),
}))

beforeEach(() => {
  state.marks = ["welcome"]
  state.direction = "ltr"
  api.fetchOnboardingMarks.mockImplementation(async () => {
    if (state.marks === null) throw new Error("offline")
    return { marks: [...state.marks] }
  })
  api.saveOnboardingMark.mockImplementation(async (mark: string) => ({
    marks: [mark],
  }))
  api.resetOnboardingMarks.mockImplementation(async () => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

function MarksLoaded() {
  return useOnboarding().ready ? <span>marks loaded</span> : null
}

describe("useOnboarding", () => {
  it("reads the account's marks, marks optimistically and resets", async () => {
    const { result } = renderHook(() => useOnboarding(), { wrapper: wrapper() })
    // Until the marks load, everything counts as seen.
    expect(result.current.ready).toBe(false)
    expect(result.current.seen("tip.sell")).toBe(true)
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(result.current.seen("welcome")).toBe(true)
    expect(result.current.seen("tip.sell")).toBe(false)

    act(() => result.current.mark("tip.sell"))
    await waitFor(() => expect(result.current.seen("tip.sell")).toBe(true))
    expect(api.saveOnboardingMark).toHaveBeenCalledWith("tip.sell")

    // Show tips again brings back only the tips.
    await act(() => result.current.reset())
    expect(api.resetOnboardingMarks).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(result.current.seen("tip.sell")).toBe(false))
    expect(result.current.seen("welcome")).toBe(true)
  })

  it("shows no help when the marks cannot load", async () => {
    state.marks = null
    const { result } = renderHook(() => useOnboarding(), { wrapper: wrapper() })
    await waitFor(() => expect(api.fetchOnboardingMarks).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(result.current.ready).toBe(false)
    expect(result.current.seen("welcome")).toBe(true)
  })
})

describe("OnboardingTip", () => {
  it("shows once until Got it and stays hidden when already seen", async () => {
    const Wrapper = wrapper()
    const { unmount } = render(
      <Wrapper>
        <OnboardingTip
          mark="tip.sell"
          text="onboarding.tip.sell.text"
          title="onboarding.tip.sell.title"
        />
      </Wrapper>
    )
    const tip = await screen.findByRole("note")
    expect(tip).toHaveTextContent("How a sale goes")
    await userEvent.click(screen.getByRole("button", { name: "Got it" }))
    expect(screen.queryByRole("note")).not.toBeInTheDocument()
    expect(api.saveOnboardingMark).toHaveBeenCalledWith("tip.sell")
    unmount()

    state.marks = ["tip.sell"]
    const Seen = wrapper()
    render(
      <Seen>
        <MarksLoaded />
        <OnboardingTip
          mark="tip.sell"
          text="onboarding.tip.sell.text"
          title="onboarding.tip.sell.title"
        />
      </Seen>
    )
    // The marks have loaded, so the tip is hidden because it was seen.
    await screen.findByText("marks loaded")
    expect(screen.queryByRole("note")).not.toBeInTheDocument()
  })
})

describe("WelcomeDialog", () => {
  function renderWelcome(role: "owner" | "cashier") {
    const onClose = vi.fn()
    const onTour = vi.fn()
    render(
      <WelcomeDialog
        name="Mona"
        onClose={onClose}
        onTour={onTour}
        open
        role={role}
      />
    )
    return { onClose, onTour }
  }

  it("leaves the owner's first steps out of a shop already in use", async () => {
    render(
      <WelcomeDialog
        name="Mona"
        onClose={vi.fn()}
        onTour={vi.fn()}
        open
        role="owner"
        shopInUse
      />
    )
    expect(
      await screen.findByRole("heading", { name: "Welcome to Kawave, Mona" })
    ).toBeInTheDocument()
    expect(screen.queryByText("What to do first")).not.toBeInTheDocument()
  })

  it("walks an owner through every slide and ends on the tour", async () => {
    const user = userEvent.setup()
    const { onTour, onClose } = renderWelcome("owner")
    expect(
      await screen.findByRole("heading", { name: "Welcome to Kawave, Mona" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Add your products, record the stock you have, then make a sale."
      )
    ).toBeInTheDocument()
    const slides = screen.getByRole("group", { name: "Welcome slides" })
    expect(slides.querySelectorAll("button")).toHaveLength(5)
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull()

    for (let step = 0; step < 4; step += 1) {
      await user.click(screen.getByRole("button", { name: "Next" }))
    }
    expect(
      screen.getByRole("heading", { name: "Find anything, start anything" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Show me around" }))
    expect(onTour).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it("gives a cashier the selling slides and moves with the arrow keys", async () => {
    const user = userEvent.setup()
    const { onClose } = renderWelcome("cashier")
    await screen.findByRole("heading", { name: "Welcome to Kawave, Mona" })
    screen.getByRole("button", { name: "Next" }).focus()
    const slides = screen.getByRole("group", { name: "Welcome slides" })
    expect(slides.querySelectorAll("button")).toHaveLength(3)
    expect(
      screen.queryByRole("button", { name: /The books keep themselves/ })
    ).toBeNull()

    await user.keyboard("{ArrowRight}")
    expect(
      screen.getByRole("heading", { name: "Sell at the counter" })
    ).toBeInTheDocument()
    expect(screen.getByText(/Open the till before you take cash/)).toBeVisible()
    await user.keyboard("{ArrowLeft}")
    expect(
      screen.getByRole("heading", { name: "Welcome to Kawave, Mona" })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: /Slide 3: Find anything/ })
    )
    await user.click(screen.getByRole("button", { name: "Not now" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("reverses the arrow keys right to left", async () => {
    state.direction = "rtl"
    const user = userEvent.setup()
    renderWelcome("cashier")
    await screen.findByRole("heading", { name: "Welcome to Kawave, Mona" })
    screen.getByRole("button", { name: "Next" }).focus()
    await user.keyboard("{ArrowLeft}")
    expect(
      screen.getByRole("heading", { name: "Sell at the counter" })
    ).toBeInTheDocument()
  })
})

describe("SpotlightTour", () => {
  function place(targets: readonly string[], hidden: readonly string[] = []) {
    for (const name of [...targets, ...hidden]) {
      const element = document.createElement("div")
      element.dataset.tour = name
      element.textContent = name
      document.body.append(element)
    }
    // jsdom lays nothing out: give the visible parts a size.
    Element.prototype.scrollIntoView = vi.fn()
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const name = this.dataset.tour
        const size = name && !hidden.includes(name) ? 40 : 0
        return new DOMRect(10, 10, size * 4, size)
      }
    )
  }

  afterEach(() => {
    document.querySelectorAll("[data-tour]").forEach((node) => node.remove())
  })

  it("visits only the parts on screen for this role and ends with Done", async () => {
    // Setup is the owner's; the overview is out of sight.
    place(["primary", "search", "setup", "account"], ["overview"])
    const onFinish = vi.fn()
    const user = userEvent.setup()
    render(<SpotlightTour onFinish={onFinish} role="cashier" />)
    expect(
      await screen.findByRole("heading", { name: "The next action" })
    ).toBeInTheDocument()
    expect(screen.getByText("1 of 3")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next" }))
    expect(
      await screen.findByRole("heading", { name: "Search and actions" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "The next action" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next" }))
    await user.click(await screen.findByRole("button", { name: "Next" }))
    expect(
      await screen.findByRole("heading", { name: "You and Help" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Setup checklist" })
    ).toBeNull()
    await user.click(screen.getByRole("button", { name: "Done" }))
    expect(onFinish).toHaveBeenCalledTimes(1)
  })

  it("shows the owner the Setup checklist stop and ends on Skip", async () => {
    place(["primary", "setup"])
    const onFinish = vi.fn()
    const user = userEvent.setup()
    render(<SpotlightTour onFinish={onFinish} role="owner" />)
    await screen.findByRole("heading", { name: "The next action" })
    expect(screen.getByText("1 of 2")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next" }))
    expect(
      await screen.findByRole("heading", { name: "Setup checklist" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Skip" }))
    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1))
  })
})
