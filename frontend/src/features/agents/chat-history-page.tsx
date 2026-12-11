import { useEffect, useState } from "react"
import { WorkHistoryIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { SearchField } from "@/components/search-field"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useT } from "@/lib/i18n/i18n"
import { formatShopDay, formatShopTime, shopToday } from "@/lib/shop-time"

import { FavouriteButton } from "./agent-chat"
import { AgentMark } from "./agent-mark"
import {
  agentChatListKey,
  agentsQueryOptions,
  agentsUnavailable,
  fetchAgentChats,
  type AgentChatSummary,
} from "./agents-api"
import {
  CHAT_GROUP_LABELS,
  groupChatsByDay,
  listedAgents,
} from "./agents-model"

/** How long typing rests before the search is sent. */
const SEARCH_PAUSE_MS = 300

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
    enabled: agents.isSuccess,
  })
  const list = chats.data?.pages.flatMap((page) => page.chats) ?? []
  const groups = groupChatsByDay(list, shopToday())
  const unavailable = agentsUnavailable(agents.error)
  const filtered = Boolean(agentId || query)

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
          disabled={!agents.isSuccess}
        />
        {agents.isSuccess ? (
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

      {agents.isPending || (agents.isSuccess && chats.isPending) ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : unavailable ? (
        <CalmEmpty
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
      ) : agents.isError || chats.isError ? (
        <ErrorAlert
          error={agents.error ?? chats.error}
          recovery={t("agents.history.failed")}
          onRetry={() =>
            void (agents.isError ? agents.refetch() : chats.refetch())
          }
          retryLabel={t("agents.retry")}
        />
      ) : list.length === 0 ? (
        filtered ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">
              {t("agents.history.noMatch")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setTyped("")
                onFilterChange({ agent: "", q: "" })
              }}
            >
              {t("agents.history.clear")}
            </Button>
          </div>
        ) : (
          <CalmEmpty
            title={t("agents.history.empty")}
            text={t("agents.history.emptyText")}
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
              <h2
                id={`agent-history-${group.group}`}
                className="text-xs font-medium text-muted-foreground"
              >
                {t(CHAT_GROUP_LABELS[group.group])}
              </h2>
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
          {chats.hasNextPage ? (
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
    <li className="flex items-center gap-3 py-2">
      <AgentMark colour={agent?.colour ?? "#9a9a9a"} size="xs" />
      <Link
        to="/agents"
        search={{ agent: chat.agent_id, chat: chat.id }}
        className="flex min-w-0 flex-1 flex-col outline-none hover:underline focus-visible:underline"
      >
        <span className="truncate text-sm font-medium">{chat.title}</span>
        <span className="truncate text-xs text-muted-foreground">
          {[
            agent?.name,
            chat.message_count === 1
              ? t("agents.history.oneMessage")
              : t("agents.history.messages", { count: chat.message_count }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </Link>
      <time
        dateTime={chat.last_message_at}
        className="shrink-0 text-xs text-muted-foreground tabular-nums"
      >
        {recent
          ? formatShopTime(new Date(chat.last_message_at))
          : formatShopDay(chat.last_message_at)}
      </time>
      <FavouriteButton chatId={chat.id} favourite={chat.favourite} iconOnly />
    </li>
  )
}

function CalmEmpty({ title, text }: { title: string; text: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={WorkHistoryIcon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
