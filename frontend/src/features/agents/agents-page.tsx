import { use, useEffect, useRef, useState } from "react"
import {
  Add01Icon,
  PencilEdit02Icon,
  RefreshIcon,
  Settings01Icon,
  SparklesIcon,
  WorkHistoryIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { SectionTitle } from "@/components/workspace-heading"
import { useAuth } from "@/lib/auth"
import type { ComposerValue } from "@/lib/composer-editor"
import { jobOf } from "@/lib/jobs"
import { useT } from "@/lib/i18n/i18n"

import { AgentConversation, FavouriteButton } from "./agent-chat"
import { AgentChatProvider } from "./agent-chat-provider"
import { AgentComposer } from "./agent-composer"
import { composerValue, focusBoxEnd, joinWords } from "./agent-composer-text"
import { carryWords, draftOf, moveDraft } from "./agent-drafts"
import { AgentMark } from "./agent-mark"
import { AgentMessageParts } from "./agent-message-parts-view"
import { PART_ICONS } from "./agent-part-icons"
import { AgentSettingsSheet } from "./agent-settings-sheet"
import { stopOfError } from "./agent-stops"
import { questionsFor } from "./agent-suggestions"
import {
  agentChatKey,
  agentChatListKey,
  agentsHiddenFor,
  agentsQueryOptions,
  agentsUnavailable,
  fetchAgentChat,
  fetchAgentChats,
  type Agent,
} from "./agents-api"
import { AgentsEmpty } from "./agents-empty"
import { FALLBACK_AGENT_COLOUR, pickAgent, usableAgents } from "./agents-model"
import { CreateAgentDialog } from "./create-agent-dialog"
import { useAgentComposerTriggers } from "./use-agent-composer-triggers"
import { useAgentGreeting } from "./use-agent-greeting"
import { useAgentMessage, useNotSentWords } from "./use-agent-message"
import { useAgentStops } from "./use-agent-stops"

type OpenTarget = { agent?: string; chat?: string; replace?: boolean }

/** How many saved chats the Ask page shows before All chats. */
const PREVIOUS_CHATS = 5

/**
 * Home › Agents (owner approval, 12 Dec 2026): ask the shop's agents and
 * read their chats.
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
        <>
          <Link
            to="/agents"
            search={{ agent: agent.id }}
            className="shrink-0 font-normal text-muted-foreground hover:text-foreground max-sm:hidden"
          >
            {t("agents.title")}
          </Link>
          <CrumbSlash className="max-sm:hidden" />
          <span
            dir="auto"
            className="shrink-0 font-normal text-muted-foreground max-xl:hidden"
          >
            {agent.name}
          </span>
          <CrumbSlash className="max-xl:hidden" />
          <span dir="auto" className="truncate">
            {chatTitle}
          </span>
        </>
      ) : (
        <>
          <span className="shrink-0 font-normal text-muted-foreground">
            {t("agents.title")}
          </span>
          <CrumbSlash />
          <span dir="auto" className="truncate">
            {t("agents.ask", { name: agent.name })}
          </span>
        </>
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
          agent && !unavailable && !hidden ? (
            <>
              {/* Up to three actions share the band, so on phones each
                  drops to its icon (its word stays its spoken name). */}
              {canManage ? (
                <Button
                  type="button"
                  variant="outline"
                  size="header-action"
                  onClick={() => setCreating(true)}
                >
                  <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                  <span className="max-sm:sr-only">{t("agents.addAgent")}</span>
                </Button>
              ) : null}
              {chatId ? (
                <Button
                  type="button"
                  variant="outline"
                  size="header-action"
                  aria-label={t("agents.newChatHint", { name: agent.name })}
                  onClick={() => onOpen({ agent: agent.id })}
                >
                  <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
                  <span className="max-sm:sr-only">{t("agents.newChat")}</span>
                </Button>
              ) : null}
              {chatId && chat.data ? (
                <FavouriteButton
                  chatId={chatId}
                  favourite={chat.data.chat.favourite}
                />
              ) : null}
            </>
          ) : null
        }
        moreLabel={t("agents.more")}
        moreActions={[
          {
            label: t("agents.chatHistory"),
            icon: WorkHistoryIcon,
            render: <Link to="/agents/history" />,
          },
          ...(canManage && agent
            ? [
                {
                  label: t("agents.agentSettingsFor", { name: agent.name }),
                  icon: Settings01Icon,
                  onSelect: () => setEditing(agent),
                },
              ]
            : []),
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
        <AgentsEmpty
          kind="read-only"
          icon={SparklesIcon}
          title={t("agents.missing.title")}
          text={t("agents.missing.text")}
        />
      ) : unavailable === "denied" || hidden ? (
        <AgentsEmpty
          kind="read-only"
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
        <AgentsEmpty
          kind={canManage ? "nothing-yet" : "read-only"}
          title={t("agents.none.title")}
          text={canManage ? t("agents.none.text") : t("agents.none.textStaff")}
          action={
            canManage ? (
              <>
                <Button type="button" onClick={() => setCreating(true)}>
                  <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                  {t("agents.addAgent")}
                </Button>
                <Button
                  variant="ghost"
                  render={
                    <Link
                      to="/settings/$section"
                      params={{ section: "agents" }}
                    />
                  }
                >
                  {t("agents.allAgentSettings")}
                </Button>
              </>
            ) : null
          }
        />
      ) : (
        <>
          <AgentTabs
            agents={list}
            current={agent}
            onPick={(next) => onOpen({ agent: next.id })}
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
            <AskAgent agent={agent} agents={list} />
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

function CrumbSlash({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("text-muted-foreground", className)}>
      /
    </span>
  )
}

/** The agents as tabs, default first. Phones scroll the tabs sideways. */
function AgentTabs({
  agents,
  current,
  onPick,
}: {
  agents: readonly Agent[]
  current: Agent
  onPick: (agent: Agent) => void
}) {
  const t = useT()
  return (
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
  )
}

/**
 * Ask: the agent's greeting, the message box and a few examples. Sending
 * starts a chat that opens beside the page.
 */
function AskAgent({
  agent,
  agents,
}: {
  agent: Agent
  agents: readonly Agent[]
}) {
  const t = useT()
  const panel = use(AgentChatProvider)
  const greeting = useAgentGreeting()
  const suggestions = useAgentComposerTriggers({ agent })
  const notSentWords = useNotSentWords()
  const { send, drafts, draft, value, setValue, outgoing, pending, waiting } =
    useAgentMessage({
      agentId: agent.id,
      chatId: null,
      // A chat opened beside the page meanwhile is not taken away. The chat
      // belongs to the agent it was sent to, whichever tab was picked since.
      onSaved: ({ agentId, chatId, visit }) => {
        const here = agentId === agent.id
        const opened = panel.open(
          { agentId, chatId },
          visit,
          here ? takeWords : undefined
        )
        // Words typed since go with the chat; from this page's own box they
        // are handed over above, the moment the chat's box takes the cursor.
        if (opened ? !here : panel.chatSaved(agentId, chatId))
          moveDraft(drafts, agentId, chatId)
      },
    })
  const { user } = useAuth()
  const job = user ? jobOf(user) : null
  const owner = user?.role === "owner"
  const refused =
    outgoing?.state === "failed" ? stopOfError(outgoing.error, owner) : null
  const stops = useAgentStops([refused])
  function takeWords(): ComposerValue {
    // Leaving the box first ends a word a phone's keyboard still composes.
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur()
    const words = draft.state.value
    setValue([])
    return words
  }
  const box = useRef<HTMLElement>(null)
  function fill(text: string) {
    setValue((current) => joinWords(current, composerValue(text)))
    // After the words are in the box: the cursor goes to their end.
    requestAnimationFrame(() => focusBoxEnd(box.current))
  }
  // Switched off or removed meanwhile: its words go to the agent shown now.
  const shown = useRef(agent.id)
  useEffect(() => {
    const before = shown.current
    shown.current = agent.id
    if (before !== agent.id && !agents.some(({ id }) => id === before))
      carryWords(draftOf(drafts, before, null), draftOf(drafts, agent.id, null))
  }, [agent.id, agents, drafts])

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6">
      <div className="flex flex-col items-center gap-4 pt-6 text-center">
        <AgentMark colour={agent.colour} size="lg" />
        <SectionTitle size="lg" level={2}>
          {greeting}
        </SectionTitle>
        {agent.job ? (
          <p className="max-w-md text-sm text-muted-foreground">{agent.job}</p>
        ) : null}
        <AgentComposer
          agentName={agent.name}
          value={value}
          onValueChange={setValue}
          onSend={send}
          pending={pending}
          shortcut
          inputRef={box}
          {...suggestions}
        />
        {refused ? (
          <div className="w-full text-start">
            <p role="alert" className="sr-only">
              {stops.words(refused)}
            </p>
            <AgentMessageParts
              parts={[stops.partOf(refused)]}
              onErrorAction={(_, action) =>
                stops.act(action, () => {
                  send(outgoing!.text).catch(() => undefined)
                })
              }
            />
          </div>
        ) : outgoing?.state === "failed" ? (
          <Alert variant="destructive" className="text-start">
            <AlertDescription>
              <span dir="auto">{notSentWords(outgoing.error)}</span>
            </AlertDescription>
          </Alert>
        ) : waiting ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("agents.chat.waiting")}
          </p>
        ) : null}
        <ul
          aria-label={t("agents.examples")}
          className="flex flex-wrap justify-center gap-2 max-sm:flex-col max-sm:items-stretch"
        >
          {questionsFor(agent, job, 4).map((example) => (
            <li key={example.text}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="max-sm:w-full"
                onClick={() => fill(t(example.text))}
              >
                <HugeiconsIcon
                  icon={PART_ICONS[example.icon]}
                  aria-hidden="true"
                />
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
        <SectionTitle id="agents-previous-title" size="sm">
          {t("agents.previous.title")}
        </SectionTitle>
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
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-busy="true">
          {Array.from({ length: PREVIOUS_CHATS }, (_, index) => (
            <Skeleton key={index} className="h-20" />
          ))}
        </div>
      ) : chats.isError ? (
        <Alert variant="destructive">
          <AlertDescription layout="inline-action">
            {t("agents.previous.failed")}
          </AlertDescription>
          <AlertAction>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void chats.refetch()}
            >
              {t("agents.retry")}
            </Button>
          </AlertAction>
        </Alert>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("agents.previous.empty")}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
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
                  colour={colourOf(chat.agent_id) ?? FALLBACK_AGENT_COLOUR}
                  size="xs"
                />
                <span
                  dir="auto"
                  className="line-clamp-2 text-sm font-normal wrap-anywhere"
                >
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
