import type { ComponentProps } from "react"
import { cn } from "cn"

/**
 * What a person wrote in a chat (Agents): a muted bubble at the end side,
 * wrapping its lines and keeping the writer's line breaks. The other side of
 * a chat is plain text beside its mark, so only this side has a shape.
 */
export function MessageBubble({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="message-bubble"
      dir="auto"
      className={cn(
        "max-w-[85%] rounded-2xl bg-muted px-3 py-2 text-sm break-words whitespace-pre-wrap",
        className
      )}
      {...props}
    />
  )
}
