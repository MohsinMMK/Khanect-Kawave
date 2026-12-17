import { use } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { aiPageQueryOptions } from "@/features/ai/ai-api"
import { useMinWidth } from "@/hooks/use-min-width"
import { useLanguage, useT } from "@/lib/i18n/i18n"

import { AGENT_PANEL_MIN_WIDTH, AgentChatProvider } from "./agent-chat-provider"
import type { AgentErrorPart } from "./agent-message-parts"
import {
  stopNeedsFacts,
  stopPart,
  withAgain,
  type AgentStop,
  type AgentStopAction,
} from "./agent-stops"
import { useAgentMove } from "./use-agent-move"

/**
 * Draws the stops on screen and starts what their buttons offer. The owner's
 * AI settings are read only for a stop whose words name a company or a plan;
 * without them the words stay general. `words` never waits for them, so a
 * screen reader hears a stop once.
 */
export function useAgentStops(stops: readonly (AgentStop | null)[]) {
  const t = useT()
  const language = useLanguage()
  const navigate = useNavigate()
  const panel = use(AgentChatProvider)
  const beside = useMinWidth(AGENT_PANEL_MIN_WIDTH)
  // On a phone the chat covers the page it opens.
  const startMove = useAgentMove(beside ? undefined : panel.close)
  const facts = useQuery({
    ...aiPageQueryOptions(),
    enabled: stops.some((stop) => stop !== null && stopNeedsFacts(stop)),
    retry: false,
  })
  return {
    partOf: (stop: AgentStop): AgentErrorPart =>
      stopPart(stop, t, language, facts.data),
    /** An owner can mend the reason and ask a saved question again. */
    partOfSaved: (stop: AgentStop): AgentErrorPart => {
      const part = stopPart(stop, t, language, facts.data)
      return stop.owner ? withAgain(part, t) : part
    },
    words: (stop: AgentStop): string => {
      const { title, detail } = stopPart(stop, t, language)
      return [title, detail].filter(Boolean).join(". ")
    },
    act: (action: string, again: () => void) => {
      if ((action as AgentStopAction) === "again") return again()
      if (startMove("/settings/ai"))
        void navigate({ to: "/settings/$section", params: { section: "ai" } })
    },
  }
}
