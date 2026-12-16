import type { MessageKey } from "@/lib/i18n/i18n"

import type { AgentPartIcon } from "./agent-message-parts"

export type SuggestedQuestion = { text: MessageKey; icon: AgentPartIcon }

/** Static examples on the Ask page and under "/": they only fill the box. */
export const EXAMPLE_QUESTIONS: readonly SuggestedQuestion[] = [
  { text: "agents.example.owes", icon: "payments" },
  { text: "agents.example.bestSellers", icon: "reports" },
  { text: "agents.example.reorder", icon: "stock" },
  { text: "agents.example.reminder", icon: "email" },
]

/** The three on a new chat beside the page (approved picture, 16 Dec 2026). */
export const WELCOME_QUESTIONS: readonly SuggestedQuestion[] = [
  { text: "agents.example.owes", icon: "payments" },
  { text: "agents.example.overdueReminders", icon: "email" },
  { text: "agents.example.stoppedBuying", icon: "customers" },
]
