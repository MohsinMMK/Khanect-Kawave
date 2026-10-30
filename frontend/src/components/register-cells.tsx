import type { MouseEvent, ReactNode } from "react"

import { Button } from "@/components/ui/button"
import type { StatusTone } from "@/lib/status-tones"
import { cn } from "@/lib/utils"

/**
 * Register cell contents shared by every `RecordsTable` register, from the
 * Customers list: one-line text, a contact with "+N", and a status as a dot
 * and a word (registers show no status chips), and the record-name link.
 */

/**
 * The record's name, which opens the record. A long name truncates; the
 * hover text defaults to the name (`null` for none).
 */
export function RecordLinkCell({
  label,
  accessibleLabel,
  title = label,
  disabled,
  stopPropagation = false,
  onOpen,
}: {
  label: string
  accessibleLabel: string | undefined
  title?: string | null
  disabled?: boolean
  /** Set when the row also opens the record, so one click opens it once. */
  stopPropagation?: boolean
  onOpen: () => void
}) {
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (stopPropagation) event.stopPropagation()
    onOpen()
  }
  return (
    <Button
      type="button"
      variant="link"
      size="text-link"
      className="max-w-full min-w-0 shrink whitespace-nowrap"
      aria-label={accessibleLabel}
      title={title ?? undefined}
      disabled={disabled}
      onClick={handleClick}
    >
      <bdi className="min-w-0 truncate">{label}</bdi>
    </Button>
  )
}

/** One line of free text; a long value truncates and shows whole on hover. */
export function TextCell({ value }: { value: string | null | undefined }) {
  const text = value?.replace(/\s+/g, " ").trim()
  return text ? (
    <bdi className="block max-w-56 truncate" title={text}>
      {text}
    </bdi>
  ) : (
    "—"
  )
}

/**
 * The main value (a mobile or email), then "+2" when the record holds
 * others; hovering lists them all.
 */
export function ContactListCell({
  main,
  extras = [],
  format = (value) => value,
}: {
  main: string | null | undefined
  extras?: readonly string[]
  format?: (value: string) => string
}) {
  const all = [main, ...extras].filter((value): value is string =>
    Boolean(value?.trim())
  )
  const [first, ...rest] = all.map(format)
  if (!first) return "—"
  return (
    <span
      className="flex max-w-64 min-w-0 items-baseline gap-1.5 whitespace-nowrap"
      title={rest.length ? [first, ...rest].join("\n") : undefined}
    >
      <bdi className="min-w-0 truncate">{first}</bdi>
      {rest.length ? (
        <span className="shrink-0 text-xs text-foreground/65">
          +{rest.length}
        </span>
      ) : null}
    </span>
  )
}

const DOT_TONE: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  primary: "bg-primary",
  muted: "bg-muted-foreground",
}

/**
 * The dot alone, for a status shown beside its own label (the Home status
 * popover) or a chart legend. `tone` is a status colour; `fill` is a chart
 * series colour instead, so a legend dot matches its bar. `size="lg"` is the
 * Home header's status trigger. `className` is for layout only.
 */
export function StatusDotMark({
  tone,
  fill,
  size = "default",
  className,
}: {
  tone?: StatusTone
  fill?: string
  size?: "default" | "lg"
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        size === "lg" && "size-2.5",
        fill ?? (tone ? DOT_TONE[tone] : undefined),
        className
      )}
    />
  )
}

/**
 * A status as registers and profile rows show it: a small dot in the
 * status colour and its word, never a chip.
 */
export function StatusDot({
  tone,
  children,
}: {
  tone: StatusTone
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-foreground/70">
      <StatusDotMark tone={tone} />
      {children}
    </span>
  )
}
