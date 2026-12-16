import type { ReactElement } from "react"

import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

import {
  ChatMessageAvatar,
  ChatMessageContent,
  ChatMessageLayout,
} from "./chat-message-layout"

const LOADING_ROWS = [
  { id: "first", side: "outgoing" },
  { id: "second", side: "incoming" },
  { id: "third", side: "outgoing" },
  { id: "fourth", side: "incoming" },
] as const

/**
 * From coss UI's chat (`@coss/chat`). Changed: a chat with an agent starts
 * with the person, the agent has no name line, and the empty state and
 * status bar are left out (the app has its own).
 */
export function ChatLoadingState({ label }: { label: string }): ReactElement {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-6 py-4">
      <span className="sr-only">{label}</span>
      {LOADING_ROWS.map(({ side, id }) => (
        <ChatMessageLayout
          key={id}
          align={side === "outgoing" ? "end" : "start"}
          aria-hidden="true"
        >
          {side === "incoming" && (
            <ChatMessageAvatar>
              <Skeleton className="size-6" />
            </ChatMessageAvatar>
          )}
          <ChatMessageContent>
            <Skeleton
              className={cn(
                "h-10 max-w-full",
                side === "incoming" ? "w-64" : "w-48"
              )}
            />
          </ChatMessageContent>
        </ChatMessageLayout>
      ))}
    </div>
  )
}
