import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/**
 * Register cell contents shared by every `RecordsTable` register, from the
 * Customers list: one-line text, a contact with "+N", and a status as a dot
 * and a word (registers show no status chips).
 */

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

/** The tone of a status dot: the colour states the meaning, the word names it. */
export type StatusTone =
  | "success"
  | "warning"
  | "destructive"
  | "primary"
  | "muted"

const DOT_TONE: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  primary: "bg-primary",
  muted: "bg-muted-foreground",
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
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-full", DOT_TONE[tone])}
      />
      {children}
    </span>
  )
}
