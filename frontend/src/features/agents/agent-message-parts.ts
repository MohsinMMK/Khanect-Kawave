import type { LinkProps } from "@tanstack/react-router"

import type { Translate } from "@/lib/i18n/i18n"

import type { AgentMessage } from "./agents-api"
import type { LiveAnswer } from "./use-agent-answer"

/**
 * What an agent's message is made of. Every part is plain data: the words are
 * already written in the reader's language, and nothing in it is HTML or a
 * function. A saved message is its text, after what it looked up
 * (`messageParts`).
 */
export type AgentPart =
  | AgentTextPart
  | AgentTracePart
  | AgentPlanPart
  | AgentRecordsPart
  | AgentQuestionPart
  | AgentConfirmationPart
  | AgentAttachmentsPart
  | AgentSourcesPart
  | AgentErrorPart
  | AgentSuggestionsPart

/** The icons a part may name; the renderer holds the pictures. */
export type AgentPartIcon =
  | "thinking"
  | "customers"
  | "invoice"
  | "payments"
  | "email"
  | "file"
  | "time"
  | "stock"
  | "reports"
  | "supplier"

export type AgentTextPart = {
  type: "text"
  text: string
  /** Still being written: the text ends in a block caret. */
  streaming?: boolean
}

export type AgentTable = {
  columns: readonly string[]
  /** Cells in the columns' order; the last column holds the figures. */
  rows: readonly (readonly string[])[]
}

/** One thing the agent did or is doing; it opens when it has details. */
export type AgentTraceStep = {
  id: string
  title: string
  /** A short result beside the title, such as "3 overdue". */
  note?: string
  icon?: AgentPartIcon
  /** Finished when absent. */
  state?: "running"
  text?: string
  table?: AgentTable
  open?: boolean
}

export type AgentTracePart = {
  type: "trace"
  steps: readonly AgentTraceStep[]
  /** Folds the steps under this one line, closed until it is opened. */
  summary?: string
}

export type AgentPlanStep = {
  id: string
  title: string
  state: "waiting" | "running" | "done"
}

/** The agent's to-do list. */
export type AgentPlanPart = {
  type: "plan"
  title: string
  steps: readonly AgentPlanStep[]
  open?: boolean
}

export type AgentRecord = {
  id: string
  title: string
  description?: string
  /** A ready-formatted figure, such as "QAR 2,734.00". */
  amount?: string
  icon?: AgentPartIcon
  /** The message written for this record; the row opens to show it. */
  draft?: string
}

export type AgentRecordsPart = {
  type: "records"
  id: string
  label: string
  records: readonly AgentRecord[]
}

export type AgentQuestionChoice = {
  value: string
  label: string
  description?: string
}

export type AgentQuestion = {
  /** Names the answer, so it is unique within the part. */
  name: string
  title: string
  description?: string
  choices: readonly AgentQuestionChoice[]
  /** The person may write an answer of their own. */
  ownAnswer?: boolean
  required?: boolean
}

/** One or more questions, asked one at a time. */
export type AgentQuestionPart = {
  type: "question"
  id: string
  questions: readonly AgentQuestion[]
}

/** Something the agent will only do after an OK. */
export type AgentConfirmationPart = {
  type: "confirmation"
  id: string
  title: string
  text?: string
  icon?: AgentPartIcon
  /** Each line as a label and its value; the total stands out. */
  details?: readonly { label: string; value: string; total?: boolean }[]
  confirm: string
  decline: string
}

export type AgentFile = {
  id: string
  name: string
  /** Such as "Photo · 1.2 MB". */
  detail: string
  kind: "photo" | "file"
  /** 0 to 100 while the file is being added. */
  progress?: number
}

export type AgentAttachmentsPart = {
  type: "attachments"
  files: readonly AgentFile[]
}

/** Something the agent read; with `link` it opens, without it is plain text. */
export type AgentSource = {
  id: string
  label: string
  icon?: AgentPartIcon
  link?: Pick<LinkProps, "to" | "params" | "search">
}

export type AgentSourcesPart = {
  type: "sources"
  title: string
  sources: readonly AgentSource[]
  open?: boolean
}

