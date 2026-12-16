import {
  Fragment,
  use,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react"
import { StarIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { ChatDatePill } from "@/components/chat/chat-date-pill"
import { ChatDeliveryIndicator } from "@/components/chat/chat-delivery-indicator"
import { ChatMessageFooter } from "@/components/chat/chat-message-layout"
import { ChatLoadingState } from "@/components/chat/chat-states"
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { useMinWidth } from "@/hooks/use-min-width"
import { isNotFound, serverRefusalReason } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { formatShopDay, shopDay, shopToday } from "@/lib/shop-time"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { AGENT_PANEL_MIN_WIDTH, AgentChatProvider } from "./agent-chat-provider"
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
  joinWords,
  mentionedNames,
} from "./agent-composer-text"
import {
  carryWords,
  draftOf,
  moveDraft,
  type OutgoingMessage,
} from "./agent-drafts"
import { messageParts, type AgentPart } from "./agent-message-parts"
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
import {
  canTryAgain,
  useAgentMessage,
  useNotSentWords,
} from "./use-agent-message"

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
  shortcut = false,
  autoFocus = false,
}: {
  agent: Agent
  chatId: string | null
  /** Another chat was picked (its id), or a new one after it was gone (null). */
  onChatChange: (chatId: string | null) => void
  /**
   * This new chat's first message is saved: it may take its id in place, with
   * no remount. Runs even after the person moved on; false when this chat is
   * not on screen any more. Default: `onChatChange`.
   */
  onChatSaved?: (chatId: string) => boolean | void
  layout: AgentChatLayout
  inputRef?: Ref<HTMLElement>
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
  const {
    send,
    drafts,
    draft,
    value,
    setValue,
    outgoing,
    rows,
    pending,
    waiting,
  } = useAgentMessage({
    agentId: agent.id,
    chatId,
    onSaved: (saved) => {
      if (!saved.started) return
      // What was typed since goes along with the chat on screen; with the
      // chat closed it waits here for the next one.
      if (onChatSaved(saved.chatId) !== false)
        moveDraft(drafts, saved.agentId, saved.chatId)
    },
  })
  const notSentWords = useNotSentWords()
  const [mentions, setMentions] = useState<readonly string[]>([])
  const suggestions = useAgentComposerTriggers({
    // On a phone the chat covers the page it would open.
    onOpenPage: layout === "panel" && !beside ? panel.close : undefined,
  })

  const messages: readonly AgentMessage[] = chat.data?.messages ?? []
  const gone = chatId !== null && isNotFound(chat.error)
  const loading = chatId !== null && chat.isPending
  const welcome = layout === "panel" && chatId === null && !outgoing
  // A reload that fails leaves the chat that is already on screen.
  const ready = !loading && !gone && !(chat.isError && !chat.data) && !welcome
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
    sendAndShow(text).catch(() => undefined)
  }

  const frame = useRef<HTMLDivElement>(null)
  function fill(text: string) {
    setValue((current) => joinWords(current, composerValue(text)))
    // After the words are in the box: the cursor goes to their end.
    requestAnimationFrame(() =>
      focusBoxEnd(
        frame.current?.querySelector<HTMLElement>(
          '[data-slot="composer-input"]'
        ) ?? null
      )
    )
  }

  function startNew() {
    // The words typed for the chat that is gone go into the new one.
    carryWords(draft, draftOf(drafts, agent.id, null))
    onChatChange(null)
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
        {outgoing?.state === "failed" ? (
          // Outside the messages, whose own live region would say it again.
          <p role="alert" className="sr-only">
            {notSentWords(outgoing.error)}
          </p>
        ) : null}
        {ready ? (
          <AgentChatLog layout={layout} scroll={scroll}>
            <Messages
              agent={agent}
              messages={messages}
              mentions={mentions}
              rows={rows}
              outgoing={outgoing}
              waiting={waiting}
              onRetry={retry}
            />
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
              <GoneChat onStartNew={startNew} />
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

/**
 * A chat that was cleared meanwhile. Its message box went with it, so the
 * cursor goes to the one thing left to do, unless it is in use elsewhere.
 */
function GoneChat({ onStartNew }: { onStartNew: () => void }) {
  const t = useT()
  const start = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!document.activeElement || document.activeElement === document.body)
      start.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div role="status" className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">{t("agents.chat.gone")}</p>
      <Button
        ref={start}
        type="button"
        variant="outline"
        size="sm"
        onClick={onStartNew}
      >
        {t("agents.chat.startNew")}
      </Button>
    </div>
  )
}

/**
 * The saved messages, with the day above each day's first one, then the one
 * on its way. It is one list, and a message keeps its row (`rows`) once it is
 * saved, so a screen reader hears it once.
 */
function Messages({
  agent,
  messages,
  mentions,
  rows,
  outgoing,
  waiting,
  onRetry,
}: {
  agent: Agent
  messages: readonly AgentMessage[]
  mentions: readonly string[]
  rows: Readonly<Record<string, string>>
  outgoing: OutgoingMessage | null
  waiting: boolean
  onRetry: (text: string) => void
}) {
  const t = useT()
  const today = shopToday()
  const list: ReactNode[] = messages.map((message, index) => {
    const day = shopDay(message.created_at)
    const before = messages[index - 1]
    const newDay = day !== null && day !== shopDay(before?.created_at)
    return (
      <Fragment key={rows[message.id] ?? message.id}>
        {newDay ? (
          // A line of the chat: pinned to the top it would cover the words.
          <ChatDatePill className="static">
            <time dateTime={day}>
              {day === today ? (
                t("agents.history.today")
              ) : (
                <bdi dir="ltr">{formatShopDay(message.created_at)}</bdi>
              )}
            </time>
          </ChatDatePill>
        ) : null}
        {message.role === "user" ? (
          <PersonRow
            parts={messageParts(message, t("agents.chat.fixedReply"))}
            sentAt={message.created_at}
            mentions={mentions}
          />
        ) : (
          <AgentAnswer
            agent={agent}
            parts={messageParts(message, t("agents.chat.fixedReply"))}
            sentAt={message.created_at}
            mentions={mentions}
          />
        )}
      </Fragment>
    )
  })
  if (outgoing)
    list.push(
      <Fragment key={outgoing.id}>
        {null}
        <PersonRow
          parts={[{ type: "text", text: outgoing.text }]}
          outgoing={outgoing}
          waiting={waiting}
          mentions={mentions}
          onRetry={() => onRetry(outgoing.text)}
        />
      </Fragment>
    )
  return list
}

/** The person's message, and under one not saved yet what it waits for. */
function PersonRow({
  parts,
  sentAt,
  mentions,
  outgoing,
  waiting = false,
  onRetry,
}: {
  parts: readonly AgentPart[]
  sentAt?: string
  mentions: readonly string[]
  /** Not saved yet. */
  outgoing?: OutgoingMessage
  waiting?: boolean
  onRetry?: () => void
}) {
  const t = useT()
  const failed = outgoing?.state === "failed"
  const reason = failed ? serverRefusalReason(outgoing.error) : null
  return (
    <div
      className="flex flex-col gap-1"
      // The alert beside the messages says what was not sent.
      aria-live={failed ? "off" : undefined}
    >
      <PersonMessage
        parts={parts}
        sentAt={sentAt}
        state={waiting ? undefined : outgoing?.state}
        mentions={mentions}
        onRetry={failed && canTryAgain(outgoing.error) ? onRetry : undefined}
      />
      {waiting || reason ? (
        <ChatMessageFooter className="justify-end">
          {waiting ? (
            <ChatDeliveryIndicator
              status="sending"
              label={t("agents.chat.waiting")}
            />
          ) : (
            <span dir="auto" className="min-w-0 text-end wrap-anywhere">
              {reason}
            </span>
          )}
        </ChatMessageFooter>
      ) : null}
    </div>
  )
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
