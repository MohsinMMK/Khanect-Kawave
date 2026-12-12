import { useEffect, useRef, useState, type Ref } from "react"
import { StarIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"

import { MessageBubble } from "@/components/message-bubble"
import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isNotFound } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { formatShopTime } from "@/lib/shop-time"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { AgentComposer } from "./agent-composer"
import { AgentMark } from "./agent-mark"
import {
  agentChatKey,
  agentChatsKey,
  fetchAgentChat,
  sendAgentMessage,
  setAgentChatFavourite,
  startAgentChat,
  type Agent,
  type AgentMessage,
} from "./agents-api"

/**
 * One chat with an agent: the saved messages, newest at the bottom, and the
 * message box. With no chat yet, the first message starts one. No AI is
 * connected, so the agent's side is the reply the server saved; nothing
 * here pretends to think, read or draft.
 */
export function AgentConversation({
  agent,
  chatId,
  onChatChange,
  layout,
  inputRef,
  shortcut = false,
  autoFocus = false,
}: {
  agent: Agent
  chatId: string | null
  /** A new chat was started (its id), or the chat is gone (null). */
  onChatChange: (chatId: string | null) => void
  /** `page`: full width with a centred column; `panel`: the 460px side chat. */
  layout: "page" | "panel"
  inputRef?: Ref<HTMLTextAreaElement>
  shortcut?: boolean
  autoFocus?: boolean
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const chat = useQuery({
    queryKey: agentChatKey(chatId ?? ""),
    queryFn: ({ signal }) => fetchAgentChat(chatId!, signal),
    enabled: Boolean(chatId),
  })
  // The message on its way, shown until the saved chat comes back.
  const [outgoing, setOutgoing] = useState<string | null>(null)
  const send = useBusinessMutation({
    mutationFn: async (text: string) => {
      if (!chatId) {
        const started = await startAgentChat(agent.id, text)
        queryClient.setQueryData(agentChatKey(started.chat.id), started)
        return started.chat.id
      }
      await sendAgentMessage(chatId, text)
      await queryClient.refetchQueries({ queryKey: agentChatKey(chatId) })
      return chatId
    },
    onMutate: (text) => setOutgoing(text),
    onSettled: () => setOutgoing(null),
    onSuccess: (savedChatId) => {
      void queryClient.invalidateQueries({
        queryKey: agentChatsKey(),
        predicate: (query) => query.queryKey.includes("list"),
      })
      if (savedChatId !== chatId) onChatChange(savedChatId)
    },
  })

  const messages: AgentMessage[] = chat.data?.messages ?? []
  const endRef = useRef<HTMLDivElement>(null)
  const count = messages.length + (outgoing ? 1 : 0)
  useEffect(() => {
    if (count > 0) endRef.current?.scrollIntoView?.({ block: "end" })
  }, [count])

  const gone = chatId !== null && isNotFound(chat.error)
  const column = layout === "page" ? "mx-auto w-full max-w-3xl" : "w-full"

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto",
          layout === "page" ? "px-4 py-4 sm:px-6" : "p-4"
        )}
      >
        <div className={cn("flex flex-col gap-4", column)}>
          {chatId && chat.isPending ? (
            <div
              className="flex flex-col gap-4"
              aria-busy="true"
              aria-label={t("agents.chat.loading")}
            >
              <Skeleton className="ms-auto h-10 w-2/3" />
              <Skeleton className="h-16 w-3/4" />
            </div>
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
          ) : chat.isError ? (
            <ErrorAlert
              error={chat.error}
              recovery={t("agents.chat.failed")}
              onRetry={() => void chat.refetch()}
              isRetrying={chat.isFetching}
              retryLabel={t("agents.retry")}
            />
          ) : (
            <ol
              role="log"
              aria-label={t("agents.chat.messages")}
              aria-live="polite"
              className="flex flex-col gap-4"
            >
              {messages.map((message) => (
                <MessageRow key={message.id} agent={agent} message={message} />
              ))}
              {outgoing ? (
                <MessageRow
                  agent={agent}
                  pending
                  message={{
                    id: "outgoing",
                    role: "user",
                    text: outgoing,
                    created_at: "",
                  }}
                />
              ) : null}
            </ol>
          )}
          {send.isError ? (
            <Alert variant="destructive">
              <AlertDescription>{t("agents.chat.sendFailed")}</AlertDescription>
            </Alert>
          ) : null}
          <div ref={endRef} />
        </div>
      </div>
      <div
        className={cn(
          "shrink-0 pb-4",
          layout === "page" ? "px-4 sm:px-6" : "px-4"
        )}
      >
        <div className={column}>
          {gone ? null : (
            <AgentComposer
              agentName={agent.name}
              onSend={(text) => send.mutateAsync(text)}
              pending={send.isPending}
              inputRef={inputRef}
              shortcut={shortcut}
              autoFocus={autoFocus}
            />
          )}
        </div>
      </div>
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

function MessageRow({
  agent,
  message,
  pending = false,
}: {
  agent: Agent
  message: AgentMessage
  pending?: boolean
}) {
  const t = useT()
  const time = message.created_at
    ? formatShopTime(new Date(message.created_at))
    : null
  if (message.role === "user") {
    return (
      <li
        className={cn("flex flex-col items-end gap-1", pending && "opacity-64")}
        aria-busy={pending || undefined}
      >
        <span className="sr-only">{t("agents.chat.you")}</span>
        <MessageBubble>{message.text}</MessageBubble>
        {time ? (
          <time
            dateTime={message.created_at}
            className="text-xs text-muted-foreground"
          >
            {time}
          </time>
        ) : null}
      </li>
    )
  }
  return (
    <li className="flex items-start gap-3">
      <AgentMark colour={agent.colour} size="xs" className="mt-0.5" />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="sr-only">{agent.name}</span>
        <p dir="auto" className="text-sm whitespace-pre-wrap">
          {message.text}
        </p>
        {time ? (
          <time
            dateTime={message.created_at}
            className="text-xs text-muted-foreground"
          >
            {time}
          </time>
        ) : null}
      </div>
    </li>
  )
}
