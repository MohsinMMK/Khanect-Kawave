import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test"

import { ChatHistoryPage } from "./chat-history-page"

/** What reading the next page answers; null when there is none. */
const more = vi.hoisted(() => ({ refusal: null as [number, string] | null }))
/** Every read answers this; null reads. */
const down = vi.hoisted(() => ({ refusal: null as [number, string] | null }))

const TITLE = "What should I order this week before the weekend rush starts?"

vi.mock("@/components/ui/sidebar", () => ({ SidebarTrigger: () => null }))
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    to,
    params: _params,
    search: _search,
    children,
    ...props
  }: {
    to: string
    params?: unknown
    search?: unknown
    children?: ReactNode
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))
vi.mock("@/lib/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/http")>()
  const answer = (path: string) => {
    if (down.refusal)
      throw new actual.ApiRequestError("English words", ...down.refusal)
    if (more.refusal && /cursor=|q=slow/.test(path))
      throw new actual.ApiRequestError("English words", ...more.refusal)
    return path.startsWith("/api/agent-chats")
      ? {
          chats: [
            {
              id: "c1",
              agent_id: "helper",
              title: TITLE,
              last_message_at: "2025-11-05T09:00:00Z",
              message_count: 2,
              favourite: false,
            },
          ],
          next_cursor: more.refusal ? "next" : null,
        }
      : {
          agents: [
            {
              id: "helper",
              name: "Shop helper",
              colour: "#005f7a",
              enabled: true,
              position: 0,
              archived_at: null,
            },
          ],
          settings: { keep_days: 90, allowed_roles: ["owner"], version: 1 },
          can_manage: true,
        }
  }
  return {
    ...actual,
    apiRequest: vi.fn(async (_method: string, path: string) => answer(path)),
  }
})

function renderHistory(query: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ChatHistoryPage agentId="" query={query} onFilterChange={vi.fn()} />
    </QueryClientProvider>
  )
  return client
}

describe("ChatHistoryPage", () => {
  it("cuts a long title with dots in its own direction, and keeps an older day in order", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatHistoryPage agentId="" query="" onFilterChange={vi.fn()} />
      </QueryClientProvider>
    )
    const title = await screen.findByRole("link", { name: TITLE })
    expect(title).toHaveClass("truncate", "min-w-0")
    expect(title).toHaveAttribute("dir", "auto")
    // Without this, "5 Nov 2025" is reordered in an Arabic page.
    expect(screen.getByText("5 Nov 2025")).toHaveAttribute("dir", "ltr")
  })

  it("keeps the chats on screen when more cannot be read, and says why", async () => {
    more.refusal = [429, "rate_limited"]
    onTestFinished(() => void (more.refusal = null))
    renderHistory("order")
    await userEvent.click(
      await screen.findByRole("button", { name: "Load more" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many searches. Wait a minute, then try again."
    )
    expect(screen.getByRole("link", { name: TITLE })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Load more" })).toBeEnabled()
  })

  it("keeps the chats when a reload fails, and offers to read them again", async () => {
    const client = renderHistory("")
    await screen.findByRole("link", { name: TITLE })
    down.refusal = [503, "unavailable"]
    onTestFinished(() => void (down.refusal = null))
    await act(() => client.invalidateQueries())
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Chats could not load."
    )
    expect(screen.getByRole("link", { name: TITLE })).toBeInTheDocument()
    expect(screen.getByRole("searchbox")).toBeEnabled()
    down.refusal = null
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    expect(screen.getByRole("link", { name: TITLE })).toBeInTheDocument()
  })

  it("says that a search took too long", async () => {
    more.refusal = [503, "statement_timeout"]
    onTestFinished(() => void (more.refusal = null))
    renderHistory("slow")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Try a longer or different word."
    )
  })
})
