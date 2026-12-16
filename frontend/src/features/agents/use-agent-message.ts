import { useCallback, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  agentChatKey,
  agentChatsKey,
  messageKeys,
  sendAgentMessage,
  startAgentChat,
} from "./agents-api"

/** The message on its way: shown until the saved chat comes back. */
export type OutgoingMessage = { text: string; state: "sending" | "failed" }

/** A visit's message on its way, and the keys that save it only once. */
export type AgentOutbox = {
  outgoing: OutgoingMessage | null
  setOutgoing: (outgoing: OutgoingMessage | null) => void
  // A new chat turns into a saved one in place, so both kinds of key are kept.
  startKeys: ReturnType<typeof messageKeys>
  addKeys: ReturnType<typeof messageKeys>
  /** Set at once: a second Enter can arrive before the next render. */
  busy: { current: boolean }
}

const newOutbox = (visit: number) => ({
  visit,
  outgoing: null as OutgoingMessage | null,
  startKeys: messageKeys("agent-chat"),
  addKeys: messageKeys("agent-message"),
  busy: { current: false },
})

/**
 * Keeps the outbox of one visit. Held above the conversation, so a window that
 * crosses 1024px while a message is being saved cannot send it twice; another
 * visit starts with an empty one, and what ends later leaves that one alone.
 */
export function useAgentOutbox(visit = 0): AgentOutbox {
  const [kept, setKept] = useState(() => newOutbox(visit))
  const outbox = kept.visit === visit ? kept : newOutbox(visit)
  if (outbox !== kept) setKept(outbox)
  const setOutgoing = useCallback(
    (outgoing: OutgoingMessage | null) =>
      setKept((current) =>
        current.visit === visit ? { ...current, outgoing } : current
      ),
    [visit]
  )
  return { ...outbox, setOutgoing }
}

/**
 * Sends a person's message: the first one starts a chat, the next ones join
 * it. One message at a time. A message that failed keeps its key, so trying
 * the same words again can never save them twice, even when only the answer
 * got lost; other words are a new message.
 */
export function useAgentMessage({
  agentId,
  chatId,
  outbox,
  onSaved,
}: {
  agentId: string
  chatId: string | null
  /** Kept by a parent that outlives this chat's place; else its own. */
  outbox?: AgentOutbox
  /** The message is saved, in this chat. */
  onSaved: (chatId: string) => void
}) {
  const queryClient = useQueryClient()
  const own = useAgentOutbox()
  const { startKeys, addKeys, busy, outgoing, setOutgoing } = outbox ?? own
  const { mutateAsync } = useBusinessMutation({
    mutationFn: async (text: string) => {
      if (!chatId) {
        const key = startKeys.keyFor(`${agentId}\n${text}`)
        const started = await startAgentChat(agentId, text, key)
        queryClient.setQueryData(agentChatKey(started.chat.id), started)
        return started.chat.id
      }
      const key = addKeys.keyFor(`${chatId}\n${text}`)
      await sendAgentMessage(chatId, text, key)
      await queryClient.refetchQueries({ queryKey: agentChatKey(chatId) })
      return chatId
    },
    onSuccess: (savedChatId) => {
      startKeys.sent()
      addKeys.sent()
      void queryClient.invalidateQueries({
        queryKey: agentChatsKey(),
        predicate: (query) => query.queryKey.includes("list"),
      })
      setOutgoing(null)
      onSaved(savedChatId)
    },
  })

  async function send(text: string): Promise<void> {
    if (busy.current) throw new Error("A message is already on its way")
    busy.current = true
    setOutgoing({ text, state: "sending" })
    try {
      await mutateAsync(text)
    } catch (error) {
      setOutgoing({ text, state: "failed" })
      throw error
    } finally {
      busy.current = false
    }
  }

  return { send, outgoing, pending: outgoing?.state === "sending" }
}
