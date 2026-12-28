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
import { aiDay, countOf } from "@/features/ai/ai-format"
import { useMinWidth } from "@/hooks/use-min-width"
import { useAuth } from "@/lib/auth"
import { isNotFound, serverRefusalReason } from "@/lib/http"
import { useLanguage, useT } from "@/lib/i18n/i18n"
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
  messageText,
} from "./agent-composer-text"
import {
  carryWords,
  draftOf,
  moveDraft,
  type OutgoingMessage,
} from "./agent-drafts"
import { liveParts, messageParts, type AgentPart } from "./agent-message-parts"
import { stopOfAnswer, stopOfError } from "./agent-stops"
import { AgentWelcome } from "./agent-welcome"
import {
  agentChatKey,
  agentChatsKey,
  fetchAgentChat,
  setAgentChatFavourite,
  type Agent,
  type AgentMessage,
  type AgentQuestionsLow,
} from "./agents-api"
import { useAgentAnswer } from "./use-agent-answer"
import { useAgentComposerTriggers } from "./use-agent-composer-triggers"
import {
  canTryAgain,
  useAgentMessage,
  useNotSentWords,
} from "./use-agent-message"
import { useAgentStops } from "./use-agent-stops"

/**
 * One chat with an agent: the saved messages, newest at the bottom, and the
 * message box. With no chat yet, the first message starts one. A sent
 * question is saved and its answer read while it is written
 * (`use-agent-answer.ts`); one that could not be answered says why in its
 * place (`agent-stops.ts`).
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
    // A question asked in another tab shows here once this one is in use.
    refetchOnWindowFocus: "always",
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
  const owner = useAuth().user?.role === "owner"
  const answer = useAgentAnswer(chatId, chat.data, owner)
  const notAnswered = answer.failed
    ? answer.failed.refused
      ? stopOfError(answer.failed.refused, owner)
      : stopOfAnswer(answer.failed.code, owner)
    : null
  const refused =
    outgoing?.state === "failed" ? stopOfError(outgoing.error, owner) : null
  const stops = useAgentStops([notAnswered, refused])
  const notSentWords = useNotSentWords()
  const [mentions, setMentions] = useState<readonly string[]>([])
  const suggestions = useAgentComposerTriggers({
    agent,
    // On a phone the chat covers the page it would open.
    onOpenPage: layout === "panel" && !beside ? panel.close : undefined,
  })

  const messages: readonly AgentMessage[] = chat.data?.messages ?? []
  const gone = chatId !== null && isNotFound(chat.error)
  const loading = chatId !== null && chat.isPending
  const answering = answer.writing !== null || answer.asking
  const asked = messages.findLast(({ role }) => role === "user")
  const atEnd = asked !== undefined && messages.at(-1) === asked
  // What the person waited for here is said once, when all of it is there.
  const [waitedFor, setWaitedFor] = useState<string | null>(null)
  if (answer.writing && answer.writing !== waitedFor)
    setWaitedFor(answer.writing)
  const spoken =
    answering || !asked || asked.id !== waitedFor
      ? ""
      : notAnswered
        ? stops.words(notAnswered)
        : atEnd
          ? ""
          : (messages.at(-1)?.text ?? "")
  const low = owner ? (chat.data?.low ?? null) : null
  const welcome = layout === "panel" && chatId === null && !outgoing
  // A reload that fails leaves the chat that is already on screen.
  const ready = !loading && !gone && !(chat.isError && !chat.data) && !welcome
  const scroll = useChatScroll({
    active: ready,
    itemCount:
      messages.length +
      (answering || notAnswered ? 1 : 0) +
      (outgoing ? 1 : 0) +
      (refused ? 1 : 0),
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
    // The words typed for a chat that is gone or full go into the new one,
    // or the refused message when the box was emptied since.
    if (outgoing?.state === "failed" && !messageText(value))
      setValue(composerValue(outgoing.text))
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
            <>
              {low ? (
                <QuestionsLow
                  low={low}
                  onOpen={() => stops.act("settings", () => undefined)}
                />
              ) : null}
              <AgentComposer
                agentName={agent.name}
                value={value}
                onValueChange={setValue}
                onSend={(text, sent) => {
                  setMentions((known) => [...known, ...mentionedNames(sent)])
                  return sendAndShow(text)
                }}
                pending={pending}
                answering={answering}
                onStop={answer.writing ? answer.stop : undefined}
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
            </>
          )
        }
      >
        {outgoing?.state === "failed" ? (
          // Outside the messages, whose own live region would say it again.
          <p role="alert" className="sr-only">
            {refused ? stops.words(refused) : notSentWords(outgoing.error)}
          </p>
        ) : null}
        {ready ? (
          <>
            <p role="status" className="sr-only">
              {spoken}
            </p>
            <AgentChatLog layout={layout} scroll={scroll}>
              <Messages
                agent={agent}
                messages={messages}
                mentions={mentions}
                rows={rows}
                answer={
                  !atEnd ? null : answering ? (
                    <AgentAnswer
                      agent={agent}
                      parts={liveParts(answer.live, t)}
                      busy
                    />
                  ) : notAnswered ? (
                    <AgentAnswer
                      agent={agent}
                      parts={[stops.partOfSaved(notAnswered)]}
                      onErrorAction={(_, action) =>
                        stops.act(action, answer.askAgain)
                      }
                    />
                  ) : null
                }
                outgoing={outgoing}
                refusal={
                  outgoing && refused ? (
                    <AgentAnswer
                      agent={agent}
                      parts={[stops.partOf(refused)]}
                      onErrorAction={(_, action) =>
                        action === "new-chat"
                          ? startNew()
                          : stops.act(action, () => retry(outgoing.text))
                      }
                    />
                  ) : null
                }
                waiting={waiting}
                onRetry={retry}
              />
            </AgentChatLog>
          </>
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

/** The owner's questions are almost used up: how many, until when. */
function QuestionsLow({
  low,
  onOpen,
}: {
  low: AgentQuestionsLow
  onOpen: () => void
}) {
  const t = useT()
  const language = useLanguage()
  const questions = countOf(t, language, "agents.low.questions", low.left)
  const date = aiDay(low.resets_at, language)
  return (
    <div className="flex items-center justify-between gap-2 px-1 text-xs text-warning-foreground">
      <span>
        {date
          ? t("agents.low.leftUntil", { questions, date })
          : t("agents.low.left", { questions })}
      </span>
      <Button type="button" variant="link" size="xs" onClick={onOpen}>
        {t("agents.low.plan")}
      </Button>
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
 * The saved messages, with the day above each day's first one, then the
 * answer being written and the message on its way. It is one list, and a
 * message keeps its row (`rows`) once it is saved, as an answer does under
 * its question. A screen reader hears a person's message here once; the
 * agent's side is said beside the list, when it is whole.
 */
function Messages({
  agent,
  messages,
  mentions,
  rows,
  answer,
  outgoing,
  refusal,
  waiting,
  onRetry,
}: {
  agent: Agent
  messages: readonly AgentMessage[]
  mentions: readonly string[]
  rows: Readonly<Record<string, string>>
  /** The last question's answer as it is written, or why there is none. */
  answer: ReactNode
  outgoing: OutgoingMessage | null
  /** Why AI did not take the message on its way. */
  refusal: ReactNode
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
      <Fragment
        key={
          message.role === "assistant" && before?.role === "user"
            ? `answer-${before.id}`
            : (rows[message.id] ?? message.id)
        }
      >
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
            parts={messageParts(message, t)}
            sentAt={message.created_at}
            mentions={mentions}
          />
        ) : (
          <div aria-live="off">
            <AgentAnswer
              agent={agent}
              parts={messageParts(message, t)}
              sentAt={message.created_at}
              mentions={mentions}
            />
          </div>
        )}
      </Fragment>
    )
  })
  if (answer)
    list.push(
      <Fragment key={`answer-${messages.at(-1)?.id}`}>
        {null}
        <div aria-live="off">{answer}</div>
      </Fragment>
    )
  if (outgoing)
    list.push(
      <Fragment key={outgoing.id}>
        {null}
        <PersonRow
          parts={[{ type: "text", text: outgoing.text }]}
          outgoing={outgoing}
          refused={Boolean(refusal)}
          waiting={waiting}
          mentions={mentions}
          onRetry={() => onRetry(outgoing.text)}
        />
      </Fragment>
    )
  if (refusal)
    list.push(
      <div key="refusal" aria-live="off">
        {refusal}
      </div>
    )
  return list
}

/** The person's message, and under one not saved yet what it waits for. */
function PersonRow({
  parts,
  sentAt,
  mentions,
  outgoing,
  refused = false,
  waiting = false,
  onRetry,
}: {
  parts: readonly AgentPart[]
  sentAt?: string
  mentions: readonly string[]
  /** Not saved yet. */
  outgoing?: OutgoingMessage
  /** AI did not take it, and the note under it says why and what to do. */
  refused?: boolean
  waiting?: boolean
  onRetry?: () => void
}) {
  const t = useT()
  const failed = outgoing?.state === "failed"
  const reason = failed && !refused ? serverRefusalReason(outgoing.error) : null
  return (
    <div
      className="flex flex-col gap-1"
      // The alert beside the messages says what was not sent.
      aria-live={failed ? "off" : undefined}
    >
      <PersonMessage
        parts={parts}
        sentAt={sentAt}
        state={waiting || refused ? undefined : outgoing?.state}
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
