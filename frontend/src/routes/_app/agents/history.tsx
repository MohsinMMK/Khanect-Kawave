import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { ChatHistoryPage } from "@/features/agents/chat-history-page"
import { loadMessages } from "@/lib/i18n/i18n"

type ChatHistorySearch = { agent?: string; q?: string }

const searchText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined

/**
 * `/agents/history`: every saved chat, newest first, grouped by shop day.
 * The agent filter and the search live in the address; changes replace the
 * entry, so Back leaves the page.
 */
export const Route = createFileRoute("/_app/agents/history")({
  validateSearch: (search: Record<string, unknown>): ChatHistorySearch => ({
    agent: searchText(search.agent),
    q: searchText(search.q),
  }),
  loader: () => loadMessages("agents"),
  component: ChatHistoryRoute,
})

function ChatHistoryRoute() {
  const { agent, q } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <ChatHistoryPage
      agentId={agent ?? ""}
      query={q ?? ""}
      onFilterChange={(next) =>
        void navigate({
          search: (previous) => ({
            ...previous,
            agent:
              next.agent === undefined
                ? previous.agent
                : next.agent || undefined,
            q: next.q === undefined ? previous.q : next.q || undefined,
          }),
          replace: true,
        })
      }
    />
  )
}
