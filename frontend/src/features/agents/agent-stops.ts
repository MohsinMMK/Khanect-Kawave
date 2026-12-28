import { AI_PROVIDER_NAMES, aiDay } from "@/features/ai/ai-format"
import type { AiPage } from "@/features/ai/ai-api"
import type { AppearanceLanguage } from "@/lib/appearance"
import { ApiRequestError } from "@/lib/http"
import type { Translate } from "@/lib/i18n/i18n"
import { formatCount } from "@/lib/money"

import type { AgentErrorPart } from "./agent-message-parts"

/**
 * Why a question has no answer (`docs/specs/ai.md`, Stops), as one part of
 * the chat. The owner reads why and what to do; anyone else reads that AI is
 * not on, that their own questions are used up, or to ask the owner, never a
 * word about plans or keys.
 */
export type AgentStop = {
  code: string
  owner: boolean
  resetsAt: string | null
  /** Of the saved key: `refused` or `no_credit`. */
  keyStatus: string | null
}

/** What the owner's AI settings add to the words, once they are read. */
export type AgentStopFacts = Pick<AiPage, "included" | "plan" | "key">

/** The buttons under a stop; the first two open Settings › AI, the last a new chat. */
export type AgentStopAction = "settings" | "own-key" | "again" | "new-chat"

// A full chat stops the question too, though not because of AI.
const isStop = (code: string) => code.startsWith("ai_") || code === "chat_full"

/** The stop a refused request carries, or null for any other failure. */
export function stopOfError(error: unknown, owner: boolean): AgentStop | null {
  if (!(error instanceof ApiRequestError) || !isStop(error.code)) return null
  const { owner: said, resets_at, status } = error.details
  return {
    code: error.code,
    owner: typeof said === "boolean" ? said : owner,
    resetsAt: typeof resets_at === "string" ? resets_at : null,
    keyStatus: typeof status === "string" ? status : null,
  }
}

/** The stop of a question that was taken but not answered. */
export const stopOfAnswer = (code: string, owner: boolean): AgentStop => ({
  code,
  owner,
  resetsAt: null,
  keyStatus: null,
})

/** The owner's settings name the company or the plan's size for these. */
export const stopNeedsFacts = ({ owner, code }: AgentStop): boolean =>
  owner && (code.startsWith("ai_key_") || code === "ai_limit_reached")

const button = (id: AgentStopAction, label: string) => ({ id, label })

