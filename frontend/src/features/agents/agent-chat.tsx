import {
  Fragment,
  use,
  useRef,
  useState,
  type Dispatch,
  type Ref,
  type SetStateAction,
} from "react"
import { StarIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { ChatDatePill } from "@/components/chat/chat-date-pill"
import { ChatLoadingState } from "@/components/chat/chat-states"
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { useMinWidth } from "@/hooks/use-min-width"
import type { ComposerValue } from "@/lib/composer-editor"
import { isNotFound } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { formatShopDay, shopDay, shopToday } from "@/lib/shop-time"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  AGENT_PANEL_MIN_WIDTH,
  AgentChatProvider,
  useLeftWords,
} from "./agent-chat-provider"
import {
  AgentAnswer,
  AgentChatBody,
  AgentChatFrame,
  AgentChatLog,
  PersonMessage,
  type AgentChatLayout,
} from "./agent-chat-view"
import { AgentComposer } from "./agent-composer"
import {
  composerValue,
  focusBoxEnd,
  mentionedNames,
  withoutSent,
} from "./agent-composer-text"
import { messageParts } from "./agent-message-parts"
import { AgentWelcome } from "./agent-welcome"
import {
  agentChatKey,
  agentChatsKey,
  fetchAgentChat,
  setAgentChatFavourite,
  type Agent,
  type AgentMessage,
} from "./agents-api"
import { useAgentComposerTriggers } from "./use-agent-composer-triggers"
import { useAgentMessage, type AgentOutbox } from "./use-agent-message"

/**
 * One chat with an agent: the saved messages, newest at the bottom, and the
 * message box. With no chat yet, the first message starts one. No AI is
 * connected, so the agent's side is the reply the server saved; nothing
 * here pretends to think, read or draft. The parts that would (steps, to-do
 * lists, questions, OKs) are in `agent-message-parts.ts`, and the example
 * chat in development shows them.
 */
export function AgentConversation({
  agent,
  chatId,
  onChatChange,
  onChatSaved = onChatChange,
  layout,
  inputRef,
  draft,
  shortcut = false,
  autoFocus = false,
}: {
  agent: Agent
  chatId: string | null
  /** Another chat was picked (its id), or a new one after it was gone (null). */
  onChatChange: (chatId: string | null) => void
  /**
   * This new chat's first message is saved: it may take its id in place, with
   * no remount. Runs even after the person moved on. Default: `onChatChange`.
   */
  onChatSaved?: (chatId: string) => void
  layout: AgentChatLayout
  inputRef?: Ref<HTMLElement>
  /**
   * The unsent words and the message on its way, kept by a parent that
   * outlives this chat's place.
   */
  draft?: {
    value: ComposerValue
    onChange: Dispatch<SetStateAction<ComposerValue>>
    outbox: AgentOutbox
  }
  shortcut?: boolean
  autoFocus?: boolean
}) {
  const t = useT()
  const panel = use(AgentChatProvider)
  const beside = useMinWidth(AGENT_PANEL_MIN_WIDTH)
  const chat = useQuery({
    queryKey: agentChatKey(chatId ?? ""),
    queryFn: ({ signal }) => fetchAgentChat(chatId!, signal),
    enabled: Boolean(chatId),
  })
  const { send, outgoing, pending } = useAgentMessage({
    agentId: agent.id,
    chatId,
    outbox: draft?.outbox,
    onSaved: (savedChatId) => {
      if (savedChatId !== chatId) onChatSaved(savedChatId)
    },
  })
  const [ownValue, setOwnValue] = useState<ComposerValue>([])
  const value = draft?.value ?? ownValue
  const setValue = draft?.onChange ?? setOwnValue
  useLeftWords(
    chatId,
    (words) => setValue((current) => [...current, ...words]),
    layout === "page"
  )
  const [mentions, setMentions] = useState<readonly string[]>([])
  const suggestions = useAgentComposerTriggers({
    // On a phone the chat covers the page it would open.
    onOpenPage: layout === "panel" && !beside ? panel.close : undefined,
  })

  const messages: readonly AgentMessage[] = chat.data?.messages ?? []
  const gone = chatId !== null && isNotFound(chat.error)
  const loading = chatId !== null && chat.isPending
  const welcome = layout === "panel" && chatId === null && !outgoing
  const ready = !loading && !gone && !chat.isError && !welcome
  const scroll = useChatScroll({
    active: ready,
    itemCount: messages.length + (outgoing ? 1 : 0),
  })

  /** The person's own message always comes into view, however far up they read. */
  function sendAndShow(text: string) {
    scroll.resetScroll()
    return send(text)
  }

  function retry(text: string) {
    sendAndShow(text).then(
      // The failed words also stayed in the box; they are sent now.
      () => setValue((current) => withoutSent(current, text)),
      () => undefined
    )
  }

  const frame = useRef<HTMLDivElement>(null)
  function fill(text: string) {
    setValue(composerValue(text))
    // After the words are in the box: the cursor goes to their end.
    requestAnimationFrame(() =>
      focusBoxEnd(
        frame.current?.querySelector<HTMLElement>(
          '[data-slot="composer-input"]'
        ) ?? null
      )
    )
  }

  return (
    <div
      ref={frame}
      // At full width the page is one screen tall, like a register's: the
      // messages scroll and the box stays in view (index.css).
      data-table-area={layout === "page" ? "" : undefined}
      className="flex min-h-0 flex-1 flex-col"
    >
      <AgentChatFrame
        layout={layout}
        composer={
          gone ? null : (
            <AgentComposer
              agentName={agent.name}
              value={value}
              onValueChange={setValue}
              onSend={(text, sent) => {
                setMentions((known) => [...known, ...mentionedNames(sent)])
                return sendAndShow(text)
              }}
              pending={pending}
              inputRef={inputRef}
              shortcut={shortcut}
              autoFocus={autoFocus}
              placeholder={
                layout === "panel"
                  ? t("agents.composer.panelPlaceholder")
                  : undefined
              }
              {...suggestions}
            />
          )
        }
      >
        {ready ? (
          <AgentChatLog layout={layout} scroll={scroll}>
            <Messages agent={agent} messages={messages} mentions={mentions} />
            {outgoing ? (
              <PersonMessage
                parts={[{ type: "text", text: outgoing.text }]}
                state={outgoing.state}
                mentions={mentions}
                onRetry={() => retry(outgoing.text)}
              />
            ) : null}
            {outgoing?.state === "failed" ? (
              <p role="alert" className="sr-only">
                {t("agents.chat.sendFailed")}
              </p>
            ) : null}
          </AgentChatLog>
        ) : (
          <AgentChatBody layout={layout}>
            {welcome ? (
              <AgentWelcome
                agent={agent}
                onQuestion={fill}
                onOpenChat={onChatChange}
              />
            ) : gone ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm text-muted-foreground">
                  {t("agents.chat.gone")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onChatChange(null)}
                >
                  {t("agents.chat.startNew")}
                </Button>
              </div>
            ) : loading ? (
              <ChatLoadingState label={t("agents.chat.loading")} />
            ) : (
              <ErrorAlert
                error={chat.error}
                recovery={t("agents.chat.failed")}
                onRetry={() => void chat.refetch()}
                isRetrying={chat.isFetching}
                retryLabel={t("agents.retry")}
              />
            )}
          </AgentChatBody>
        )}
      </AgentChatFrame>
    </div>
  )
}

