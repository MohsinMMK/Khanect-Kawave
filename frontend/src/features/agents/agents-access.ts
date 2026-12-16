import { queryOptions } from "@tanstack/react-query"

import { ApiRequestError, apiRequest } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import type { Job } from "@/lib/types"

/**
 * The shop's agents (`docs/api.md`, Agents) and their chats
 * (`docs/specs/ai.md`, Routes). Sending saves the question; the answer is
 * read from its own stream.
 */

export type AgentModel = "fast" | "balanced" | "thorough"
export type AgentTone = "friendly" | "short" | "formal"
export type AgentArea = "sales" | "stock" | "purchases" | "money" | "team"

export type Agent = {
  id: string
  name: string
  job: string
  /** One of `AGENT_COLOURS`, as `#RRGGBB`. */
  colour: string
  model: AgentModel
  tone: AgentTone
  can_read: AgentArea[]
  /** Left out for people who may chat but not manage agents. */
  instructions?: string
  /** Left out for people who may chat but not manage agents. */
  always_know?: string
  enabled: boolean
  is_default: boolean
  position: number
  version: number
  archived_at: string | null
}

/** Who may use agents and how long chats are kept (`null`: forever). */
export type AgentSettings = {
  keep_days: 30 | 90 | null
  allowed_roles: Job[]
  version: number
}

export type AgentsOverview = {
  agents: Agent[]
  settings: AgentSettings
  /** The person may add, change and switch off agents (`agents_manage`). */
  can_manage: boolean
}

export type AgentChatSummary = {
  id: string
  agent_id: string
  title: string
  last_message_at: string
  message_count: number
  favourite: boolean
}

export type AgentChatPage = {
  chats: AgentChatSummary[]
  next_cursor: string | null
}

export type AgentMessage = {
  id: string
  role: "user" | "assistant"
  text: string
  created_at: string
  /** What an answer looked up, by name; absent on older answers. */
  lookups?: string[]
}

/** The state of a chat's last question while it has no saved answer. */
export type AgentAnswerState =
  | { question_id: string; state: "writing" }
  | { question_id: string; state: "failed"; code: string }

/** The shop's questions are almost used up; only an owner is told. */
export type AgentQuestionsLow = { left: number; resets_at: string | null }

export type AgentChatDetail = {
  chat: AgentChatSummary
  messages: AgentMessage[]
  answer?: AgentAnswerState | null
  low?: AgentQuestionsLow | null
}

/** What Create agent and the agent's settings send. */
export type AgentInput = {
  name: string
  job: string
  colour: string
  model: AgentModel
  tone: AgentTone
  can_read: AgentArea[]
  instructions: string
  always_know: string
  enabled: boolean
}

export type AgentChatFilter = { agent: string; q: string }

/**
 * Agents are not on this server yet (404), or this person may not use them
 * (403). Both leave the page calm instead of showing an error.
 */
export function agentsUnavailable(error: unknown): "missing" | "denied" | null {
  if (!(error instanceof ApiRequestError)) return null
  if (error.status === 404) return "missing"
  if (error.status === 403) return "denied"
  return null
}

/**
 * Whether the app should leave Agents out for this person: only on a
 * definite no from the server (a refusal, or a shop list without their job;
 * the owner, who sets the list, is always on it), never while it loads or
 * when the server is older.
 */
export function agentsHiddenFor(
  query: { data?: AgentsOverview; error: unknown },
  job: Job | undefined
): boolean {
  // An answer of another shape (an older server) never hides the row.
  const allowed = query.data?.settings?.allowed_roles
  return (
    agentsUnavailable(query.error) === "denied" ||
    (!!allowed?.includes && job !== "owner" && !allowed.includes(job as Job))
  )
}

export function fetchAgents(signal?: AbortSignal): Promise<AgentsOverview> {
  return apiRequest<AgentsOverview>("GET", "/api/agents", { signal })
}

export const agentsQueryOptions = () =>
  queryOptions({
    queryKey: keys.agents,
    queryFn: ({ signal }) => fetchAgents(signal),
    // A missing or refused answer is final until the page is opened again.
    retry: (count, error) => agentsUnavailable(error) === null && count < 2,
    staleTime: 60_000,
  })

/** The agents a person can chat with: on, not in Trash, default first. */
export function usableAgents(overview: AgentsOverview | undefined): Agent[] {
  return listedAgents(overview).filter((agent) => agent.enabled)
}

/** Every agent not in Trash, default first, then in the shop's order. */
export function listedAgents(overview: AgentsOverview | undefined): Agent[] {
  return (overview?.agents ?? [])
    .filter((agent) => agent.archived_at === null)
    .sort(
      (first, second) =>
        Number(second.is_default) - Number(first.is_default) ||
        first.position - second.position ||
        first.name.localeCompare(second.name)
    )
}

/** The agent the address names, else the default, else the first. */
export function pickAgent(
  agents: readonly Agent[],
  id: string | undefined
): Agent | undefined {
  return (
    agents.find((agent) => agent.id === id) ??
    agents.find((agent) => agent.is_default) ??
    agents[0]
  )
}
