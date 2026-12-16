import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"

import { ChatHistoryPage } from "./chat-history-page"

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
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  apiRequest: vi.fn(async (_method: string, path: string) =>
    path.startsWith("/api/agent-chats")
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
          next_cursor: null,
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
  ),
}))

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
})