/** The saved messages, with the day above each day's first one. */
function Messages({
  agent,
  messages,
  mentions,
}: {
  agent: Agent
  messages: readonly AgentMessage[]
  mentions: readonly string[]
}) {
  const t = useT()
  const today = shopToday()
  return messages.map((message, index) => {
    const day = shopDay(message.created_at)
    const before = messages[index - 1]
    const newDay = day !== null && day !== shopDay(before?.created_at)
    return (
      <Fragment key={message.id}>
        {newDay ? (
          <ChatDatePill>
            <time dateTime={day}>
              {day === today
                ? t("agents.history.today")
                : formatShopDay(message.created_at)}
            </time>
          </ChatDatePill>
        ) : null}
        {message.role === "user" ? (
          <PersonMessage
            parts={messageParts(message)}
            sentAt={message.created_at}
            mentions={mentions}
          />
        ) : (
          <AgentAnswer
            agent={agent}
            parts={messageParts(message)}
            sentAt={message.created_at}
            mentions={mentions}
          />
        )}
      </Fragment>
    )
  })
}

/** Marks the chat as a favourite, or takes the mark off, then reads it again. */
export function FavouriteButton({
  chatId,
  favourite,
  iconOnly = false,
}: {
  chatId: string
  favourite: boolean
  iconOnly?: boolean
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const toggle = useBusinessMutation({
    mutationFn: (next: boolean) => setAgentChatFavourite(chatId, next),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: agentChatsKey() }),
    onError: () => toast.error(t("agents.chat.favouriteFailed")),
  })
  // One signal: the name stays the same and `aria-pressed` says whether it is on.
  const label = t("agents.chat.favourite")
  // In a row it is a small star; in the page header it is a header action
  // whose word drops to the star alone on phones, beside the other actions.
  return (
    <Button
      type="button"
      variant={iconOnly ? "ghost" : "outline"}
      size={iconOnly ? "icon-sm" : "header-action"}
      aria-pressed={favourite}
      aria-label={iconOnly ? label : undefined}
      disabled={toggle.isPending}
      onClick={() => toggle.mutate(!favourite)}
    >
      <HugeiconsIcon
        icon={StarIcon}
        aria-hidden="true"
        className={favourite ? "fill-current" : undefined}
      />
      {iconOnly ? null : <span className="max-sm:sr-only">{label}</span>}
    </Button>
  )
}
