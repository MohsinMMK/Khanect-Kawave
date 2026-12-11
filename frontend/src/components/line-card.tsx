import type { ComponentProps, ReactNode, Ref } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  ArrowUp01Icon,
  Delete02Icon,
} from "@hugeicons/core-free-icons"
import { cn } from "cn"

/**
 * One line of a sale or bill as a card that opens in place (owner direction,
 * 11 Dec 2026): closed it is a picture tile, a name, an amount and one muted
 * line; open it sits on a muted surface and shows its rows, each 44px tall
 * (48px on a phone) between hairlines. Every business uses these pieces; they
 * know nothing about items, rooms or devices. Sizes live here so a feature
 * never sets its own touch heights.
 */

export function LineCardList({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <ul aria-label={label} className="flex flex-col gap-1">
      {children}
    </ul>
  )
}

export function LineCard({
  open,
  children,
}: {
  open: boolean
  children: ReactNode
}) {
  return (
    <li
      data-slot="line-card"
      data-open={open}
      className={cn(
        "min-w-0 px-3.5 py-2",
        open && "rounded-2xl bg-muted pt-3.5 pb-1"
      )}
    >
      {children}
    </li>
  )
}

/** The 44px picture tile; the badge sits on its top-end corner. */
export function LineCardTile({
  badge,
  children,
}: {
  badge?: string | null
  children: ReactNode
}) {
  return (
    <span
      data-slot="line-card-tile"
      className="relative flex size-11 shrink-0 text-foreground"
    >
      <span className="flex size-full items-center justify-center overflow-hidden rounded-xl bg-muted in-data-[open=true]:bg-foreground/8">
        {children}
      </span>
      {badge ? (
        <span
          aria-hidden="true"
          className="absolute -end-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-medium text-background tabular-nums"
        >
          {badge}
        </span>
      ) : null}
    </span>
  )
}

