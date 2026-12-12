import {
  Money01Icon,
  Package01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import type { MessageKey } from "@/lib/i18n/i18n"
import { shopDay } from "@/lib/shop-time"
import type { Job } from "@/lib/types"

import type {
  Agent,
  AgentArea,
  AgentChatSummary,
  AgentInput,
  AgentModel,
  AgentTone,
  AgentsOverview,
} from "./agents-api"

/**
 * The colours an agent may take, as drawn (owner approval, 12 Dec 2026),
 * each with the mark's icon colour that keeps 3:1 against it.
 */
export const AGENT_COLOURS: ReadonlyArray<{ value: string; ink: string }> = [
  { value: "#005f7a", ink: "#ecfeff" },
  { value: "#2a9bbf", ink: "#ecfeff" },
  { value: "#5fdc96", ink: "#0a2a1a" },
  { value: "#ffd27a", ink: "#3a2a05" },
  { value: "#ff6568", ink: "#3a0a0b" },
  { value: "#9a9a9a", ink: "#171717" },
]

export const DEFAULT_AGENT_COLOUR = AGENT_COLOURS[0]!.value

/** The mark of an agent that is gone or not loaded yet: the set's grey. */
export const FALLBACK_AGENT_COLOUR = AGENT_COLOURS[5]!.value

/** The mark's icon colour on an agent's colour; a colour from elsewhere gets white. */
export function agentInk(colour: string): string {
  return (
    AGENT_COLOURS.find(
      (entry) => entry.value.toLowerCase() === colour.toLowerCase()
    )?.ink ?? "#ffffff"
  )
}

export const AREA_DETAILS: Record<
  AgentArea,
  { label: MessageKey; hint: MessageKey; icon: IconSvgElement }
> = {
  sales: {
    label: "agents.area.sales",
    hint: "agents.area.salesHint",
    icon: ShoppingCart01Icon,
  },
  stock: {
    label: "agents.area.stock",
    hint: "agents.area.stockHint",
    icon: Package01Icon,
  },
  purchases: {
    label: "agents.area.purchases",
    hint: "agents.area.purchasesHint",
    icon: ShoppingBag01Icon,
  },
  money: {
    label: "agents.area.money",
    hint: "agents.area.moneyHint",
    icon: Money01Icon,
  },
  team: {
    label: "agents.area.team",
    hint: "agents.area.teamHint",
    icon: UserGroupIcon,
  },
}

export const MODEL_DETAILS: Record<
  AgentModel,
  { label: MessageKey; hint: MessageKey }
> = {
  fast: { label: "agents.model.fast", hint: "agents.model.fastHint" },
  balanced: {
    label: "agents.model.balanced",
    hint: "agents.model.balancedHint",
  },
  thorough: {
    label: "agents.model.thorough",
    hint: "agents.model.thoroughHint",
  },
}

export const TONE_LABELS: Record<AgentTone, MessageKey> = {
  friendly: "agents.tone.friendly",
  short: "agents.tone.short",
  formal: "agents.tone.formal",
}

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

export function agentInput(agent: Agent): AgentInput {
  return {
    name: agent.name,
    job: agent.job,
    colour: agent.colour,
    model: agent.model,
    tone: agent.tone,
    can_read: [...agent.can_read],
    instructions: agent.instructions ?? "",
    always_know: agent.always_know ?? "",
    enabled: agent.enabled,
  }
}

export const EMPTY_AGENT: AgentInput = {
  name: "",
  job: "",
  colour: AGENT_COLOURS[1]!.value,
  model: "balanced",
  tone: "friendly",
  can_read: [],
  instructions: "",
  always_know: "",
  enabled: true,
}

/** Morning before noon, afternoon before five, evening after, by shop time. */
export function greetingKey(hour: number): MessageKey {
  if (hour < 12) return "agents.greeting.morning"
  if (hour < 17) return "agents.greeting.afternoon"
  return "agents.greeting.evening"
}

export type ChatDayGroup = "today" | "yesterday" | "week" | "older"

export const CHAT_GROUP_LABELS: Record<ChatDayGroup, MessageKey> = {
  today: "agents.history.today",
  yesterday: "agents.history.yesterday",
  week: "agents.history.week",
  older: "agents.history.older",
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}

/** Groups chats, newest first, by the shop day of their last message. */
export function groupChatsByDay(
  chats: readonly AgentChatSummary[],
  today: string
): Array<{ group: ChatDayGroup; chats: AgentChatSummary[] }> {
  const groups = new Map<ChatDayGroup, AgentChatSummary[]>()
  for (const chat of chats) {
    const day = shopDay(chat.last_message_at)
    const age = day ? daysBetween(day, today) : Number.POSITIVE_INFINITY
    const group: ChatDayGroup =
      age <= 0 ? "today" : age === 1 ? "yesterday" : age <= 7 ? "week" : "older"
    groups.set(group, [...(groups.get(group) ?? []), chat])
  }
  return (["today", "yesterday", "week", "older"] as const)
    .filter((group) => groups.has(group))
    .map((group) => ({ group, chats: groups.get(group)! }))
}

/** Who-can-use presets for Settings › Agents; the server keeps the list. */
export const ROLE_PRESETS: ReadonlyArray<{
  id: string
  label: MessageKey
  roles: readonly Job[]
}> = [
  { id: "owner", label: "agents.settings.whoOwner", roles: ["owner"] },
  {
    id: "manager",
    label: "agents.settings.whoManager",
    roles: ["owner", "manager"],
  },
  {
    id: "books",
    label: "agents.settings.whoBooks",
    roles: ["owner", "manager", "accountant"],
  },
  {
    id: "everyone",
    label: "agents.settings.whoEveryone",
    roles: [
      "owner",
      "manager",
      "accountant",
      "cashier",
      "waiter",
      "kitchen",
      "housekeeping",
    ],
  },
]

/** The preset that matches a saved list, or `custom`. */
export function rolePresetOf(roles: readonly Job[]): string {
  const saved = [...new Set(roles)].sort().join(",")
  return (
    ROLE_PRESETS.find((preset) => [...preset.roles].sort().join(",") === saved)
      ?.id ?? "custom"
  )
}

export const AGENT_NAME_MAX = 60
export const AGENT_JOB_MAX = 120
export const AGENT_TEXT_MAX = 2000

/** The field message for a name, or null when it is fine. */
export function agentNameError(
  name: string,
  others: ReadonlyArray<{ id: string; name: string }>,
  selfId?: string
): "agents.create.nameRequired" | "agents.create.nameTaken" | null {
  const trimmed = name.trim()
  if (!trimmed) return "agents.create.nameRequired"
  const taken = others.some(
    (other) =>
      other.id !== selfId &&
      other.name.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase()
  )
  return taken ? "agents.create.nameTaken" : null
}
