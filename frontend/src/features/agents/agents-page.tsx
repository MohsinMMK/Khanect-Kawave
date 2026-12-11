import { use, useState, type ReactNode } from "react"
import {
  Add01Icon,
  Clock01Icon,
  Money01Icon,
  Package01Icon,
  RefreshIcon,
  Settings01Icon,
  SparklesIcon,
  WorkHistoryIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { SectionTitle } from "@/components/workspace-heading"
import { useAuth } from "@/lib/auth"
import { jobOf } from "@/lib/jobs"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import { utcToShopWall } from "@/lib/shop-time"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { AgentConversation, FavouriteButton } from "./agent-chat"
import { AgentChatProvider } from "./agent-chat-provider"
import { AgentComposer } from "./agent-composer"
import { AgentMark } from "./agent-mark"
import { AgentSettingsSheet } from "./agent-settings-sheet"
import {
  agentChatKey,
  agentChatsKey,
  agentChatListKey,
  agentsHiddenFor,
  agentsQueryOptions,
  agentsUnavailable,
  fetchAgentChat,
  fetchAgentChats,
  startAgentChat,
  type Agent,
} from "./agents-api"
import { greetingKey, pickAgent, usableAgents } from "./agents-model"
import { CreateAgentDialog } from "./create-agent-dialog"

type OpenTarget = { agent?: string; chat?: string; replace?: boolean }

/** Static examples: they only fill the message box, nothing is suggested. */
const EXAMPLES: ReadonlyArray<{ text: MessageKey; icon: IconSvgElement }> = [
  { text: "agents.example.owes", icon: Money01Icon },
  { text: "agents.example.bestSellers", icon: Clock01Icon },
  { text: "agents.example.reorder", icon: Package01Icon },
  { text: "agents.example.reminder", icon: WorkHistoryIcon },
]

/** How many saved chats the Ask page shows before All chats. */
const PREVIOUS_CHATS = 5

/**
 * Home › Agents (owner approval, 12 Dec 2026): ask the shop's agents and
 * read their chats. Nothing here is AI yet: a message is saved and the
 * agent's side is the server's fixed reply.
 */
export function AgentsPage({
  agentId,
  chatId,
  onOpen,
}: {
  agentId?: string
  chatId?: string
  onOpen: (target: OpenTarget) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const job = user ? jobOf(user) : undefined
  const agents = useQuery(agentsQueryOptions())
  const unavailable = agentsUnavailable(agents.error)
  const hidden = agentsHiddenFor(agents, job)
  const list = usableAgents(agents.data)
  const agent = pickAgent(list, agentId)
  const canManage = agents.data?.can_manage ?? false
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Agent | null>(null)
  const chat = useQuery({
    queryKey: agentChatKey(chatId ?? ""),
    queryFn: ({ signal }) => fetchAgentChat(chatId!, signal),
    enabled: Boolean(chatId && agent),
  })
  const chatTitle = chat.data?.chat.title ?? t("agents.chat.untitled")

  const title = agent ? (
    <span className="flex min-w-0 items-center gap-2">
      {chatId ? (
        <Link
          to="/agents"
          search={{ agent: agent.id }}
          className="shrink-0 font-normal text-muted-foreground hover:text-foreground"
        >
          {t("agents.title")}
        </Link>
      ) : (
        <span className="shrink-0 font-normal text-muted-foreground">
          {t("agents.title")}
        </span>
      )}
      <span aria-hidden="true" className="text-muted-foreground">
        /
      </span>
      {chatId ? (
        <>
          <span className="shrink-0 font-normal text-muted-foreground max-sm:hidden">
            {agent.name}
          </span>
          <span
            aria-hidden="true"
            className="text-muted-foreground max-sm:hidden"
          >
            /
          </span>
          <span className="truncate">{chatTitle}</span>
        </>
      ) : (
        <span className="truncate">
          {t("agents.ask", { name: agent.name })}
        </span>
      )}
    </span>
  ) : (
    t("agents.title")
  )

  return (
    <section
      aria-label={t("agents.region")}
      className="flex min-h-[calc(100dvh-8rem)] flex-col gap-4"
    >
      <WorkspaceToolbar
        titleBand
        title={title}
        titleIcon={SparklesIcon}
        titleProps={{ compact: true }}
        actions={
          chatId && chat.data ? (
            <FavouriteButton
              chatId={chatId}
              favourite={chat.data.chat.favourite}
            />
          ) : null
        }
        moreLabel={t("agents.more")}
        moreActions={[
          {
            label: t("agents.chatHistory"),
            icon: WorkHistoryIcon,
            render: <Link to="/agents/history" />,
          },
        ]}
      />

      {agents.isPending ? (
        <div
          className="flex flex-col items-center gap-4 pt-6"
          aria-busy="true"
          aria-label={t("agents.loading")}
        >
          <Skeleton className="h-8 w-64" />
          <Skeleton className="size-12" />
          <Skeleton className="h-6 w-72" />
          <Skeleton className="h-24 w-full max-w-2xl" />
        </div>
      ) : unavailable === "missing" ? (
        <CalmEmpty
          title={t("agents.missing.title")}
          text={t("agents.missing.text")}
        />
      ) : unavailable === "denied" || hidden ? (
        <CalmEmpty
          title={t("agents.denied.title")}
          text={t("agents.denied.text")}
        />
      ) : agents.isError ? (
        <ErrorAlert
          error={agents.error}
          recovery={t("agents.failed")}
          onRetry={() => void agents.refetch()}
          isRetrying={agents.isFetching}
          retryLabel={t("agents.retry")}
        />
      ) : !agent ? (
        <CalmEmpty
          title={t("agents.none.title")}
          text={canManage ? t("agents.none.text") : t("agents.none.textStaff")}
          action={
            canManage ? (
              <Button type="button" onClick={() => setCreating(true)}>
                <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                {t("agents.addAgent")}
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          <AgentTabs
            agents={list}
            current={agent}
            canManage={canManage}
            onPick={(next) => onOpen({ agent: next.id })}
            onCreate={() => setCreating(true)}
            onNewChat={() => onOpen({ agent: agent.id })}
            onSettings={() => setEditing(agent)}
          />
          {chatId ? (
            <AgentConversation
              key={`${agent.id}:${chatId}`}
              agent={agent}
              chatId={chatId}
              layout="page"
              shortcut
              onChatChange={(next) =>
                onOpen({
                  agent: agent.id,
                  chat: next ?? undefined,
                  replace: true,
                })
              }
            />
          ) : (
            <AskAgent agent={agent} name={firstName(user)} />
          )}
        </>
      )}

      {canManage && agents.data ? (
        <>
          <CreateAgentDialog
            open={creating}
            onOpenChange={setCreating}
            agents={agents.data.agents}
            onCreated={(created) => onOpen({ agent: created.id })}
          />
          <AgentSettingsSheet
            agent={editing}
            onClose={() => setEditing(null)}
            agents={agents.data.agents}
          />
        </>
      ) : null}
    </section>
  )
}

function firstName(user: ReturnType<typeof useAuth>["user"]): string | null {
  if (!user) return null
  return (
    user.identity?.display_name?.trim().split(/\s+/)[0] || user.username || null
  )
}

function CalmEmpty({
  title,
  text,
  action,
}: {
  title: string
  text: string
  action?: ReactNode
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={SparklesIcon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      {action}
    </Empty>
  )
}

/**
 * The agents as tabs (default first), then Add agent for people who manage
 * them; New chat and the agent's Settings sit at the end. Phones scroll the
 * tabs sideways.
 */
function AgentTabs({
  agents,
  current,
  canManage,
  onPick,
  onCreate,
  onNewChat,
  onSettings,
}: {
  agents: readonly Agent[]
  current: Agent
  canManage: boolean
  onPick: (agent: Agent) => void
  onCreate: () => void
  onNewChat: () => void
  onSettings: () => void
}) {
  const t = useT()
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Tabs
        value={current.id}
        onValueChange={(value) => {
          const next = agents.find((agent) => agent.id === value)
          if (next && next.id !== current.id) onPick(next)
        }}
        className="min-w-0"
      >
        <TabsList variant="scroll" aria-label={t("agents.tabs")}>
          {agents.map((agent) => (
            <TabsTab key={agent.id} value={agent.id}>
              <AgentMark colour={agent.colour} size="xs" />
              {agent.name}
            </TabsTab>
          ))}
        </TabsList>
      </Tabs>
      {canManage ? (
        <Button type="button" variant="ghost" size="sm" onClick={onCreate}>
          <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
          {t("agents.addAgent")}
        </Button>
      ) : null}
      <div className="ms-auto flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onNewChat}
          aria-label={t("agents.newChatHint", { name: current.name })}
        >
          <HugeiconsIcon icon={RefreshIcon} aria-hidden="true" />
          {t("agents.newChat")}
        </Button>
        {canManage ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onSettings}
            aria-label={t("agents.agentSettingsFor", { name: current.name })}
          >
            <HugeiconsIcon icon={Settings01Icon} aria-hidden="true" />
            {t("agents.agentSettings")}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Ask: the agent's greeting, the message box and a few examples. Sending
 * starts a chat that opens beside the page.
 */
function AskAgent({ agent, name }: { agent: Agent; name: string | null }) {
  const t = useT()
  const queryClient = useQueryClient()
  const panel = use(AgentChatProvider)
  const [text, setText] = useState("")
  // The shop's hour when the page opened picks the greeting.
  const [hour] = useState(() => Number(utcToShopWall(new Date()).slice(11, 13)))
  const start = useBusinessMutation({
    mutationFn: (message: string) => startAgentChat(agent.id, message),
    onSuccess: (started) => {
      queryClient.setQueryData(agentChatKey(started.chat.id), started)
      void queryClient.invalidateQueries({ queryKey: agentChatsKey() })
      panel.open({ agentId: agent.id, chatId: started.chat.id })
    },
  })

  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 pt-6 text-center">
        <AgentMark colour={agent.colour} size="lg" />
        <SectionTitle size="lg" level={2}>
          {name ? t(greetingKey(hour), { name }) : t("agents.greeting.noName")}
        </SectionTitle>
        {agent.job ? (
          <p className="max-w-md text-sm text-muted-foreground">{agent.job}</p>
        ) : null}
        <p className="max-w-md text-xs text-muted-foreground">
          {t("agents.notConnected")}
        </p>
        <AgentComposer
          agentName={agent.name}
          text={text}
          onTextChange={setText}
          onSend={(message) => start.mutateAsync(message)}
          pending={start.isPending}
          shortcut
        />
        {start.isError ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {t("agents.chat.sendFailed")}
          </p>
        ) : null}
        <ul
          aria-label={t("agents.examples")}
          className="flex flex-wrap justify-center gap-2 max-sm:flex-col max-sm:items-stretch"
        >
          {EXAMPLES.map((example) => (
            <li key={example.text}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="max-sm:w-full"
                onClick={() => setText(t(example.text))}
              >
                <HugeiconsIcon icon={example.icon} aria-hidden="true" />
                {t(example.text)}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <PreviousChats />
    </div>
  )
}

/** The latest saved chats as cards; each opens beside the page. */
function PreviousChats() {
  const t = useT()
  const panel = use(AgentChatProvider)
  const agents = useQuery(agentsQueryOptions())
  const chats = useQuery({
    queryKey: agentChatListKey("", ""),
    queryFn: ({ signal }) =>
      fetchAgentChats({ agent: "", q: "" }, null, signal),
  })
  const shown = (chats.data?.chats ?? []).slice(0, PREVIOUS_CHATS)
  const colourOf = (id: string) =>
    agents.data?.agents.find((agent) => agent.id === id)?.colour
  return (
    <section
      aria-labelledby="agents-previous-title"
      className="mt-auto flex flex-col gap-3"
    >
      <div className="flex items-center gap-2">
        <h2
          id="agents-previous-title"
          className="text-sm font-medium text-muted-foreground"
        >
          {t("agents.previous.title")}
        </h2>
        <div className="ms-auto flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void chats.refetch()}
            disabled={chats.isFetching}
          >
            <HugeiconsIcon icon={RefreshIcon} aria-hidden="true" />
            {t("agents.previous.refresh")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            render={<Link to="/agents/history" />}
          >
            <HugeiconsIcon icon={WorkHistoryIcon} aria-hidden="true" />
            {t("agents.previous.all")}
          </Button>
        </div>
      </div>
      {chats.isPending ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20 max-sm:hidden" />
        </div>
      ) : chats.isError ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>{t("agents.previous.failed")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void chats.refetch()}
          >
            {t("agents.retry")}
          </Button>
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("agents.previous.empty")}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {shown.map((chat) => (
            <li key={chat.id} className="min-w-0">
              <Button
                type="button"
                variant="summary-card"
                size="summary-card"
                aria-label={t("agents.previous.open", { title: chat.title })}
                onClick={() =>
                  panel.open({ agentId: chat.agent_id, chatId: chat.id })
                }
              >
                <AgentMark
                  colour={colourOf(chat.agent_id) ?? "#9a9a9a"}
                  size="xs"
                />
                <span className="line-clamp-2 text-sm font-normal">
                  {chat.title}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
