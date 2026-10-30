import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vite-plus/test"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useStepSearchParam } from "./use-step-search-param"

function Flow() {
  const { step, setStep } = useStepSearchParam(3)
  return (
    <>
      <button onClick={() => setStep(99)}>Invalid step</button>
      <StepFlow
        step={step}
        onStepChange={setStep}
        steps={[
          { title: "Shop", description: "Shop details" },
          { title: "Contact", description: "Contact details" },
          { title: "Done", description: "Finish" },
        ]}
      >
        <StepPanel step={0}>Shop panel</StepPanel>
        <StepPanel step={1}>Contact panel</StepPanel>
        <StepPanel step={2}>Done panel</StepPanel>
      </StepFlow>
    </>
  )
}

function renderFlow(url: string) {
  const root = createRootRoute({ component: Outlet })
  const route = createRoute({
    getParentRoute: () => root,
    path: "/onboarding",
    validateSearch: (search: Record<string, unknown>) => search,
    component: Flow,
  })
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  const view = render(<RouterProvider router={router} />)
  return { router, history, ...view }
}

describe("useStepSearchParam", () => {
  it("clamps an out-of-range or malformed step to the first step, repairs the URL and defaults an absent step", async () => {
    for (const value of [
      "0",
      "4",
      "-1",
      "NaN",
      "1.5",
      "",
      "nope",
      "true",
      "null",
      "[1]",
    ]) {
      const { router, unmount } = renderFlow(
        `/onboarding?step=${value}&keep=yes`
      )
      expect(
        await screen.findByRole("heading", { name: "Shop" })
      ).toBeInTheDocument()
      await waitFor(() =>
        expect(router.state.location.search, `step=${value}`).toMatchObject({
          step: 1,
          keep: "yes",
        })
      )
      unmount()
    }

    renderFlow("/onboarding")
    expect(
      await screen.findByRole("heading", { name: "Shop" })
    ).toBeInTheDocument()
  })

  it("round-trips controlled steps using replacement and preserves unrelated search", async () => {
    const user = userEvent.setup()
    const { router, history, unmount } = renderFlow(
      "/onboarding?step=2&keep=yes"
    )
    expect(
      await screen.findByRole("heading", { name: "Contact" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        step: 3,
        keep: "yes",
      })
    )
    expect(history.length).toBe(1)
    const url = router.state.location.href
    unmount()
    const next = renderFlow(url)
    expect(
      await screen.findByRole("heading", { name: "Done" })
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back" }))
    await waitFor(() =>
      expect(next.router.state.location.search).toMatchObject({
        step: 2,
        keep: "yes",
      })
    )
    await user.click(screen.getByRole("button", { name: "Invalid step" }))
    await waitFor(() =>
      expect(next.router.state.location.search).toMatchObject({
        step: 1,
        keep: "yes",
      })
    )
    await act(() =>
      next.router.navigate({ to: "/onboarding", search: { step: 2 } })
    )
    expect(
      await screen.findByRole("heading", { name: "Contact" })
    ).toBeInTheDocument()
  })
})

function PushFlow() {
  const { step, setStep } = useStepSearchParam(3, { pushHistory: true })
  return (
    <>
      <button onClick={() => setStep(99)}>Invalid step</button>
      <button onClick={() => setStep(0, "replace")}>Replace to shop</button>
      <StepFlow
        step={step}
        onStepChange={setStep}
        steps={[
          { title: "Shop", description: "Shop details" },
          { title: "Contact", description: "Contact details" },
          { title: "Done", description: "Finish" },
        ]}
      >
        <StepPanel step={0}>Shop panel</StepPanel>
        <StepPanel step={1}>Contact panel</StepPanel>
        <StepPanel step={2}>Done panel</StepPanel>
      </StepFlow>
    </>
  )
}

function renderPushFlow(url: string) {
  const root = createRootRoute({ component: Outlet })
  const route = createRoute({
    getParentRoute: () => root,
    path: "/onboarding",
    validateSearch: (search: Record<string, unknown>) => search,
    component: PushFlow,
  })
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createRouter({ routeTree: root.addChildren([route]), history })
  const view = render(<RouterProvider router={router} />)
  return { router, history, ...view }
}

describe("useStepSearchParam pushHistory", () => {
  it("replaces an absent step with step 1 before later changes push", async () => {
    const user = userEvent.setup()
    const { router, history } = renderPushFlow("/onboarding?keep=yes")
    expect(
      await screen.findByRole("heading", { name: "Shop" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        step: 1,
        keep: "yes",
      })
    )
    expect(history.length).toBe(1)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ step: 2 })
    )
    expect(history.length).toBe(2)
  })

  it("pushes in-range step changes so Back and Forward move between steps", async () => {
    const user = userEvent.setup()
    const { router, history } = renderPushFlow("/onboarding?step=1&keep=yes")
    expect(
      await screen.findByRole("heading", { name: "Shop" })
    ).toBeInTheDocument()
    expect(history.length).toBe(1)

    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        step: 2,
        keep: "yes",
      })
    )
    expect(history.length).toBe(2)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ step: 3 })
    )
    expect(history.length).toBe(3)

    await act(async () => {
      history.back()
    })
    expect(
      await screen.findByRole("heading", { name: "Contact" })
    ).toBeInTheDocument()
    await act(async () => {
      history.forward()
    })
    expect(
      await screen.findByRole("heading", { name: "Done" })
    ).toBeInTheDocument()
  })

  it("still replaces invalid and explicit step changes", async () => {
    const user = userEvent.setup()
    const invalid = renderPushFlow("/onboarding?step=nope&keep=yes")
    expect(
      await screen.findByRole("heading", { name: "Shop" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(invalid.router.state.location.search).toMatchObject({
        step: 1,
        keep: "yes",
      })
    )
    expect(invalid.history.length).toBe(1)
    invalid.unmount()

    const { router, history } = renderPushFlow("/onboarding?step=3&keep=yes")
    expect(
      await screen.findByRole("heading", { name: "Done" })
    ).toBeInTheDocument()
    expect(history.length).toBe(1)
    await user.click(screen.getByRole("button", { name: "Invalid step" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        step: 1,
        keep: "yes",
      })
    )
    expect(history.length).toBe(1)
    await user.click(screen.getByRole("button", { name: "Continue" }))
    await waitFor(() => expect(history.length).toBe(2))
    await user.click(screen.getByRole("button", { name: "Replace to shop" }))
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ step: 1 })
    )
    expect(history.length).toBe(2)
  })
})
