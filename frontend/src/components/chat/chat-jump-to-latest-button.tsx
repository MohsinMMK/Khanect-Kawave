import { ArrowDown02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactElement, ReactNode } from "react"
import { Button, type ButtonProps } from "@/components/ui/button"

export type ChatJumpToLatestButtonProps = Omit<
  ButtonProps,
  "children" | "size" | "variant" | "className"
> & {
  children: ReactNode
}

/** From coss UI's chat (`@coss/chat`). Changed: Hugeicons arrow. */
export function ChatJumpToLatestButton({
  children,
  ...props
}: ChatJumpToLatestButtonProps): ReactElement {
  return (
    <div
      data-slot="chat-jump-to-latest"
      className="rounded-full bg-popover/90 backdrop-blur-xs"
    >
      <Button
        variant="outline"
        size="xs"
        // oxlint-disable-next-line shadcn/no-restyle -- coss's own chat draws this one control as a pill over the messages, like the day pill.
        className="pointer-events-auto rounded-full before:rounded-full"
        {...props}
      >
        <HugeiconsIcon icon={ArrowDown02Icon} aria-hidden="true" />
        {children}
      </Button>
    </div>
  )
}
