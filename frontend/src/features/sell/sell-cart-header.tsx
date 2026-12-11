import { useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PrinterIcon,
} from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover"
import { SectionTitle } from "@/components/workspace-heading"

/** What the sale is called, and its order and customer choices. */
export type SellOrderTitle = {
  title: string
  subtitle: string
  /** What the title's popover holds. */
  options: ReactNode
  /** The sale is saving: the title waits. An open popover stays open. */
  optionsDisabled: boolean
}

/**
 * The sale's name with a chevron, one button that opens the order and
 * customer choices, and a muted line under it. The cart and the checkout's
 * bill both open with it.
 */
export function SellOrderHeading({
  title,
  subtitle,
  options,
  optionsDisabled,
}: SellOrderTitle) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <SectionTitle id="sale-cart-heading" className="min-w-0">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="cart-title"
                aria-label={`Change ${title}`}
                aria-haspopup="dialog"
                disabled={optionsDisabled}
              />
            }
          >
            <span className="min-w-0 truncate">{title}</span>
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
          </PopoverTrigger>
          <PopoverPopup
            align="start"
            className="w-80 max-w-[calc(100vw-1rem)]"
            aria-label="Order and customer"
          >
            {options}
          </PopoverPopup>
        </Popover>
      </SectionTitle>
      {subtitle ? (
        <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
      ) : null}
    </div>
  )
}

/**
 * The cart's header, no box: the sale's name and choices, and a ⋯ menu with
 * Reprint ticket and Discard (owner direction, 11 Dec 2026).
 */
export function SellCartHeader({
  canReprint,
  onReprint,
  onDiscard,
  discardDisabled,
  ...orderTitle
}: SellOrderTitle & {
  /** The order already went to the kitchen. */
  canReprint: boolean
  onReprint: () => void
  onDiscard: () => void
  discardDisabled: boolean
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-2 ps-1">
      <SellOrderHeading {...orderTitle} />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-header"
              aria-label="Cart actions"
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {canReprint ? (
              <DropdownMenuItem onClick={() => onReprint()}>
                <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
                Reprint ticket
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              variant="destructive"
              disabled={discardDisabled}
              onClick={() => onDiscard()}
            >
              <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
              Discard
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
