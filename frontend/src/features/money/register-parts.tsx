import { StatusDot } from "@/components/register-cells"
import type { RegisterRecordStatus } from "@/lib/api-registers"
import { recordStatusLabel } from "./register-state"

/**
 * The record status dot, shared by the Payments, Expenses and Trade-ins
 * registers (state and words live in `register-state.ts`; their List is
 * `RegisterRecords`).
 */

/** Saved or Cancelled, as a dot and a word. */
export function RecordStatusDot({ status }: { status: RegisterRecordStatus }) {
  return (
    <StatusDot tone={status === "cancelled" ? "destructive" : "success"}>
      {recordStatusLabel(status)}
    </StatusDot>
  )
}
