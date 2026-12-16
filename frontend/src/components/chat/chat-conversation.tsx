import type { ComponentProps, ReactElement, ReactNode } from "react"
import { cn } from "@/lib/utils"
import { ScrollAreaPrimitive, ScrollBar } from "@/components/ui/scroll-area"
import { ChatJumpToLatestButton } from "./chat-jump-to-latest-button"
import type { ChatScrollController } from "./hooks/use-chat-scroll"

export type ChatConversationProps = ComponentProps<"div"> & {
  scroll: ChatScrollController
  label: string
  jumpLabel: ReactNode
  contentClassName?: string
  /** "off" when the caller announces arrivals itself, e.g. so paged-in history isn't read out. */
  live?: "polite" | "off"
}

/**
 * From coss UI's chat (`@coss/chat`). Changed: the fades take the surface the
 * chat lies on (`--chat-surface`, the page by default) instead of the popover
 * colour, and an inactive chat and an overlay are left out.
 */
export function ChatConversation({
  scroll,
  label,
  jumpLabel,
  contentClassName,
  children,
  live,
  className,
  ...props
}: ChatConversationProps): ReactElement {
  return (
    <div
      data-slot="chat-conversation"
      className={cn("relative isolate flex min-h-0 flex-1 flex-col", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Root className="size-full min-h-0 touch-auto before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:z-10 before:h-6 before:bg-linear-to-b before:from-(--chat-surface,var(--background)) before:to-transparent before:opacity-0 before:content-[''] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:z-10 after:h-6 after:bg-linear-to-t after:from-(--chat-surface,var(--background)) after:to-transparent after:opacity-0 after:content-[''] data-overflow-y-end:after:opacity-100 data-overflow-y-start:before:opacity-100">
        <ScrollAreaPrimitive.Viewport
          ref={scroll.viewportRef}
          role="log"
          aria-label={label}
          aria-live={live}
          aria-relevant="additions text"
          data-slot="scroll-area-viewport"
          className="h-full transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-has-overflow-x:overscroll-x-contain data-has-overflow-y:overscroll-y-contain"
          onScroll={scroll.onScroll}
        >
          <ScrollAreaPrimitive.Content
            data-slot="scroll-area-content"
            className={cn("min-w-0! px-4 pb-4", contentClassName)}
          >
            {children}
          </ScrollAreaPrimitive.Content>
        </ScrollAreaPrimitive.Viewport>
        <ScrollBar orientation="vertical" />
        <ScrollBar orientation="horizontal" />
        <ScrollAreaPrimitive.Corner data-slot="scroll-area-corner" />
      </ScrollAreaPrimitive.Root>
      {scroll.showJump && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center">
          <ChatJumpToLatestButton onClick={scroll.scrollToLatest}>
            {jumpLabel}
          </ChatJumpToLatestButton>
        </div>
      )}
    </div>
  )
}
