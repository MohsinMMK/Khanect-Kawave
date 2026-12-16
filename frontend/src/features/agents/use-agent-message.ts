import { use, useCallback, useSyncExternalStore } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { ApiRequestError, isNotFound, serverRefusalReason } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { AgentChatProvider } from "./agent-chat-provider"
import { withoutSent } from "./agent-composer-text"
import { changeDraft, useAgentDraft, type AgentDraft } from "./agent-drafts"
import {
  agentChatKey,
  agentChatsKey,
  sendAgentMessage,
  startAgentChat,
  withMessages,
  type AgentChatDetail,
} from "./agents-api"

/** A message and where it was sent from, whatever is on screen by the end. */
type Sending = {
  draft: AgentDraft
  agentId: string
  chatId: string | null
  text: string
  key: string
  /** The shell's `visit` at that moment. */
  visit: number
}

export type SavedMessage = Pick<Sending, "agentId" | "visit"> & {
  chatId: string
  /** The message started this chat. */
  started: boolean
}

/**
 * Whether the same message may go through when it is tried again. An AI stop
 * has its own words and buttons (`agent-stops.ts`), whatever its status.
 */
export function canTryAgain(error: unknown): boolean {
  if (error instanceof ApiRequestError && error.code.startsWith("ai_"))
    return false
  return (
    !(error instanceof ApiRequestError) ||
    error.status === 0 ||
    error.status === 429 ||
    error.status >= 500
  )
}

/** Says that a message was not sent: the server's reason, or to try again. */
export function useNotSentWords(): (error: unknown) => string {
  const t = useT()
  return (error) => {
    if (canTryAgain(error)) return t("agents.chat.sendFailed")
    const reason = serverRefusalReason(error)
    const refused = t("agents.chat.sendRefused")
    return reason ? `${refused} ${reason}` : refused
  }
}

/**
 * Sends a person's message: the first one starts a chat, the next ones join
 * it. One message at a time in a chat. A message that failed keeps its key,
 * so trying the same words again can never save them twice, even when only
 * the answer got lost; other words are a new message.
 */
export function useAgentMessage({
  agentId,
  chatId,
  onSaved,
}: {
  agentId: string
  chatId: string | null
  /** The message is saved. Runs even after the person moved on. */
  onSaved: (saved: SavedMessage) => void
}) {
  const queryClient = useQueryClient()
  const { visit } = use(AgentChatProvider)
  const { drafts, draft, outgoing, rows, value, setValue } = useAgentDraft(
    agentId,
    chatId
  )
  const { mutateAsync } = useBusinessMutation({
    mutationFn: ({ agentId, chatId, text, key }: Sending) =>
      chatId
        ? sendAgentMessage(chatId, text, key)
        : startAgentChat(agentId, text, key),
    onSuccess: (saved, { draft, agentId, chatId, text, visit }) => {
      draft.startKeys.sent()
      draft.addKeys.sent()
      const savedId = saved.chat.id
      // What the server saved is shown at once. The message is saved, so a
      // reload that fails after this is not a failed send.
      if (!chatId) queryClient.setQueryData(agentChatKey(savedId), saved)
      else {
        queryClient.setQueryData<AgentChatDetail>(
          agentChatKey(savedId),
          (current) =>
            current && {
              ...withMessages(current, saved.messages),
              chat: saved.chat,
              answer: saved.answer ?? null,
              low: saved.low ?? null,
            }
        )
        void queryClient.invalidateQueries({ queryKey: agentChatKey(savedId) })
      }
      void queryClient.invalidateQueries({
        queryKey: agentChatsKey(),
        predicate: (query) => query.queryKey.includes("list"),
      })
      const { outgoing, rows, value } = draft.state
      const message = saved.messages.find(({ role }) => role === "user")
      // All at once: the sent words leave the box as their row is saved, and
      // what was typed after them stays, ready to move to another box.
      changeDraft(draft, {
        value: withoutSent(value, text),
        outgoing: null,
        rows:
          message && outgoing ? { ...rows, [message.id]: outgoing.id } : rows,
      })
      onSaved({
        agentId,
        chatId: savedId,
        started: chatId === null,
        visit,
      })
    },
  })

  async function send(text: string): Promise<"cleared"> {
    if (draft.busy) throw new Error("A message is already on its way")
    draft.busy = true
    const key = (chatId ? draft.addKeys : draft.startKeys).keyFor(text)
    // The key names the row too: the same words tried again stay in place.
    changeDraft(draft, { outgoing: { id: key, text, state: "sending" } })
    try {
      await mutateAsync({ draft, agentId, chatId, text, key, visit })
      return "cleared"
    } catch (error) {
      changeDraft(draft, {
        outgoing: { id: key, text, state: "failed", error },
      })
      // What was refused is out of date on this screen: read it again. The
      // last answer may also be on its way from another tab.
      const pending =
        error instanceof ApiRequestError && error.code === "ai_answer_pending"
      if (chatId && (pending || isNotFound(error)))
        void queryClient.invalidateQueries({ queryKey: agentChatKey(chatId) })
      else if (!canTryAgain(error))
        void queryClient.invalidateQueries({
          queryKey: keys.agents,
          exact: true,
        })
      throw error
    } finally {
      draft.busy = false
    }
  }

  // Read from the mutations themselves: the message may have been sent before
  // this chat was closed and opened again.
  const mutations = queryClient.getMutationCache()
  const waiting = useSyncExternalStore(
    useCallback((onChange) => mutations.subscribe(onChange), [mutations]),
    () =>
      mutations
        .getAll()
        .some(
          ({ state }) =>
            state.isPaused &&
            (state.variables as Partial<Sending> | undefined)?.draft === draft
        )
  )

  return {
    send,
    drafts,
    draft,
    value,
    setValue,
    outgoing,
    rows,
    pending: outgoing?.state === "sending",
    /** There is no internet, so the message goes once it is back. */
    waiting,
  }
}
