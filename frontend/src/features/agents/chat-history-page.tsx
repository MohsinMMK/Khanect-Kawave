import { useEffect, useState } from "react"
import { Search01Icon, WorkHistoryIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { SearchField } from "@/components/search-field"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { ApiRequestError } from "@/lib/http"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { formatShopDay, formatShopTime, shopToday } from "@/lib/shop-time"

import { FavouriteButton } from "./agent-chat"
import { AgentMark } from "./agent-mark"
import { AgentsEmpty } from "./agents-empty"
import {
  agentChatListKey,
  agentsQueryOptions,
  agentsUnavailable,
  fetchAgentChats,
  type AgentChatSummary,
} from "./agents-api"
import {
  CHAT_GROUP_LABELS,
  FALLBACK_AGENT_COLOUR,
  groupChatsByDay,
  listedAgents,
} from "./agents-model"

/** How long typing rests before the search is sent. */
const SEARCH_PAUSE_MS = 500

/** Why the list could not be read, in the person's language. */
function failedKey(error: unknown): MessageKey {
  const code = error instanceof ApiRequestError ? error.code : null
  if (code === "rate_limited") return "agents.history.tooMany"
  if (code === "statement_timeout") return "agents.history.tooLong"
  return "agents.history.failed"
}

/**
 * Chat history: every saved chat the person can see, newest first, grouped
 * by the shop's day. Search and the agent filter are asked of the server;
 * Load more reads the next page.
 */
export function ChatHistoryPage({
  agentId,
  query,
  onFilterChange,
}: {
  agentId: string
  query: string
  onFilterChange: (next: { agent?: string; q?: string }) => void
}) {
  const t = useT()
  const agents = useQuery(agentsQueryOptions())
  const allAgents = listedAgents(agents.data)
  const unavailable = agentsUnavailable(agents.error)
  // A reload that fails leaves the agents already read in use.
  const ready = Boolean(agents.data) && !unavailable
  const [typed, setTyped] = useState(query)
  // Back, a link or Clear changes the address: the box follows it.
  const [shownQuery, setShownQuery] = useState(query)
  if (shownQuery !== query) {
    setShownQuery(query)
    setTyped(query)
  }
  useEffect(() => {
    if (typed === query) return
    const timer = window.setTimeout(
      () => onFilterChange({ q: typed }),
      SEARCH_PAUSE_MS
    )
    return () => window.clearTimeout(timer)
  }, [typed, query, onFilterChange])

  const chats = useInfiniteQuery({
    queryKey: [...agentChatListKey(agentId, query), "pages"],
    queryFn: ({ pageParam, signal }) =>
      fetchAgentChats({ agent: agentId, q: query }, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    // A new search or filter keeps the last list until its answer arrives.
    placeholderData: (previous) => previous,
    enabled: ready,
  })
  const list = chats.data?.pages.flatMap((page) => page.chats) ?? []
  const groups = groupChatsByDay(list, shopToday())
  const filtered = Boolean(agentId || query)
  const reloadFailed = chats.isError && !chats.isFetchNextPageError

  return (
    <section className="flex flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        title={t("agents.history.title")}
        titleIcon={WorkHistoryIcon}
      />

      {/* The title band holds the title alone from tablet width, so search
          and the agent filter take their own row under it. */}
      <div className="flex flex-wrap items-center gap-2">
        <SearchField
          type="search"
          aria-label={t("agents.history.search")}
          placeholder={t("agents.history.search")}
          className="min-w-0 flex-1 sm:max-w-sm"
          value={typed}
          onValueChange={setTyped}
          onClear={() => {
            setTyped("")
            onFilterChange({ q: "" })
          }}
          clearLabel={t("agents.history.clear")}
          shortcut="/"
          disabled={!ready}
        />
        {ready ? (
          <AppSelect
            id="agent-history-filter"
            aria-label={t("agents.history.agentFilter")}
            value={agentId}
            width="fit"
            placeholder={t("agents.history.allAgents")}
            clearLabel={t("agents.history.allAgents")}
            options={allAgents.map((agent) => ({
              value: agent.id,
              label: agent.name,
              media: <AgentMark colour={agent.colour} size="xs" />,
            }))}
            onChange={(agent) => onFilterChange({ agent })}
          />
        ) : null}
      </div>

      {agents.isPending || (ready && chats.isPending) ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : unavailable ? (
        <AgentsEmpty
          kind="read-only"
          icon={unavailable === "missing" ? WorkHistoryIcon : undefined}
          title={
            unavailable === "missing"
              ? t("agents.missing.title")
              : t("agents.denied.title")
          }
          text={
            unavailable === "missing"
              ? t("agents.missing.text")
              : t("agents.denied.text")
          }
        />
      ) : !ready || (chats.isError && list.length === 0) ? (
        <ErrorAlert
          error={ready ? chats.error : agents.error}
          recovery={t(failedKey(ready ? chats.error : agents.error))}
          onRetry={() => void (ready ? chats.refetch() : agents.refetch())}
          retryLabel={t("agents.retry")}
        />
      ) : list.length === 0 ? (
        filtered ? (
          <Empty kind="no-results">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("agents.history.noMatch")}</EmptyTitle>
              <EmptyDescription>
                {t("agents.history.noMatchText")}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setTyped("")
                  onFilterChange({ agent: "", q: "" })
                }}
              >
                {t("agents.history.clear")}
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <AgentsEmpty
            kind="nothing-yet"
            icon={WorkHistoryIcon}
            title={t("agents.history.empty")}
            text={t("agents.history.emptyText")}
            action={
              <Button render={<Link to="/agents" />}>
                {t("agents.history.askAgent")}
              </Button>
            }
          />
        )
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((group) => (
            <section
              key={group.group}
              aria-labelledby={`agent-history-${group.group}`}
              className="flex flex-col gap-1"
            >
              <SectionTitle id={`agent-history-${group.group}`} size="sm">
                {t(CHAT_GROUP_LABELS[group.group])}
              </SectionTitle>
              <ul className="flex flex-col divide-y">
                {group.chats.map((chat) => (
                  <ChatRow
                    key={chat.id}
                    chat={chat}
                    recent={
                      group.group === "today" || group.group === "yesterday"
                    }
                    agent={allAgents.find(
                      (agent) => agent.id === chat.agent_id
                    )}
                  />
                ))}
              </ul>
            </section>
          ))}
          {chats.isError ? (
            // The chats already read stay on screen.
            <p role="alert" className="text-center text-sm text-destructive">
              {t(failedKey(chats.error))}
            </p>
          ) : null}
          {reloadFailed ? (
            // More would clear the failure and leave these chats out of date.
            <Button
              type="button"
              variant="outline"
              className="self-center"
              disabled={chats.isFetching}
              onClick={() => void chats.refetch()}
            >
              {t("agents.retry")}
            </Button>
          ) : chats.hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              className="self-center"
              disabled={chats.isFetchingNextPage}
              onClick={() => void chats.fetchNextPage()}
            >
              {t("agents.history.loadMore")}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  )
}

function ChatRow({
  chat,
  agent,
  recent,
}: {
  chat: AgentChatSummary
  /** Today and yesterday show the time; older chats show their day. */
  recent: boolean
  agent: { id: string; name: string; colour: string } | undefined
}) {
  const t = useT()
  return (
    // The whole row opens the chat: the title's link stretches over it, and
    // the favourite star sits above it.
    <li className="relative">
      <Item variant="list-row" size="row-flush" interactive="text">
        <AgentMark colour={agent?.colour ?? FALLBACK_AGENT_COLOUR} size="xs" />
        <ItemContent className="min-w-0">
          <ItemTitle className="max-w-full">
            <Link
              to="/agents"
              search={{ agent: chat.agent_id, chat: chat.id }}
              dir="auto"
              className="min-w-0 truncate after:absolute after:inset-0 hover:underline focus-visible:underline"
            >
              {chat.title}
            </Link>
          </ItemTitle>
          <ItemDescription>
            <span className="block truncate">
              {[
                agent?.name,
                chat.message_count === 1
                  ? t("agents.history.oneMessage")
                  : t("agents.history.messages", {
                      count: chat.message_count,
                    }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </ItemDescription>
        </ItemContent>
        <time
          dateTime={chat.last_message_at}
          className="shrink-0 text-xs text-muted-foreground tabular-nums"
        >
          {recent ? (
            formatShopTime(new Date(chat.last_message_at))
          ) : (
            <bdi dir="ltr">{formatShopDay(chat.last_message_at)}</bdi>
          )}
        </time>
        <span className="relative z-10">
          <FavouriteButton
            chatId={chat.id}
            favourite={chat.favourite}
            iconOnly
          />
        </span>
      </Item>
    </li>
  )
}
