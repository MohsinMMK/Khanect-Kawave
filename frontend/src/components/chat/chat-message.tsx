import type { ReactElement, ReactNode } from "react"
import { cn } from "@/lib/utils"
import {
  ChatMessageBubble,
  type ChatMessageBubbleProps,
} from "./chat-message-bubble"
import {
  ChatMessageAvatar,
  ChatMessageContent,
  ChatMessageFooter,
  ChatMessageHeader,
  ChatMessageLayout,
  type ChatMessageLayoutProps,
} from "./chat-message-layout"
import { ChatMessageText } from "./chat-message-text"

type ChatMessageAnimationProps = Pick<ChatMessageBubbleProps, "animateEntrance">

export type ChatMessageProps = Omit<
  ChatMessageLayoutProps,
  "align" | "children"
> &
  ChatMessageAnimationProps & {
    side: "incoming" | "outgoing"
    author?: ReactNode
    avatar?: ReactNode
    grouped?: boolean
    children: ReactNode
    actions?: ReactNode
    footer?: ReactNode
    bubble?: boolean
    bubbleProps?: Omit<
      ChatMessageBubbleProps,
      "side" | "firstInGroup" | "children" | keyof ChatMessageAnimationProps
    >
  }

/**
 * From coss UI's chat (`@coss/chat`): one message, own at the end side.
 * Changed: reactions and the lifted (menu open) state are left out.
 */
export function ChatMessage({
  side,
  author,
  avatar,
  grouped = false,
  children,
  actions,
  footer,
  bubble = true,
  bubbleProps,
  animateEntrance,
  ...props
}: ChatMessageProps): ReactElement {
  const own = side === "outgoing"
  return (
    <ChatMessageLayout align={own ? "end" : "start"} {...props}>
      {!own && !grouped && author && (
        <ChatMessageHeader>{author}</ChatMessageHeader>
      )}
      {!own && avatar && (
        <ChatMessageAvatar>{!grouped && avatar}</ChatMessageAvatar>
      )}
      <ChatMessageContent>
        {bubble ? (
          <div
            className={cn(
              "flex w-full min-w-0 items-center gap-2",
              own && "flex-row-reverse"
            )}
          >
            <div className="relative max-w-[83%] min-w-0 shrink">
              <ChatMessageBubble
                {...bubbleProps}
                side={side}
                firstInGroup={!grouped}
                animateEntrance={animateEntrance}
              >
                {typeof children === "string" ? (
                  <ChatMessageText text={children} />
                ) : (
                  children
                )}
              </ChatMessageBubble>
            </div>
            {actions}
          </div>
        ) : (
          children
        )}
        {footer && <ChatMessageFooter>{footer}</ChatMessageFooter>}
      </ChatMessageContent>
    </ChatMessageLayout>
  )
}
