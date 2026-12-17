import type { MessageKey } from "@/lib/i18n/i18n"
import type { Job } from "@/lib/types"

import type { AgentPartIcon } from "./agent-message-parts"
import type { AgentArea } from "./agents-access"

export type SuggestedQuestion = {
  text: MessageKey
  icon: AgentPartIcon
  /** What the agent must be allowed to read to answer it. */
  area: AgentArea
}

/**
 * Questions an agent can answer from the shop's records (docs/specs/ai.md,
 * "What an answer may look up"). They only fill the message box.
 */
const QUESTIONS: readonly SuggestedQuestion[] = [
  { text: "agents.example.owes", icon: "payments", area: "money" },
  { text: "agents.example.salesWeek", icon: "reports", area: "sales" },
  { text: "agents.example.reorder", icon: "stock", area: "stock" },
  { text: "agents.example.weOwe", icon: "customers", area: "purchases" },
  { text: "agents.example.overdueReminders", icon: "email", area: "money" },
]

/** The jobs whose own screens show these figures (`Lookup::roles`). */
const JOBS: Record<AgentArea, readonly Job[]> = {
  sales: ["owner", "manager", "accountant", "cashier", "waiter"],
  money: ["owner", "manager", "accountant", "cashier", "waiter"],
  stock: ["owner", "manager", "accountant"],
  purchases: ["owner", "manager", "accountant"],
  team: [],
}

/** The first questions that fit what the agent and the person may read. */
export const questionsFor = (
  agent: { can_read: readonly AgentArea[] },
  job: Job | null,
  limit = QUESTIONS.length
): readonly SuggestedQuestion[] =>
  QUESTIONS.filter(
    ({ area }) =>
      agent.can_read.includes(area) && job !== null && JOBS[area].includes(job)
  ).slice(0, limit)