export type AgentErrorPart = {
  type: "error"
  id: string
  /**
   * What the picture says: something broke (the default, in red), it waits
   * for a date or a person, AI is off, or it is away for now.
   */
  look?: "stopped" | "waiting" | "off" | "unavailable"
  title: string
  detail?: string
  actions?: readonly { id: string; label: string }[]
}

export type AgentSuggestion = {
  id: string
  text: string
  icon?: AgentPartIcon
}

export type AgentSuggestionsPart = {
  type: "suggestions"
  suggestions: readonly AgentSuggestion[]
}

/** The person's answers by question name; a skipped question is left out. */
export type AgentAnswers = Readonly<Record<string, string>>

/**
 * What the person can do with the parts. A control shows only when its
 * handler is passed, so a chat never offers a button that does nothing.
 */
export type AgentPartHandlers = {
  onAnswer?: (partId: string, answers: AgentAnswers) => void
  onConfirm?: (partId: string, confirmed: boolean) => void
  onErrorAction?: (partId: string, actionId: string) => void
  onSuggestion?: (suggestion: AgentSuggestion) => void
  onDraftChange?: (partId: string, recordId: string, draft: string) => void
  /** A source's page has opened; a chat that covers the page closes. */
  onOpenPage?: () => void
}

/**
 * What the server saved as the agent's side before answers came from an AI:
 * always English, and it names an agent the shop may not have. Old chats
 * still hold it.
 */
const SAVED_FIXED_REPLY =
  "The Shop helper isn't connected yet. Your message is saved."

/** Each look-up's icon; one this app does not know yet gets its own words. */
const LOOKUP_ICONS = {
  sales_today: "reports",
  sales_by_day: "reports",
  who_owes: "customers",
  what_we_owe: "supplier",
  low_stock: "stock",
  other: "file",
} as const satisfies Record<string, AgentPartIcon>

/** One look-up as a step, such as "Looked at today's sales". */
export function lookupStep(
  id: string,
  name: string,
  t: Translate,
  running = false
): AgentTraceStep {
  const known = (
    Object.hasOwn(LOOKUP_ICONS, name) ? name : "other"
  ) as keyof typeof LOOKUP_ICONS
  return {
    id,
    title: t(`agents.lookup.${running ? "running" : "done"}.${known}`),
    icon: LOOKUP_ICONS[known],
    ...(running ? { state: "running" as const } : {}),
  }
}

/** What an answer looked up, folded under one line. */
const lookedUp = (
  steps: readonly AgentTraceStep[],
  t: Translate
): AgentTracePart[] =>
  steps.length > 0
    ? [{ type: "trace", summary: t("agents.answer.looked"), steps }]
    : []

/**
 * An answer while it is written: each look-up as it happens, then the words.
 * It ends in the same parts `messageParts` makes of the saved answer.
 */
export function liveParts(
  live: LiveAnswer | null,
  t: Translate
): readonly AgentPart[] {
  const steps = (live?.lookups ?? []).map(({ id, name, running }) =>
    lookupStep(id, name, t, running && !live?.text)
  )
  if (live?.text)
    return [
      ...lookedUp(steps, t),
      { type: "text", text: live.text, streaming: true },
    ]
  const busy = steps.some(({ state }) => state === "running")
  return [
    {
      type: "trace",
      steps: busy
        ? steps
        : [
            ...steps,
            {
              id: "working",
              title: t("agents.answer.working"),
              state: "running",
            },
          ],
    },
  ]
}

/**
 * A saved message: what it looked up, closed, then its text as it was
 * written. Only the old fixed reply is shown in the person's language.
 */
export function messageParts(
  message: AgentMessage,
  t: Translate
): readonly AgentPart[] {
  const assistant = message.role === "assistant"
  const lookups = assistant ? [...new Set(message.lookups ?? [])] : []
  return [
    ...lookedUp(
      lookups.map((name) => lookupStep(name, name, t)),
      t
    ),
    {
      type: "text",
      text:
        assistant && message.text === SAVED_FIXED_REPLY
          ? t("agents.chat.fixedReply")
          : message.text,
    },
  ]
}
