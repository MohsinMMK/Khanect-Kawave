import type { ReactElement } from "react"
import {
  Alert02Icon,
  Clock01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { cn } from "@/lib/utils"

export type ChatDeliveryIndicatorProps = {
  status: "sending" | "sent" | "failed"
  label: string
}

const ICONS = {
  sending: Clock01Icon,
  sent: Tick02Icon,
  failed: Alert02Icon,
} as const

/**
 * From coss UI's chat (`@coss/chat`). Changed: Hugeicons, the label is shown
 * as words beside the icon rather than only in a tooltip, and the delivered
 * and read ticks are left out: an agent does not read receipts.
 */
export function ChatDeliveryIndicator({
  status,
  label,
}: ChatDeliveryIndicatorProps): ReactElement {
  return (
    <span
      data-slot="chat-delivery-indicator"
      data-status={status}
      className={cn(
        "inline-flex items-center gap-1",
        status === "failed" && "text-destructive-foreground"
      )}
    >
      <HugeiconsIcon
        icon={ICONS[status]}
        aria-hidden="true"
        className="size-3.5"
      />
      {label}
    </span>
  )
}
