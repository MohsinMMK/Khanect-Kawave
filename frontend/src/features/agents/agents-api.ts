import type { QueryClient } from "@tanstack/react-query"

import { apiRequest } from "@/lib/http"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"

import type {
  Agent,
  AgentArea,
  AgentModel,
  AgentTone,
  AgentAnswerState,
  AgentChatDetail,
  AgentChatFilter,
  AgentChatPage,
  AgentInput,
  AgentMessage,
  AgentsOverview,
  AgentSettings,
} from "./agents-access"

/**
 * The agents' reads and writes the Agents screens need; the app shell only
 * loads `agents-access.ts`, so these stay out of the start-up script.
 */
export * from "./agents-access"

/**
 * Every cached chat list and chat, per shop. Kept here rather than in
 * `lib/query-keys.ts` so the start-up script stays within its size limit.
 */
export const agentChatsKey = () => businessQueryKey(["agent-chats"] as const)
/** A page of the chat list for one filter, under `agentChatsKey()`. */
export const agentChatListKey = (agent: string, q: string) =>
  [...agentChatsKey(), "list", agent, q] as const
/** One chat with its messages, under `agentChatsKey()`. */
export const agentChatKey = (id: string) =>
  [...agentChatsKey(), "chat", id] as const

export const AGENT_MODELS: readonly AgentModel[] = [
  "fast",
  "balanced",
  "thorough",
]
export const AGENT_TONES: readonly AgentTone[] = ["friendly", "short", "formal"]
export const AGENT_AREAS: readonly AgentArea[] = [
  "sales",
  "stock",
  "purchases",
  "money",
  "team",
]

/**
 * Puts a saved agent or the saved settings into the agents list at once, so
 * the next save sends the version the server now holds, then reads the list
 * again for anything else that changed.
 */
export function storeAgentsAnswer(
  queryClient: QueryClient,
  answer: { agent?: Agent; settings?: AgentSettings }
): void {
  queryClient.setQueryData<AgentsOverview>(keys.agents, (current) => {
    if (!current) return current
    const { agent, settings } = answer
    const agents = agent
      ? current.agents.some((entry) => entry.id === agent.id)
        ? current.agents.map((entry) => (entry.id === agent.id ? agent : entry))
        : [...current.agents, agent]
      : current.agents
    return { ...current, agents, settings: settings ?? current.settings }
  })
  void queryClient.invalidateQueries({ queryKey: keys.agents, exact: true })
}

export function createAgent(input: AgentInput): Promise<Agent> {
  return apiRequest<Agent>("POST", "/api/agents", {
    body: { ...input, idempotency_key: newIdempotencyKey("agent-create") },
  })
}

export function updateAgent(
  agent: Pick<Agent, "id" | "version">,
  input: AgentInput
): Promise<Agent> {
  return apiRequest<Agent>(
    "POST",
    `/api/agents/${encodeURIComponent(agent.id)}/update`,
    {
      body: {
        ...input,
        expected_version: agent.version,
      },
    }
  )
}

export function archiveAgent(
  agent: Pick<Agent, "id" | "version">
): Promise<unknown> {
  return apiRequest(
    "POST",
    `/api/agents/${encodeURIComponent(agent.id)}/archive`,
    {
      body: { expected_version: agent.version },
    }
  )
}

export function saveAgentSettings(
  settings: Omit<AgentSettings, "version">,
  expectedVersion: number
): Promise<AgentSettings> {
  return apiRequest<AgentSettings>("PUT", "/api/agent-settings", {
    body: {
      keep_days: settings.keep_days,
      allowed_roles: settings.allowed_roles,
      expected_version: expectedVersion,
    },
  })
}

export function fetchAgentChats(
  filter: AgentChatFilter,
  cursor: string | null,
  signal?: AbortSignal
): Promise<AgentChatPage> {
  const query = new URLSearchParams()
  if (filter.agent) query.set("agent", filter.agent)
  if (filter.q.trim()) query.set("q", filter.q.trim())
  if (cursor) query.set("cursor", cursor)
  const suffix = query.size ? `?${query}` : ""
  return apiRequest<AgentChatPage>("GET", `/api/agent-chats${suffix}`, {
    signal,
  })
}

export function fetchAgentChat(
  id: string,
  signal?: AbortSignal
): Promise<AgentChatDetail> {
  return apiRequest<AgentChatDetail>(
    "GET",
    `/api/agent-chats/${encodeURIComponent(id)}`,
    { signal }
  )
}

/**
 * Gives one message one key. Trying the same message again takes the same key,
 * so a message whose answer got lost is never saved twice; `sent` forgets it,
 * and the same words sent later are a new message.
 */
export function messageKeys(prefix: string) {
  let last: { message: string; key: string } | null = null
  return {
    keyFor(message: string): string {
      if (last?.message !== message)
        last = { message, key: newIdempotencyKey(prefix) }
      return last.key
    },
    sent(): void {
      last = null
    },
  }
}

/**
 * Starts a chat with its first question; its answer is read from its stream.
 * Pass the same `key` to try the same message again.
 */
export function startAgentChat(
  agentId: string,
  text: string,
  key: string = newIdempotencyKey("agent-chat")
): Promise<AgentChatDetail> {
  return apiRequest<AgentChatDetail>("POST", "/api/agent-chats", {
    body: { agent_id: agentId, text, idempotency_key: key },
  })
}

/**
 * Adds a question to a chat. `messages` holds that question alone, or with
 * its answer when the same `key` was used before.
 */
export function sendAgentMessage(
  chatId: string,
  text: string,
  key: string = newIdempotencyKey("agent-message")
): Promise<AgentChatDetail> {
  return apiRequest<AgentChatDetail>(
    "POST",
    `/api/agent-chats/${encodeURIComponent(chatId)}/messages`,
    {
      body: { text, idempotency_key: key },
    }
  )
}

/** The chat with these messages at its end, each one once. */
export function withMessages(
  chat: AgentChatDetail,
  added: readonly AgentMessage[]
): AgentChatDetail {
  const known = new Set(chat.messages.map(({ id }) => id))
  return {
    ...chat,
    messages: [...chat.messages, ...added.filter(({ id }) => !known.has(id))],
  }
}

/** One question's answer: its stream, and where Retry and Stop are sent. */
export const agentAnswerPath = (chatId: string, questionId: string) =>
  `/api/agent-chats/${encodeURIComponent(chatId)}/answer/${encodeURIComponent(questionId)}`

type AnswerReply = { answer: AgentAnswerState | null }

/** Asks the same saved question again. */
export function retryAgentAnswer(
  chatId: string,
  questionId: string
): Promise<AnswerReply> {
  return apiRequest<AnswerReply>(
    "POST",
    `${agentAnswerPath(chatId, questionId)}/retry`,
    { body: {} }
  )
}

/** Stops an answer; what is already written is saved. */
export function stopAgentAnswer(
  chatId: string,
  questionId: string
): Promise<AnswerReply> {
  return apiRequest<AnswerReply>(
    "POST",
    `${agentAnswerPath(chatId, questionId)}/stop`,
    { body: {} }
  )
}

/** Turns a chat's favourite mark on or off. */
export async function setAgentChatFavourite(
  chatId: string,
  favourite: boolean
): Promise<void> {
  await apiRequest(
    "POST",
    `/api/agent-chats/${encodeURIComponent(chatId)}/favourite`,
    {
      body: { favourite },
    }
  )
}

/** Removes every saved chat in the shop. */
export async function clearAgentChats(): Promise<void> {
  await apiRequest("POST", "/api/agent-chats/clear", {
    body: {},
  })
}
