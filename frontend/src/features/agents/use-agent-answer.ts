import { useEffect, useState } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"

import { aiPageKey } from "@/features/ai/ai-api"
import { useT } from "@/lib/i18n/i18n"
import { sessionRuntime } from "@/lib/session-runtime"
import { toast } from "@/lib/toast"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  followAnswer,
  pause,
  type AgentAnswerEvent,
} from "./agent-answer-stream"
import { stopOfError } from "./agent-stops"
import {
  agentChatKey,
  agentChatsKey,
  agentsUnavailable,
  retryAgentAnswer,
  stopAgentAnswer,
  withMessages,
  type AgentAnswerState,
  type AgentChatDetail,
} from "./agents-api"

/** An answer as it is being written. */
export type LiveAnswer = {
  questionId: string
  text: string
  lookups: readonly { id: string; name: string; running: boolean }[]
}

/** The wait before a chat that cannot be followed is read again. */
const READ_AGAIN_MS = 5_000

/** The answer so far with one more piece of it. */
function withEvent(live: LiveAnswer, event: AgentAnswerEvent): LiveAnswer {
  switch (event.type) {
    case "ready":
      return { ...live, text: "", lookups: [] }
    case "text":
      return { ...live, text: live.text + event.text }
    case "lookup": {
      const { id, name, running } = event
      const step = { id, name, running }
      return {
        ...live,
        lookups: live.lookups.some((known) => known.id === id)
          ? live.lookups.map((known) => (known.id === id ? step : known))
          : [...live.lookups, step],
      }
    }
    default:
      return live
  }
}

/** Puts the end of an answer in the saved chat; a second time changes nothing. */
function storeEnd(
  queryClient: QueryClient,
  key: ReturnType<typeof agentChatKey>,
  questionId: string,
  event: Extract<AgentAnswerEvent, { type: "done" | "failed" }>
) {
  queryClient.setQueryData<AgentChatDetail>(key, (chat) => {
    if (!chat) return chat
    const here = chat.answer?.question_id === questionId
    if (event.type === "failed")
      return here
        ? {
            ...chat,
            answer: {
              question_id: questionId,
              state: "failed",
              code: event.code,
            },
          }
        : chat
    return {
      ...withMessages(chat, [event.message]),
      chat: event.chat ?? chat.chat,
      low: event.low ?? null,
      answer: here ? null : chat.answer,
    }
  })
}

/**
 * The answer to a chat's last question: it is read while the server writes
 * it, and goes on when the chat is closed and opened again, in this tab or
 * another. A shop switch, a sign-out or leaving the chat closes the stream,
 * and nothing is written after that. The saved chat always has the last
 * word, so a lost stream ends in reading the chat again.
 */
export function useAgentAnswer(
  chatId: string | null,
  chat: AgentChatDetail | undefined,
  owner: boolean
) {
  const t = useT()
  const queryClient = useQueryClient()
  const answer = chat?.answer ?? null
  const writing = answer?.state === "writing" ? answer.question_id : null
  const [live, setLive] = useState<LiveAnswer | null>(null)
  /** Asking a question again was refused, and why. */
  const [refused, setRefused] = useState<{
    questionId: string
    error: unknown
  } | null>(null)
  // The question is being answered after all, asked again here or in another
  // tab: a new failure has its own reason.
  if (refused && refused.questionId === writing) setRefused(null)

  useEffect(() => {
    if (!chatId || !writing) return
    const key = agentChatKey(chatId)
    const controller = new AbortController()
    const { signal } = controller
    const { epoch } = sessionRuntime.getSnapshot()
    const unwatch = sessionRuntime.subscribe(() => {
      if (sessionRuntime.getSnapshot().epoch !== epoch) controller.abort()
    })
    let next: LiveAnswer = { questionId: writing, text: "", lookups: [] }
    const follow = async () => {
      while (!signal.aborted) {
        const end = await followAnswer(chatId, writing, signal, (event) => {
          if (event.type === "done" || event.type === "failed") {
            storeEnd(queryClient, key, writing, event)
            setLive(null)
            // A read already on its way may still say "writing".
            void queryClient.invalidateQueries({ queryKey: agentChatsKey() })
            // An answer counts and a stopped key is marked: an owner who saw
            // those numbers must not see them again.
            void queryClient.invalidateQueries({ queryKey: aiPageKey() })
            return
          }
          next = withEvent(next, event)
          // What is on screen stays until the new connection has more to say.
          if (event.type !== "ready") setLive(next)
        })
        if (end !== "lost") return
        await queryClient.refetchQueries({ queryKey: key, exact: true })
        const read = queryClient.getQueryState<AgentChatDetail>(key)
        const now = read?.data?.answer
        // The chat moved on, which ends this effect, or it is gone.
        if (now?.state !== "writing" || now.question_id !== writing) return
        if (agentsUnavailable(read?.error)) return
        await pause(READ_AGAIN_MS, signal)
      }
    }
    void follow()
    return () => {
      controller.abort()
      unwatch()
      // The same question asked again starts with no old words.
      setLive(null)
    }
  }, [chatId, writing, queryClient])

  function settle(next: AgentAnswerState | null) {
    const key = agentChatKey(chatId!)
    const now = queryClient.getQueryData<AgentChatDetail>(key)?.answer
    if (next && now?.question_id === next.question_id)
      queryClient.setQueryData<AgentChatDetail>(
        key,
        (current) => current && { ...current, answer: next }
      )
    // It was saved, or another question was asked, before this reply came.
    else void queryClient.invalidateQueries({ queryKey: key })
  }
  const readAgain = () =>
    void queryClient.invalidateQueries({ queryKey: agentChatKey(chatId!) })

  const stop = useBusinessMutation({
    mutationFn: (questionId: string) => stopAgentAnswer(chatId!, questionId),
    onSuccess: (reply) => settle(reply.answer),
    onError: () => {
      readAgain()
      toast.error(t("agents.answer.stopFailed"))
    },
  })
  const again = useBusinessMutation({
    mutationFn: (questionId: string) => retryAgentAnswer(chatId!, questionId),
    onSuccess: (reply) => {
      setRefused(null)
      settle(reply.answer)
    },
    onError: (error, questionId) => {
      const refusal = stopOfError(error, owner)
      // Another tab asked already: the chat shows that answer.
      if (refusal && refusal.code !== "ai_answer_pending")
        setRefused({ questionId, error })
      else {
        setRefused(null)
        readAgain()
        if (!refusal) toast.error(t("agents.answer.againFailed"))
      }
    },
  })

  return {
    /** The question being answered now. */
    writing,
    /** The last question is on its way to be asked again. */
    asking: again.isPending,
    live: live?.questionId === writing ? live : null,
    /** The last question was not answered; `refused` is the newer reason. */
    failed:
      answer?.state === "failed"
        ? {
            questionId: answer.question_id,
            code: answer.code,
            refused:
              refused?.questionId === answer.question_id ? refused.error : null,
          }
        : null,
    stop: () => {
      if (writing && !stop.isPending) stop.mutate(writing)
    },
    askAgain: () => {
      if (answer?.state === "failed" && !again.isPending)
        again.mutate(answer.question_id)
    },
  }
}
