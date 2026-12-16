import { StopIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactElement } from "react"
import { Button, type ButtonProps } from "@/components/ui/button"

export type ChatStopButtonProps = Omit<
  ButtonProps,
  "children" | "size" | "variant" | "className"
> & {
  /** The button's spoken name. */
  label: string
}

/**
 * Stops an answer while it is being written, in Send's place. It is the
 * text colour, not the theme colour: stopping is never the page's one action.
 */
export function ChatStopButton({
  label,
  ...props
}: ChatStopButtonProps): ReactElement {
  return (
    <Button
      type="button"
      size="icon-sm"
      data-slot="chat-stop"
      aria-label={label}
      // oxlint-disable-next-line shadcn/no-restyle -- the approved picture draws Stop as a dark square; no other control in the app is one.
      className="border-transparent bg-foreground text-background shadow-none hover:bg-foreground/90"
      {...props}
    >
      <HugeiconsIcon icon={StopIcon} aria-hidden="true" />
    </Button>
  )
}
