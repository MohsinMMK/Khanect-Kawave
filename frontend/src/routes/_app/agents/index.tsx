import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { AgentsPage } from "@/features/agents/agents-page"
import { loadMessages } from "@/lib/i18n/i18n"

type AgentsSearch = { agent?: string; chat?: string }

const searchText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

/**
 * `/agents`: ask an agent (`agent`, the default when absent), or read one of
 * its chats full width (`chat`). Both live in the address, so a link or a
 * reload keeps them.
 */
export const Route = createFileRoute("/_app/agents/")({
  validateSearch: (search: Record<string, unknown>): AgentsSearch => ({
    agent: searchText(search.agent),
    chat: searchText(search.chat),
  }),
  // Agents' words load with the page, in the saved language only.
  loader: () => loadMessages("agents"),
  component: AgentsRoute,
})

function AgentsRoute() {
  const { agent, chat } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <AgentsPage
      agentId={agent}
      chatId={chat}
      onOpen={(next) =>
        void navigate({
          search: { agent: next.agent, chat: next.chat },
          replace: next.replace ?? false,
        })
      }
    />
  )
}
