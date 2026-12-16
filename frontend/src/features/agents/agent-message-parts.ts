import type { LinkProps } from "@tanstack/react-router"

import type { AgentMessage } from "./agents-api"

/**
 * What an agent's message is made of. Every part is plain data: the words are
 * already written in the reader's language, and nothing in it is HTML or a
 * function, so a saved answer can hold the same parts one day. A saved message
 * is one text part today (`messageParts`).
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
 * What the server saves as the agent's side until an AI is connected
 * (`ASSISTANT_REPLY`, `backend/src/domain/agents.rs`): always English, and it
 * names an agent the shop may not have.
 */
const SAVED_FIXED_REPLY =
  "The Shop helper isn't connected yet. Your message is saved."

/**
 * A saved message is one text part: its text, as it was written. Only the
 * server's fixed reply is shown in the person's language instead.
 */
export function messageParts(
  message: AgentMessage,
  fixedReply: string
): readonly AgentPart[] {
  const isFixedReply =
    message.role === "assistant" && message.text === SAVED_FIXED_REPLY
  return [{ type: "text", text: isFixedReply ? fixedReply : message.text }]
}
