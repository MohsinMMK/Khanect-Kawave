import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import type { ComponentProps, ReactNode, RefObject } from "react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverPopup } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/*
 * Edit property, like Notion's: a panel that opens where the column's
 * menu was (its header, or the property's label on a record) instead of a
 * dialog. Its parts read like the menu's rows, so the two feel one thing:
 * a header with Back and Close, rows that open a step, labels over a
 * group, a line between groups.
 */

/** The panel's popover, at the header or label the menu opened from. */
export function DatabasePanelPopover({
  anchor,
  open,
  label,
  onClose,
  children,
}: {
  anchor: RefObject<HTMLElement | null>
  open: boolean
  /** The panel's name for screen readers, such as "Edit property". */
  label: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <PopoverPopup
        anchor={anchor}
        align="start"
        variant="compact-menu"
        aria-label={label}
        className="w-72"
      >
        {children}
      </PopoverPopup>
    </Popover>
  )
}

/** The panel's title, with Back to the step before and Close. */
export function PanelHeader({
  title,
  onBack,
  onClose,
}: {
  title: string
  onBack?: () => void
  onClose: () => void
}) {
  return (
    <div className="flex items-center gap-1 ps-1 pb-1">
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Back"
          onClick={onBack}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            aria-hidden="true"
            className="rtl:-scale-x-100"
          />
        </Button>
      ) : null}
      <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
        {title}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Close"
        onClick={onClose}
      >
        <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
      </Button>
    </div>
  )
}

/**
 * A row like a menu item: an icon, words, and on the end the current
 * choice and a chevron when it opens a step.
 */
export function PanelRow({
  icon,
  children,
  value,
  step,
  selected,
  destructive,
  className,
  ...props
}: Omit<ComponentProps<"button">, "value"> & {
  icon?: IconSvgElement
  /** The current choice, muted before the chevron. */
  value?: ReactNode
  /** Opens a step of the panel: shows the chevron. */
  step?: boolean
  /** The chosen one of a list: marked for screen readers too. */
  selected?: boolean
  destructive?: boolean
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1 text-start text-sm text-foreground outline-none select-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-64 max-md:min-h-9 md:min-h-7 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        selected && "bg-accent/60",
        destructive && "text-destructive-foreground",
        className
      )}
      {...props}
    >
      {icon ? (
        <HugeiconsIcon
          icon={icon}
          aria-hidden="true"
          className="-mx-0.5 opacity-80"
        />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {value !== undefined ? (
        <span className="ms-auto flex max-w-36 min-w-0 items-center gap-1.5 truncate ps-3 text-muted-foreground">
          {value}
        </span>
      ) : null}
      {step ? (
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          aria-hidden="true"
          className="-me-1 text-muted-foreground rtl:-scale-x-100"
        />
      ) : null}
    </button>
  )
}

/**
 * A choice's row, the trigger for its own small menu: the chip, then the
 * more mark that shows on hover, focus or while its menu is open.
 */
export function PanelChoiceButton({
  className,
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "group/choice flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1 text-start outline-none hover:bg-accent focus-visible:bg-accent data-popup-open:bg-accent max-md:min-h-9 md:min-h-7",
        className
      )}
      {...props}
    />
  )
}

/** A group's label, as the menu's labels read. */
export function PanelLabel({
  children,
  action,
}: {
  children: ReactNode
  /** A small button on the label's end, such as Add an option. */
  action?: ReactNode
}) {
  return (
    <div className="flex min-h-7 items-center gap-1 ps-2">
      <span className="flex-1 truncate text-xs font-medium text-muted-foreground">
        {children}
      </span>
      {action}
    </div>
  )
}

/** A line between groups, as the menu's separators. */
export function PanelSeparator() {
  return <div role="separator" className="mx-2 my-1 h-px bg-border" />
}

/** What went wrong, under the row that did it. */
export function PanelProblem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="px-2 py-1 text-sm text-destructive-foreground">
      {children}
    </p>
  )
}
