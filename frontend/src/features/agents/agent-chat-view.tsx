import type { ReactNode } from "react"
import { cn } from "cn"

import { ChatConversation } from "@/components/chat/chat-conversation"
import { ChatDeliveryIndicator } from "@/components/chat/chat-delivery-indicator"
import { ChatMessage } from "@/components/chat/chat-message"
import { ChatMessageFooter } from "@/components/chat/chat-message-layout"
import type { ChatScrollController } from "@/components/chat/hooks/use-chat-scroll"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"
import { formatShopTime } from "@/lib/shop-time"

import { AgentMark } from "./agent-mark"
import type { AgentPart, AgentPartHandlers } from "./agent-message-parts"
import { AgentMessageParts } from "./agent-message-parts-view"
import type { Agent } from "./agents-api"

/** `page`: a centred column at full width; `panel`: the chat beside the page. */
export type AgentChatLayout = "page" | "panel"

const COLUMN = {
  page: "mx-auto w-full max-w-3xl",
  panel: "w-full",
} as const
const GUTTER = { page: "px-4 sm:px-6", panel: "px-4" } as const

/** The messages above, the message box below; only the messages scroll. */
export function AgentChatFrame({
  layout,
  composer,
  children,
}: {
  layout: AgentChatLayout
  composer: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {children}
      {composer ? (
        <div className={cn("shrink-0 pb-4", GUTTER[layout])}>
          <div className={COLUMN[layout]}>{composer}</div>
        </div>
      ) : null}
    </div>
  )
}

/** The place above the box when there are no messages to show yet. */
export function AgentChatBody({
  layout,
  children,
}: {
  layout: AgentChatLayout
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto py-4",
        GUTTER[layout]
      )}
    >
      <div className={cn("flex flex-1 flex-col", COLUMN[layout])}>
        {children}
      </div>
    </div>
  )
}

export function AgentChatLog({
  layout,
  scroll,
  children,
}: {
  layout: AgentChatLayout
  scroll: ChatScrollController
  children: ReactNode
}) {
  const t = useT()
  return (
    <ChatConversation
      scroll={scroll}
      label={t("agents.chat.messages")}
      jumpLabel={t("agents.chat.jump")}
      live="polite"
      contentClassName={cn("py-4", GUTTER[layout])}
    >
      <div className={cn("flex flex-col gap-6", COLUMN[layout])}>
        {children}
      </div>
    </ChatConversation>
  )
}

function MessageTime({ at }: { at: string }) {
  return (
    <time dateTime={at} className="tabular-nums">
      {formatShopTime(new Date(at))}
    </time>
  )
}

/** The person's own message, at the end side. */
export function PersonMessage({
  parts,
  sentAt,
  state,
  onRetry,
  mentions,
}: {
  parts: readonly AgentPart[]
  sentAt?: string
  /** On its way or not sent; saved when absent. */
  state?: "sending" | "failed"
  onRetry?: () => void
  mentions?: readonly string[]
}) {
  const t = useT()
  const files = parts.filter((part) => part.type === "attachments")
  const rest = parts.filter((part) => part.type !== "attachments")
  return (
    <div className="flex flex-col items-end gap-2">
      {files.length > 0 ? (
        <div className="max-w-full">
          <AgentMessageParts parts={files} />
        </div>
      ) : null}
      <ChatMessage
        side="outgoing"
        className="w-full"
        aria-busy={state === "sending" || undefined}
        animateEntrance={state === "sending"}
        footer={
          state === "failed" ? (
            <>
              <ChatDeliveryIndicator
                status="failed"
                label={t("agents.chat.notSent")}
              />
              {onRetry ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={onRetry}
                >
                  {t("agents.retry")}
                </Button>
              ) : null}
            </>
          ) : state === "sending" ? (
            <ChatDeliveryIndicator
              status="sending"
              label={t("agents.composer.sending")}
            />
          ) : sentAt ? (
            <MessageTime at={sentAt} />
          ) : null
        }
      >
        <span className="sr-only">{t("agents.chat.you")}</span>
        <AgentMessageParts parts={rest} mentions={mentions} />
      </ChatMessage>
    </div>
  )
}

/** The agent's answer: plain parts beside its mark, with no bubble. */
export function AgentAnswer({
  agent,
  parts,
  sentAt,
  actions,
  busy = false,
  mentions,
  ...handlers
}: {
  agent: Agent
  parts: readonly AgentPart[]
  sentAt?: string
  /** Copy, ask again and the like, beside the time. */
  actions?: ReactNode
  /** Still answering: a screen reader waits for the whole answer. */
  busy?: boolean
  mentions?: readonly string[]
} & AgentPartHandlers) {
  // What next? comes after the time and the actions.
  const body = parts.filter((part) => part.type !== "suggestions")
  const next = parts.filter((part) => part.type === "suggestions")
  return (
    <ChatMessage
      side="incoming"
      bubble={false}
      avatar={<AgentMark colour={agent.colour} size="xs" />}
      aria-busy={busy || undefined}
    >
      <span className="sr-only">{agent.name}</span>
      <AgentMessageParts parts={body} mentions={mentions} {...handlers} />
      {actions || sentAt ? (
        <ChatMessageFooter className="px-0">
          {actions}
          {sentAt ? <MessageTime at={sentAt} /> : null}
        </ChatMessageFooter>
      ) : null}
      {next.length > 0 ? (
        <AgentMessageParts parts={next} {...handlers} />
      ) : null}
    </ChatMessage>
  )
}
