import { use, useMemo, useState, useSyncExternalStore } from "react"
import type { SetStateAction } from "react"

import type { ComposerValue } from "@/lib/composer-editor"

import { AgentChatProvider } from "./agent-chat-provider"
import { joinWords } from "./agent-composer-text"
import { messageKeys } from "./agents-api"

/** The message on its way, or the one that was not sent. */
export type OutgoingMessage = {
  /** Names its row in the chat, and stays the same when tried again. */
  id: string
  text: string
  state: "sending" | "failed"
  /** Why it was not sent. */
  error?: unknown
}

/** What a chat holds that the server does not have yet. */
type DraftState = {
  /** The words in the message box. */
  value: ComposerValue
  outgoing: OutgoingMessage | null
  /** The row a saved message had while it was on its way, by its saved id. */
  rows: Readonly<Record<string, string>>
}

/**
 * One chat's unsent words and its message on the way. A send keeps hold of
 * the draft it started from, so what it finishes lands there wherever the
 * person went since, also once the new chat has its id.
 */
export type AgentDraft = {
  state: DraftState
  /** The keys that save a message only once. */
  startKeys: ReturnType<typeof messageKeys>
  addKeys: ReturnType<typeof messageKeys>
  /** Set at once: a second Enter can arrive before the next render. */
  busy: boolean
}

/**
 * Every draft of this person in this shop, kept in memory by the shell until
 * it is sent, the shop or person changes, or the page is reloaded.
 */
export type AgentDrafts = Map<string, AgentDraft>

const watchers = new Set<() => void>()
function watch(onChange: () => void) {
  watchers.add(onChange)
  return () => void watchers.delete(onChange)
}
const tell = () => watchers.forEach((onChange) => onChange())

// A chat has one agent, so its id is enough; a new one goes by its agent.
const keyOf = (agentId: string, chatId: string | null) =>
  chatId ?? `${agentId}:new`

export function draftOf(
  drafts: AgentDrafts,
  agentId: string,
  chatId: string | null
): AgentDraft {
  const key = keyOf(agentId, chatId)
  const kept = drafts.get(key)
  if (kept) return kept
  const draft: AgentDraft = {
    state: { value: [], outgoing: null, rows: {} },
    startKeys: messageKeys("agent-chat"),
    addKeys: messageKeys("agent-message"),
    busy: false,
  }
  drafts.set(key, draft)
  return draft
}

export function changeDraft(draft: AgentDraft, change: Partial<DraftState>) {
  draft.state = { ...draft.state, ...change }
  tell()
}

/** The agent's new chat is saved: its draft goes on under the chat's id. */
export function moveDraft(
  drafts: AgentDrafts,
  agentId: string,
  chatId: string
) {
  const draft = drafts.get(keyOf(agentId, null))
  if (!draft) return
  drafts.delete(keyOf(agentId, null))
  drafts.set(chatId, draft)
  tell()
}

/** Hands the words over to another draft, after any already there. */
export function carryWords(from: AgentDraft, to: AgentDraft) {
  if (from === to) return
  changeDraft(to, { value: joinWords(to.state.value, from.state.value) })
  changeDraft(from, { value: [], outgoing: null })
}

/**
 * The draft of one chat, the same wherever that chat is shown. Outside the
 * shop app, where no shell keeps them, the drafts are this screen's own.
 */
export function useAgentDraft(agentId: string, chatId: string | null) {
  const { drafts: kept } = use(AgentChatProvider)
  const [own] = useState<AgentDrafts>(() => new Map())
  const drafts = kept ?? own
  const state = useSyncExternalStore(
    watch,
    () => draftOf(drafts, agentId, chatId).state
  )
  const draft = draftOf(drafts, agentId, chatId)
  const setValue = useMemo(
    () => (next: SetStateAction<ComposerValue>) =>
      changeDraft(draft, {
        value: typeof next === "function" ? next(draft.state.value) : next,
      }),
    [draft]
  )
  return { ...state, drafts, draft, setValue }
}
