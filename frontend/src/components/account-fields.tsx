import { useState, type ComponentProps, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  HelpCircleIcon,
  ViewIcon,
  ViewOffIcon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** Inline help uses a quiet 24px glyph button with a 44px hit area. */
export function AccountHelp({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <TooltipProvider delay={200}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          closeOnClick={false}
          render={
            <Button
              type="button"
              variant="field-help"
              size="icon-xs"
              aria-label={label}
              onClick={() => setOpen(true)}
            />
          }
        >
          <HugeiconsIcon icon={HelpCircleIcon} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent role="tooltip" side="bottom" align="start">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function AccountPasswordInput({
  visible,
  onVisibilityChange,
  fieldSize = "default",
  ...props
}: Omit<ComponentProps<typeof InputGroupInput>, "type"> & {
  visible: boolean
  onVisibilityChange: (visible: boolean) => void
  fieldSize?: "default" | "lg"
}) {
  return (
    <InputGroup fieldSize={fieldSize}>
      <InputGroupInput {...props} type={visible ? "text" : "password"} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-controls={props.id}
          aria-pressed={visible}
          onClick={() => onVisibilityChange(!visible)}
        >
          <HugeiconsIcon
            icon={visible ? ViewOffIcon : ViewIcon}
            aria-hidden="true"
          />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}