export function stopPart(
  stop: AgentStop,
  t: Translate,
  language: AppearanceLanguage,
  facts?: AgentStopFacts
): AgentErrorPart {
  const part = (
    look: AgentErrorPart["look"],
    title: string,
    detail: string,
    ...actions: { id: AgentStopAction; label: string }[]
  ): AgentErrorPart => ({
    type: "error",
    id: stop.code,
    look,
    title,
    detail,
    actions,
  })
  const again = button("again", t("agents.stop.action.again"))
  const settings = button("settings", t("agents.stop.action.settings"))
  const setUp = button("settings", t("agents.stop.action.setUp"))
  const ownKey = button("own-key", t("agents.stop.action.ownKey"))
  const notOn = () =>
    part("waiting", t("agents.stop.staff.title"), t("agents.stop.staff.text"))
  const date = aiDay(stop.resetsAt, language)
  // Only an owner hears that questions are counted.
  const notCounted = t(
    stop.owner ? "agents.stop.notCounted" : "agents.stop.tryLater"
  )

  switch (stop.code) {
    case "ai_off":
      return stop.owner
        ? part(
            "off",
            t("agents.stop.off.title"),
            t("agents.stop.off.text"),
            setUp
          )
        : notOn()
    case "ai_no_plan":
      return stop.owner
        ? part(
            "off",
            t("agents.stop.noPlan.title"),
            t("agents.stop.noPlan.text"),
            setUp
          )
        : notOn()
    case "ai_plan_ended":
      return stop.owner
        ? part(
            "waiting",
            t("agents.stop.ended.title"),
            t("agents.stop.ended.text"),
            button("settings", t("agents.stop.action.renew")),
            ownKey
          )
        : notOn()
    case "ai_limit_reached":
    case "ai_person_limit":
    case "ai_month_limit": {
      // Their own count, which the server tells everyone.
      if (!stop.owner && stop.code === "ai_person_limit")
        return part(
          "waiting",
          t("agents.stop.person.title"),
          date
            ? t("agents.stop.person.date", { date })
            : t("agents.stop.person.staff")
        )
      if (!stop.owner)
        return part(
          "waiting",
          t("agents.stop.noneLeft.title"),
          t("agents.stop.noneLeft.staff")
        )
      if (stop.code === "ai_limit_reached") {
        // The number that belongs to the date the server gave.
        const included = facts?.included
        const count = !included
          ? facts?.plan?.questions
          : included.resets_at === stop.resetsAt
            ? included.questions
            : undefined
        return part(
          "waiting",
          t("agents.stop.noneLeft.title"),
          !date
            ? t("agents.stop.noneLeft.text")
            : count
              ? t("agents.stop.noneLeft.more", {
                  count: formatCount(count),
                  date,
                })
              : t("agents.stop.noneLeft.date", { date }),
          button("settings", t("agents.stop.action.add")),
          ownKey
        )
      }
      return part(
        "waiting",
        t(
          stop.code === "ai_person_limit"
            ? "agents.stop.person.title"
            : "agents.stop.month.title"
        ),
        date
          ? t("agents.stop.limit.date", { date })
          : t("agents.stop.limit.text"),
        settings
      )
    }
    case "ai_key_problem":
    case "ai_key_refused":
    case "ai_key_no_credit": {
      if (!stop.owner) return notOn()
      const noCredit =
        stop.code === "ai_key_no_credit" || stop.keyStatus === "no_credit"
      const provider = facts?.key?.provider
      const company = provider ? AI_PROVIDER_NAMES[provider] : null
      return part(
        "stopped",
        company
          ? t("agents.stop.key.titleNamed", { company })
          : t("agents.stop.key.title"),
        company
          ? t(
              noCredit
                ? "agents.stop.key.noCreditNamed"
                : "agents.stop.key.refusedNamed",
              { company }
            )
          : t(
              noCredit ? "agents.stop.key.noCredit" : "agents.stop.key.refused"
            ),
        settings,
        // A saved question can be asked again once the key is mended.
        ...(stop.code === "ai_key_problem" ? [] : [again])
      )
    }
    case "chat_full":
      return part(
        "waiting",
        t("agents.stop.full.title"),
        t("agents.stop.full.text"),
        button("new-chat", t("agents.chat.startNew"))
      )
    case "ai_answer_pending":
      return part(
        "waiting",
        t("agents.stop.pending.title"),
        t("agents.stop.pending.text")
      )
    case "ai_busy":
      return part(
        "waiting",
        t("agents.stop.busy.title"),
        // It can be one person's questions of the last ten minutes.
        t("agents.stop.busy.text"),
        again
      )
    case "ai_stopped":
      return part(
        "unavailable",
        t("agents.stop.stopped.title"),
        stop.owner ? notCounted : t("agents.stop.askAgain"),
        again
      )
    case "ai_paused":
    case "ai_service_down":
      return part("unavailable", t("agents.stop.down.title"), notCounted, again)
    case "ai_too_slow":
      return part("unavailable", t("agents.stop.slow.title"), notCounted, again)
    case "ai_empty":
      return part(
        "unavailable",
        t("agents.stop.empty.title"),
        notCounted,
        again
      )
    case "ai_interrupted":
      return part(
        "unavailable",
        t("agents.stop.interrupted.title"),
        notCounted,
        again
      )
    default:
      return part(
        "unavailable",
        t("agents.stop.unknown.title"),
        t("agents.stop.tryLater"),
        again
      )
  }
}

/**
 * The reason can be mended elsewhere while the chat stays open, so a question
 * that is saved keeps its way back.
 */
export function withAgain(part: AgentErrorPart, t: Translate): AgentErrorPart {
  const actions = part.actions ?? []
  if (actions.some(({ id }) => id === "again")) return part
  const again = button("again", t("agents.stop.action.again"))
  return { ...part, actions: [...actions, again] }
}
