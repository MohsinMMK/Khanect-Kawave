import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { subscribeGettingStarted } from "@/components/getting-started-bus"
import { subscribeOnboarding } from "@/components/onboarding/onboarding-bus"

import { LearnGroup } from "./settings-learn"

const reset = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("@/components/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({
    ready: true,
    seen: () => true,
    mark: vi.fn(),
    reset,
  }),
}))

vi.mock("@/lib/toast", () => ({ toast }))

afterEach(() => {
  vi.clearAllMocks()
})

describe("LearnGroup", () => {
  it("replays the guide, the tour and the welcome", async () => {
    const user = userEvent.setup()
    const guide = vi.fn()
    const onboarding = vi.fn()
    const stopGuide = subscribeGettingStarted(guide)
    const stopOnboarding = subscribeOnboarding(onboarding)
    render(<LearnGroup />)
    expect(
      screen.getByRole("heading", { name: "Learn Kawave" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open" }))
    expect(guide).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Start" }))
    await user.click(screen.getByRole("button", { name: "Show" }))
    expect(onboarding.mock.calls).toEqual([["tour"], ["welcome"]])
    stopGuide()
    stopOnboarding()
  })

  it("brings the tips back and says so, or says when it could not", async () => {
    const user = userEvent.setup()
    reset.mockResolvedValueOnce(undefined)
    render(<LearnGroup />)
    const tips = screen.getByRole("button", { name: "Show tips again" })
    await user.click(tips)
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Tips will show again")
    )
    reset.mockRejectedValueOnce(new Error("offline"))
    await user.click(tips)
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Tips could not be reset")
    )
    expect(reset).toHaveBeenCalledTimes(2)
  })
})
