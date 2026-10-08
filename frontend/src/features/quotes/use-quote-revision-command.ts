import {
  approveStaffQuote,
  issueQuoteRevision,
  reviseQuote,
  sendQuote,
  type QuoteIssue,
  type QuoteRevisionCommand,
  type QuoteSend,
} from "@/lib/quote-approval"
import { useRetainedCommand } from "@/lib/use-retained-command"

export type QuoteCommandAction = "issue" | "send" | "accept" | "revise"

export type QuoteOperation =
  | { kind: "issue"; body: QuoteIssue }
  | { kind: "accept" | "revise"; body: QuoteRevisionCommand }
  | { kind: "send"; revision: string; body: QuoteSend }

/**
 * Detailed quotation commands (issue, send, accept, revise). An ambiguous
 * failure retains the exact reviewed command for an identical retry; a 409
 * requires an explicit reload and review before another command.
 */
export function useQuoteRevisionCommand(workId: string) {
  return useRetainedCommand(async (operation: QuoteOperation) => {
    if (operation.kind === "issue")
      return issueQuoteRevision(workId, operation.body)
    if (operation.kind === "send")
      return sendQuote(workId, operation.revision, operation.body)
    return operation.kind === "accept"
      ? approveStaffQuote(workId, operation.body)
      : reviseQuote(workId, operation.body)
  })
}

export type QuoteRevisionCommandState = ReturnType<
  typeof useQuoteRevisionCommand
>
