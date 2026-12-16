import type { ReactNode } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { apiRequest } from "@/lib/http"
import type { AuthUser } from "@/lib/types"

import AgentExampleChat from "./agent-example-chat"
import type { Agent } from "./agents-api"

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiRequest: vi.fn(),
}))
// The sources are links; the example itself needs no router.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, children }: { to: string; children?: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}))
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "1", username: "sara", role: "owner" } as AuthUser,
  }),
}))

const AGENT = {
  id: "helper",
  name: "Shop helper",
  colour: "#005f7a",
} as Agent

class QuietResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", QuietResizeObserver)
  vi.useFakeTimers()
})
afterEach(() => {
  // Nothing in the example may reach the server.
  expect(apiRequest).not.toHaveBeenCalled()
  vi.useRealTimers()
})

const wait = (milliseconds: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }))
  await wait(50)
}
async function show(moment: string) {
  fireEvent.click(screen.getByRole("button", { name: "Show" }))
  await wait(50)
  fireEvent.click(screen.getByRole("menuitem", { name: moment }))
  await wait(50)
}
const has = (text: string | RegExp) =>
  expect(screen.getAllByText(text).length).toBeGreaterThan(0)

describe("AgentExampleChat", () => {
  it("tells the whole story, waiting for the answers and the OK", async () => {
    render(<AgentExampleChat agent={AGENT} />)
    has("Example")
    await press(/Chase everyone who is overdue/)
    await wait(500)
    has("Thinking")
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument()
    await wait(20_000)
    has("Question 1 of 2")
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull()

    fireEvent.click(screen.getByRole("radio", { name: /Friendly/ }))
    await press("Next")
    fireEvent.click(screen.getByRole("radio", { name: /Everything/ }))
    await press("Send answers")
    await wait(10_000)
    has("The three reminders are ready. Open one to read or change it.")
    // It waits for the OK, however long that takes.
    await wait(60_000)
    expect(screen.queryByText(/All three reminders are sent/)).toBeNull()

    await press("Send 3 emails")
    await wait(5000)
    has(/All three reminders are sent/)
    expect(screen.queryByRole("button", { name: "Send 3 emails" })).toBeNull()
    for (const name of ["Copy", "Ask again", "Good answer"])
      expect(screen.getByRole("button", { name })).toBeInTheDocument()
  })

  it.each([
    ["Answering live", "Next: also check supplier bills"],
    ["To-do list", "Writing the reminder for Arjun Menon"],
    ["A question", "How should the reminders sound?"],
    ["Waits for your OK", "Send 3 reminders by email?"],
    ["Mentions and actions", /One sale on 14 November/],
    ["Files and photos", "shelf.jpg"],
    ["Something fails", "Could not send the email"],
    ["Finished", "Check again on Sunday"],
  ])("jumps to %s", async (moment, shows) => {
    render(<AgentExampleChat agent={AGENT} />)
    await show(moment)
    has(shows)
  })

  it("opens the actions list at the mentions moment", async () => {
    render(<AgentExampleChat agent={AGENT} />)
    await show("Mentions and actions")
    await wait(1000)
    expect(
      screen.getByRole("option", { name: /Draft a reminder/ })
    ).toBeInTheDocument()
  })

  it("stops an answer, then sends the waiting message", async () => {
    render(<AgentExampleChat agent={AGENT} />)
    await show("Answering live")
    await press("Stop")
    has("Stopped.")
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull()
    await wait(5000)
    has("also check supplier bills")
    expect(screen.queryByText(/^Next: /)).toBeNull()
    has(/This is an example chat/)
  })

  it("sends the failed message again", async () => {
    render(<AgentExampleChat agent={AGENT} />)
    await show("Something fails")
    has("Not sent")
    has(/No internet/)
    await press("Retry")
    await wait(2000)
    expect(screen.queryByText("Not sent")).toBeNull()
    expect(screen.queryByText(/No internet/)).toBeNull()
  })

  it("adds a picked file in the browser only", async () => {
    const { container } = render(<AgentExampleChat agent={AGENT} />)
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: {
        files: [new File(["x"], "shelf-2.png", { type: "image/png" })],
      },
    })
    await wait(300)
    has("shelf-2.png")
    await wait(2000)
    has(/Photo · /)
    await press("Remove shelf-2.png")
    expect(screen.queryByText("shelf-2.png")).toBeNull()
  })

  it("leaves no timer running when it closes", async () => {
    const { unmount } = render(<AgentExampleChat agent={AGENT} />)
    await press(/Chase everyone who is overdue/)
    await wait(500)
    unmount()
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    await wait(20_000)
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})