/** What a line shows: its picture, name, amount and one muted line. */
export function LineCardSummary({
  tile,
  name,
  amount,
  status,
  details,
}: {
  tile: ReactNode
  name: string
  amount: string
  /** A status dot and word before the details. */
  status?: { tone: "warning" | "success"; text: string }
  details: string
}) {
  return (
    <>
      {tile}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 text-sm font-medium break-words">
            {name}
          </span>
          <span className="shrink-0 text-sm font-medium whitespace-nowrap tabular-nums">
            {amount}
          </span>
        </span>
        {status || details ? (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {status ? (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    status.tone === "warning" ? "bg-warning" : "bg-success"
                  )}
                />
                <span className="shrink-0">{status.text}</span>
              </>
            ) : null}
            {details ? (
              <span className="min-w-0 truncate">
                {status ? "· " : ""}
                {details}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </>
  )
}

/** A line that is only read, on a bill: the same picture and words, no card. */
export function LineCardStatic({ children }: { children: ReactNode }) {
  return (
    <li
      data-slot="line-card"
      className="flex min-w-0 items-center gap-3.5 py-2"
    >
      {children}
    </li>
  )
}

/**
 * The top row, one button that opens and closes the card. `name` is its
 * spoken name; the visible name, amount and muted line follow the pictures.
 */
export function LineCardTop({
  ref,
  id,
  tile,
  name,
  amount,
  status,
  details,
  open,
  controls,
  spokenName,
  onToggle,
}: {
  ref?: Ref<HTMLButtonElement>
  id?: string
  tile: ReactNode
  name: string
  amount: string
  /** A status dot and word before the details. */
  status?: { tone: "warning" | "success"; text: string }
  details: string
  open: boolean
  controls: string
  spokenName: string
  onToggle: () => void
}) {
  return (
    <button
      ref={ref}
      id={id}
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={spokenName}
      onClick={onToggle}
      className="flex w-full min-w-0 items-center gap-3.5 rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <LineCardSummary
        tile={tile}
        name={name}
        amount={amount}
        status={status}
        details={details}
      />
    </button>
  )
}

/** Messages under the top row (saving, alerts, confirm), in line with its text. */
export function LineCardAside({ children }: { children: ReactNode }) {
  return <div className="ps-14.5">{children}</div>
}

/**
 * The rows of an open card. The caller keeps this mounted and sets `hidden`
 * while the card is closed, so a field's pending save is never lost.
 */
export function LineCardPanel({
  id,
  hidden,
  children,
}: {
  id: string
  hidden: boolean
  children: ReactNode
}) {
  return (
    <div id={id} hidden={hidden} className="mt-3">
      {children}
    </div>
  )
}

const rowClassName =
  "flex min-h-12 w-full min-w-0 items-center gap-3 border-t border-border text-sm md:min-h-11"

function RowLabel({
  icon,
  label,
  hint,
}: {
  icon: IconSvgElement
  label: string
  hint?: string
}) {
  return (
    <span className="flex min-w-0 shrink-0 items-center gap-2.5 text-muted-foreground">
      <HugeiconsIcon
        icon={icon}
        size={16}
        strokeWidth={1.6}
        aria-hidden="true"
        className="shrink-0"
      />
      <span className="flex flex-col">
        <span>{label}</span>
        {hint ? <span className="text-xs">{hint}</span> : null}
      </span>
    </span>
  )
}

/**
 * A row with a muted icon and label at the start and its value at the end.
 * `field` pulls a text field's own padding out so its text lines up with
 * the plain values of the rows around it.
 */
export function LineCardRow({
  icon,
  label,
  hint,
  field = false,
  children,
}: {
  icon: IconSvgElement
  label: string
  hint?: string
  field?: boolean
  children: ReactNode
}) {
  return (
    <div data-slot="line-card-row" className={rowClassName}>
      <RowLabel icon={icon} label={label} hint={hint} />
      <div
        data-slot="property-value"
        className={cn(
          "ms-auto flex min-w-0 items-center justify-end gap-1 font-medium",
          field && "-me-[calc(--spacing(3)-1px)]"
        )}
      >
        {children}
      </div>
    </div>
  )
}

/** A row that opens something: its value, then a chevron. */
export function LineCardActionRow({
  icon,
  label,
  value,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children" | "value"> & {
  icon: IconSvgElement
  label: string
  value: ReactNode
}) {
  return (
    <button
      type="button"
      data-slot="line-card-row"
      className={cn(
        rowClassName,
        "outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64",
        className
      )}
      {...props}
    >
      <RowLabel icon={icon} label={label} />
      <span className="ms-auto flex min-w-0 items-center justify-end gap-1.5 font-medium">
        <span className="min-w-0 truncate">{value}</span>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          size={14}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground rtl:-scale-x-100"
        />
      </span>
    </button>
  )
}

/** The last row: Remove at the start, an up chevron that closes the card at the end. */
export function LineCardActionBar({
  removeLabel,
  closeLabel,
  disabled,
  onRemove,
  onClose,
}: {
  removeLabel: string
  closeLabel: string
  disabled?: boolean
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <div
      data-slot="line-card-row"
      className="flex min-h-12 items-center justify-between gap-3 border-t border-border md:min-h-11"
    >
      <button
        type="button"
        aria-label={removeLabel}
        disabled={disabled}
        onClick={onRemove}
        className="flex min-h-9 items-center gap-2.5 rounded-lg text-sm font-medium text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64"
      >
        <HugeiconsIcon icon={Delete02Icon} size={16} aria-hidden="true" />
        Remove
      </button>
      <button
        type="button"
        aria-label={closeLabel}
        onClick={onClose}
        className="-me-2 flex size-9 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <HugeiconsIcon icon={ArrowUp01Icon} size={14} aria-hidden="true" />
      </button>
    </div>
  )
}

/** Small muted sentences at the foot of an open card (a pack conversion). */
export function LineCardNotes({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t border-border py-2 text-xs text-muted-foreground">
      {children}
    </div>
  )
}
