import { ThemeProvider } from "@/components/theme-provider"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { AccountAlert, AccountPage, AccountStep } from "./account-page"
import { Button } from "@/components/ui/button"

async function renderPage(page: React.ReactNode) {
  const root = createRootRoute({
    component: () => (
      <ThemeProvider>
        <Outlet />
      </ThemeProvider>
    ),
  })
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => page,
  })
  const router = createRouter({
    routeTree: root.addChildren([index]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(<RouterProvider router={router} />)
  await screen.findByRole("heading", { level: 1, name: "Sign in page" })
}

describe("AccountPage and AccountStep", () => {
  it("keeps the page heading for screen readers and shows the step's own title and one line", async () => {
    await renderPage(
      <AccountPage
        title="Sign in page"
        headerAction={<button>Sign out</button>}
      >
        <AccountStep title="Sign in" description="Use your email.">
          <p>Fields</p>
        </AccountStep>
      </AccountPage>
    )
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("sr-only")
    const step = screen.getByRole("region", { name: "Sign in" })
    expect(
      within(step).getByRole("heading", { level: 2, name: "Sign in" })
    ).toHaveClass("text-xl")
    expect(within(step).getByText("Use your email.").tagName).toBe("P")
    expect(screen.getAllByRole("banner")[0]).toContainElement(
      screen.getByRole("button", { name: "Sign out" })
    )
    // The marketing panel is gone: only the step's picture fills the aside.
    expect(screen.queryByText(/Your next chapter/)).not.toBeInTheDocument()
  })

  it("pins the action and Back, and submits through the form", async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
    const onBack = vi.fn()
    await renderPage(
      <AccountPage title="Sign in page">
        <AccountStep
          title="Code"
          onBack={onBack}
          onSubmit={onSubmit}
          action={<Button type="submit">Verify</Button>}
          secondary={<Button type="button">Forgot</Button>}
        >
          <p>Fields</p>
        </AccountStep>
      </AccountPage>
    )
    const user = userEvent.setup()
    const bar = document.querySelector('[data-slot="task-action-bar"]')
    expect(bar).toContainElement(screen.getByRole("button", { name: "Verify" }))
    expect(bar).toContainElement(screen.getByRole("button", { name: "Forgot" }))
    await user.click(screen.getByRole("button", { name: "Verify" }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it("draws no action bar and no Back button when the step has none", async () => {
    await renderPage(
      <AccountPage title="Sign in page">
        <AccountStep title="Done" />
      </AccountPage>
    )
    expect(document.querySelector('[data-slot="task-action-bar"]')).toBeNull()
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull()
  })

  it("reports a failure as an alert and a notice with its action", async () => {
    await renderPage(
      <AccountPage title="Sign in page">
        <AccountStep title="Sign in">
          <AccountAlert
            title="Sign-in failed"
            action={<Button>Try again</Button>}
          >
            Invalid username or password.
          </AccountAlert>
        </AccountStep>
      </AccountPage>
    )
    const alert = screen.getByRole("alert")
    expect(within(alert).getByText("Sign-in failed")).toBeInTheDocument()
    expect(
      within(alert).getByRole("button", { name: "Try again" })
    ).toBeInTheDocument()
  })

  it("scrolls a newly shown alert into view, since the button is pinned below", async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    function Raise() {
      const [failed, setFailed] = useState(false)
      return (
        <AccountStep
          title="Sign in"
          action={<Button onClick={() => setFailed(true)}>Go</Button>}
        >
          {failed ? <AccountAlert title="Failed" /> : null}
        </AccountStep>
      )
    }
    await renderPage(
      <AccountPage title="Sign in page">
        <Raise />
      </AccountPage>
    )
    expect(scrollIntoView).not.toHaveBeenCalled()
    await userEvent.setup().click(screen.getByRole("button", { name: "Go" }))
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1))
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByRole("alert"))
  })

  it("starts the scroll area at the top when the step's title changes", async () => {
    function Steps() {
      const [step, setStep] = useState("One")
      return (
        <AccountStep
          title={step}
          action={<Button onClick={() => setStep("Two")}>Next</Button>}
        />
      )
    }
    await renderPage(
      <AccountPage title="Sign in page">
        <Steps />
      </AccountPage>
    )
    const area = document.querySelector<HTMLElement>(
      '[data-slot="account-step-scroll"]'
    )!
    area.scrollTop = 120
    await act(async () => undefined)
    expect(area.scrollTop).toBe(120)
    await userEvent.setup().click(screen.getByRole("button", { name: "Next" }))
    await screen.findByRole("heading", { name: "Two" })
    expect(area.scrollTop).toBe(0)
  })

  describe("on a phone", () => {
    const width = window.innerWidth
    afterEach(() => {
      window.innerWidth = width
    })

    it("keeps the pill to the primary action and puts the link in the content", async () => {
      window.innerWidth = 400
      await renderPage(
        <AccountPage title="Sign in page">
          <AccountStep
            title="Sign in"
            action={<Button type="submit">Continue</Button>}
            secondary={<Button type="button">Forgot</Button>}
          />
        </AccountPage>
      )
      const bar = document.querySelector('[data-slot="task-action-bar"]')
      expect(bar).toContainElement(
        screen.getByRole("button", { name: "Continue" })
      )
      expect(bar).not.toContainElement(
        screen.getByRole("button", { name: "Forgot" })
      )
    })
  })
})
