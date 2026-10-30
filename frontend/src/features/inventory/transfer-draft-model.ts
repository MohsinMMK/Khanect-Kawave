import { newIdempotencyKey } from "@/lib/idempotency"
import { isQuantityString, quantityPositive } from "@/lib/money"
import type { createTransfer } from "@/lib/api"

/** The New transfer sheet's request, exactly as `createTransfer` takes it. */
export type CreateTransferCommand = Parameters<typeof createTransfer>[0]

/** One editable line of New transfer; `local_id` keys the row only. */
export type TransferDraftLine = {
  local_id: string
  variant_id: string
  device_id: string
  quantity: string
}

let nextLineId = 0

export function emptyTransferLine(): TransferDraftLine {
  nextLineId += 1
  return {
    local_id: `transfer-line-${nextLineId}`,
    variant_id: "",
    device_id: "",
    quantity: "",
  }
}

/** A line the person has started; untouched lines are left out of the save. */
export function isTouchedTransferLine(line: TransferDraftLine) {
  return (
    line.variant_id.trim() !== "" ||
    line.device_id.trim() !== "" ||
    line.quantity.trim() !== ""
  )
}

type TransferDraft = {
  sourceId: string
  destId: string
  note: string
  lines: readonly TransferDraftLine[]
}

type TransferDraftProblems = {
  sourceId?: string
  destId?: string
  /** No line has been started. */
  lines?: string
  /** A problem per started line, keyed by `local_id`. */
  byLine: Map<string, string>
}

function positiveQuantity(value: string) {
  return isQuantityString(value) && quantityPositive(value.trim())
}

/** What blocks the save, field by field; empty when the draft can be saved. */
export function transferDraftProblems(
  draft: TransferDraft
): TransferDraftProblems {
  const problems: TransferDraftProblems = { byLine: new Map() }
  if (!draft.sourceId) problems.sourceId = "Choose where the stock moves from."
  if (!draft.destId) problems.destId = "Choose where the stock moves to."
  else if (draft.destId === draft.sourceId)
    problems.destId = "Choose a different location."
  const started = draft.lines.filter(isTouchedTransferLine)
  if (started.length === 0) problems.lines = "Add at least one item."
  for (const line of started) {
    if (!line.variant_id.trim()) {
      problems.byLine.set(line.local_id, "Choose the item.")
    } else if (!positiveQuantity(line.quantity)) {
      problems.byLine.set(line.local_id, "Enter a quantity above 0.")
    }
  }
  return problems
}

export function hasTransferDraftProblems(problems: TransferDraftProblems) {
  return Boolean(
    problems.sourceId ||
    problems.destId ||
    problems.lines ||
    problems.byLine.size > 0
  )
}

/** The create request for a checked draft, with a fresh idempotency key. */
export function buildTransferCommand(
  draft: TransferDraft
): CreateTransferCommand {
  return {
    source_location_id: draft.sourceId,
    dest_location_id: draft.destId,
    note: draft.note.trim() || undefined,
    idempotency_key: newIdempotencyKey("tr"),
    lines: draft.lines.filter(isTouchedTransferLine).map((line) => ({
      variant_id: line.variant_id.trim(),
      device_id: line.device_id.trim() || undefined,
      quantity: line.quantity.trim(),
    })),
  }
}
