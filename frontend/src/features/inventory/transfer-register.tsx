import { StatusDot, type StatusTone } from "@/components/register-cells"
import { transferStatusLabel } from "./transfer-register-model"

/**
 * The Transfers register's status dot. Its views, sort and column ids live
 * in transfer-register-model.ts and its columns in
 * transfer-register-columns.tsx. The transfer's drawer and full page live
 * in transfer-sheet.tsx; its send, receive, return and loss actions stay in
 * transfers-workspace.tsx because they share the page's posting guard.
 */

const TRANSFER_STATUS_TONES: Record<string, StatusTone> = {
  draft: "muted",
  dispatched: "primary",
  partially_received: "warning",
  received: "success",
  closed: "success",
  cancelled: "muted",
}

/** A transfer's status as a register dot. */
export function TransferStatus({ status }: { status: string }) {
  return (
    <StatusDot tone={TRANSFER_STATUS_TONES[status] ?? "muted"}>
      {transferStatusLabel(status)}
    </StatusDot>
  )
}
