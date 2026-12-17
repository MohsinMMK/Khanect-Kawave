import { use } from "react"
import { Clock01Icon, PlayIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { SectionTitle } from "@/components/workspace-heading"
import { useAuth } from "@/lib/auth"
import { useLanguage, useT } from "@/lib/i18n/i18n"
import { jobOf } from "@/lib/jobs"
import { formatShopDay, shopDay, shopToday } from "@/lib/shop-time"

import { AgentChatProvider } from "./agent-chat-provider"
import { AgentMark } from "./agent-mark"
import { AgentSuggestionList } from "./agent-message-parts-view"
import { questionsFor } from "./agent-suggestions"
import { agentChatListKey, fetchAgentChats, type Agent } from "./agents-api"
import { CHAT_GROUP_LABELS, groupChatsByDay } from "./agents-model"
import { useAgentGreeting } from "./use-agent-greeting"

/** How many saved chats a new chat offers; All chats has the rest. */
const PREVIOUS_CHATS = 3

/**
 * A new chat beside the page: the agent greets, says what it is for, and
 * offers three questions that fill the message box and the agent's latest
 * chats.
 */
export function AgentWelcome({
  agent,
  onQuestion,
  onOpenChat,
}: {
  agent: Agent
  /** A question was picked: its words go in the message box. */
  onQuestion: (text: string) => void
  onOpenChat: (chatId: string) => void
}) {
  const t = useT()
  const greeting = useAgentGreeting()
  const panel = use(AgentChatProvider)
  const { user } = useAuth()
  const job = user ? jobOf(user) : null
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="my-auto flex flex-col items-center gap-6 py-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <AgentMark colour={agent.colour} size="lg" />
          <SectionTitle level={3}>{greeting}</SectionTitle>
          <p className="text-sm text-muted-foreground">
            {t("agents.welcome.text")}
          </p>
        </div>
        <AgentSuggestionList
          tone="secondary"
          label={t("agents.welcome.suggestions")}
          suggestions={questionsFor(agent, job, 3).map(({ text, icon }) => ({
            id: text,
            text: t(text),
            icon,
          }))}
          onSuggestion={({ text }) => onQuestion(text)}
        />
        {import.meta.env.DEV ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              panel.open({ agentId: agent.id, chatId: null, example: true })
            }
          >
            <HugeiconsIcon icon={PlayIcon} aria-hidden="true" />
            {t("agents.welcome.example")}
          </Button>
        ) : null}
      </div>
      <PreviousChats agent={agent} onOpenChat={onOpenChat} />
    </div>
  )
}

/** The agent's latest chats, on screens with room for them. */
function PreviousChats({
  agent,
  onOpenChat,
}: {
  agent: Agent
  onOpenChat: (chatId: string) => void
}) {
  const t = useT()
  const language = useLanguage()
  const { data } = useQuery({
    queryKey: agentChatListKey(agent.id, ""),
    queryFn: ({ signal }) =>
      fetchAgentChats({ agent: agent.id, q: "" }, null, signal),
  })
  const chats = (data?.chats ?? []).slice(0, PREVIOUS_CHATS)
  // A new chat needs no word about having none; All chats reports a failure.
  if (chats.length === 0) return null
  const weekday = new Intl.DateTimeFormat(language, {
    weekday: "short",
    timeZone: "UTC",
  })
  return (
    <section
      aria-labelledby="agent-welcome-chats"
      className="flex flex-col gap-1 max-sm:hidden"
    >
      <h3
        id="agent-welcome-chats"
        className="text-xs font-normal text-muted-foreground"
      >
        {t("agents.previous.title")}
      </h3>
      <ul className="flex flex-col">
        {groupChatsByDay(chats, shopToday()).flatMap(({ group, chats }) =>
          chats.map((chat) => {
            const day = new Date(shopDay(chat.last_message_at) ?? 0)
            return (
              <li key={chat.id}>
                <Button
                  type="button"
                  variant="menu-row"
                  size="menu-row"
                  onClick={() => onOpenChat(chat.id)}
                >
                  <HugeiconsIcon icon={Clock01Icon} aria-hidden="true" />
                  <span
                    dir="auto"
                    className="min-w-0 flex-1 truncate text-start font-normal"
                  >
                    {chat.title}
                  </span>
                  <span className="shrink-0 text-xs font-normal text-muted-foreground">
                    {group === "week" ? (
                      weekday.format(day)
                    ) : group === "older" ? (
                      <bdi dir="ltr">{formatShopDay(chat.last_message_at)}</bdi>
                    ) : (
                      t(CHAT_GROUP_LABELS[group])
                    )}
                  </span>
                </Button>
              </li>
            )
          })
        )}
      </ul>
    </section>
  )
}
