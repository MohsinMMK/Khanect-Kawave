import type { ReactElement } from "react"

import { cn } from "@/lib/utils"

import { ChatBubble, type ChatBubbleProps } from "./chat-bubble"

export type ChatMessageBubbleProps = Omit<
  ChatBubbleProps,
  "align" | "variant" | "grouped" | "render"
> & {
  side: "incoming" | "outgoing"
  firstInGroup?: boolean
  animateEntrance?: boolean
}

/**
 * From coss UI's chat (`@coss/chat`). Changed: the spring entrance from the
 * motion library is one short settle with the app's motion tokens, and the
 * "jump to this message" highlight is left out.
 */
export function ChatMessageBubble({
  side,
  firstInGroup = true,
  animateEntrance = false,
  className,
  ...props
}: ChatMessageBubbleProps): ReactElement {
  return (
    <ChatBubble
      align={side === "outgoing" ? "end" : "start"}
      variant={side === "outgoing" ? "default" : "muted"}
      grouped={!firstInGroup}
      data-slot="chat-message-bubble"
      className={cn(
        animateEntrance &&
          "transition duration-(--duration-quick) ease-(--ease-enter) motion-reduce:transition-none starting:translate-y-1 starting:opacity-0",
        className
      )}
      {...props}
    />
  )
}
