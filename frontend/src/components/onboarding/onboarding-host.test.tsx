import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { requestOnboarding } from "./onboarding-bus"
import { OnboardingHost } from "./onboarding-host"

const state = vi.hoisted(() => ({
  pathname: "/",
  resolvedPathname: undefined as string | undefined,
  marks: new Set<string>(),
}))
const navigate = vi.hoisted(() => vi.fn())
const mark = vi.hoisted(() =>
  vi.fn((key: string) => {
    state.marks.add(key)
  })
)

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useRouterState: ({
    select,
  }: {
    select: (value: {
      status: "idle" | "pending"
      location: { pathname: string }
      resolvedLocation: { pathname: string }
    }) => unknown
  }) =>
    select({
      status: "idle",
      location: { pathname: state.pathname },
      resolvedLocation: { pathname: state.resolvedPathname ?? state.pathname },
    }),
}))

// The host asks for the home summary to decide whether to show the owner's
// first steps; an empty answer keeps them shown.
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
}))

vi.mock("./use-onboarding", () => ({
  useOnboarding: () => ({
    ready: true,
    seen: (key: string) => state.marks.has(key),
    mark,
    reset: vi.fn(),
  }),
}))

// Stand-ins: the welcome closes at once, so its closing motion ends at once.
vi.mock("./welcome-dialog", () => ({
  WelcomeDialog: ({
    open,
    onClose,
    onTour,
    onClosed,
  }: {
    open: boolean
    onClose: () => void
    onTour: () => void
    onClosed?: () => void
  }) =>
    open ? (
      <div role="dialog" aria-label="Welcome">
        <button type="button" onClick={onClose}>
          Not now
        </button>
        <button type="button" onClick={onTour}>
          Show me around
        </button>
      </div>
    ) : (
      <button type="button" onClick={onClosed}>
        Closing finished
      </button>
    ),
}))

vi.mock("./spotlight-tour", () => ({
  SpotlightTour: ({ onFinish }: { onFinish: () => void }) => (
    <div role="dialog" aria-label="Screen tour">
      <button type="button" onClick={onFinish}>
        Done
      </button>
    </div>
  ),
}))

beforeEach(() => {
  state.pathname = "/"
  state.resolvedPathname = undefined
  state.marks = new Set()
})

afterEach(() => {
  vi.clearAllMocks()
  navigate.mockReset()
})

describe("OnboardingHost", () => {
  it("greets a first visit to Home once and remembers it", async () => {
    const user = userEvent.setup()
    render(<OnboardingHost name="Mona" role="owner" />)
    await user.click(await screen.findByRole("button", { name: "Not now" }))
    expect(mark).toHaveBeenCalledWith("welcome")
    await user.click(screen.getByRole("button", { name: "Closing finished" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
  })

  it("waits for Home before the first welcome", async () => {
    state.pathname = "/settings/system"
    render(<OnboardingHost name="Mona" role="owner" />)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("takes the tour to Home when the welcome is replayed elsewhere", async () => {
    state.pathname = "/settings/system"
    state.marks = new Set(["welcome"])
    // Going Home moves the router there.
    navigate.mockImplementation(() => {
      state.pathname = "/"
    })
    const user = userEvent.setup()
    render(<OnboardingHost name="Mona" role="owner" />)
    act(() => requestOnboarding("welcome"))
    await user.click(
      await screen.findByRole("button", { name: "Show me around" })
    )
    await user.click(screen.getByRole("button", { name: "Closing finished" }))
    expect(navigate).toHaveBeenCalledWith({ to: "/" })
    await user.click(await screen.findByRole("button", { name: "Done" }))
    expect(mark).toHaveBeenCalledWith("tour.shell")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Screen tour" })).toBeNull()
    )
  })

  it("starts the tour only once Home is the page on screen", async () => {
    state.pathname = "/"
    state.resolvedPathname = "/settings/system"
    state.marks = new Set(["welcome"])
    const user = userEvent.setup()
    const { rerender } = render(<OnboardingHost name="Mona" role="owner" />)
    act(() => requestOnboarding("tour"))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole("dialog", { name: "Screen tour" })).toBeNull()
    state.resolvedPathname = undefined
    rerender(<OnboardingHost name="Mona" role="owner" />)
    await user.click(await screen.findByRole("button", { name: "Done" }))
    expect(mark).toHaveBeenCalledWith("tour.shell")
  })

  it("counts a finished tour as the welcome", async () => {
    const user = userEvent.setup()
    render(<OnboardingHost name="Mona" role="owner" />)
    await user.click(
      await screen.findByRole("button", { name: "Show me around" })
    )
    await user.click(screen.getByRole("button", { name: "Closing finished" }))
    await user.click(await screen.findByRole("button", { name: "Done" }))
    expect(mark).toHaveBeenCalledWith("welcome")
  })
})
