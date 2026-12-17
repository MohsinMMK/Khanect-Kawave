import type { MessageKey } from "@/lib/i18n/i18n"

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

/** The first questions that fit what the agent reads. */
export const questionsFor = (
  agent: { can_read: readonly AgentArea[] },
  limit = QUESTIONS.length
): readonly SuggestedQuestion[] =>
  QUESTIONS.filter(({ area }) => agent.can_read.includes(area)).slice(0, limit)
