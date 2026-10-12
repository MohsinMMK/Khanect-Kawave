import { useState, type ReactNode } from "react"
import { CircleQuestionMarkIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"
import { Kbd } from "@/components/ui/kbd"

import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

export type HelpPopperItem = {
  icon?: ReactNode
  label: string
  shortcut?: ReactNode
  onSelect: () => void
}

export type HelpPopperProps = {
  items: HelpPopperItem[]
  align?: "start" | "center" | "end"
  className?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function HelpPopper({
  items,
  align = "end",
  className,
  open: controlledOpen,
  onOpenChange,
}: HelpPopperProps) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = onOpenChange ?? setInternalOpen

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Help and shortcuts"
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-xl text-sidebar-foreground outline-hidden transition-colors group-data-[collapsible=icon]:size-8 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              open && "bg-sidebar-accent text-sidebar-accent-foreground",
              className
            )}
          />
        }
      >
        <HugeiconsIcon
          icon={CircleQuestionMarkIcon}
          strokeWidth={2}
          className="size-4"
          aria-hidden="true"
        />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align={align}
        sideOffset={10}
        className="w-60 gap-1 rounded-3xl p-1.5"
      >
        <PopoverTitle className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
          Help & shortcuts
        </PopoverTitle>
        {items.map((item) => (
          <button
            type="button"
            key={item.label}
            onClick={() => {
              setOpen(false)
              item.onSelect()
            }}
            className="flex min-h-9 w-full items-center gap-2 rounded-2xl px-2.5 text-start text-sm font-medium outline-hidden transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
          >
            {item.icon ? (
              <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
                {item.icon}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.shortcut ? <Kbd>{item.shortcut}</Kbd> : null}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
