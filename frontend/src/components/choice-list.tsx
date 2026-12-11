import type { ComponentProps, ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

/**
 * A question's answers, one per row, where one tap answers it and moves on
 * (owner decision, 11 Dec 2026): a picture, a name, and a dot that fills for
 * the answer already given, or a chevron. Rows are 56px tall.
 */
export function ChoiceList({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <ul aria-label={label} className="flex min-w-0 flex-col gap-1">
      {children}
    </ul>
  )
}

export const choiceRowClassName =
  "flex min-h-14 w-full min-w-0 items-center gap-3.5 rounded-2xl px-3.5 text-start text-sm font-medium outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 aria-pressed:bg-muted data-[selected=true]:bg-muted"

/** What a choice row shows; a row that is a link wraps this itself. */
export function ChoiceRowContent({
  leading,
  label,
  hint,
  trailing,
  selected = false,
}: {
  leading: ReactNode
  label: string
  hint?: ReactNode
  trailing: "dot" | "chevron"
  selected?: boolean
}) {
  return (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center">
        {leading}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 break-words">{label}</span>
        {hint ? (
          <span className="min-w-0 text-xs font-normal text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </span>
      {trailing === "dot" ? (
        <span
          aria-hidden="true"
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full",
            selected ? "bg-primary" : "border border-input"
          )}
        >
          {selected ? (
            <span className="size-2 rounded-full bg-primary-foreground" />
          ) : null}
        </span>
      ) : (
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          size={16}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground rtl:-scale-x-100"
        />
      )}
    </>
  )
}

export function ChoiceRow({
  leading,
  label,
  hint,
  trailing,
  selected,
  className,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  leading: ReactNode
  label: string
  hint?: ReactNode
  trailing: "dot" | "chevron"
  /** The answer already given; leave out where nothing is kept. */
  selected?: boolean
}) {
  return (
    <button
      type="button"
      aria-pressed={trailing === "dot" ? Boolean(selected) : undefined}
      data-selected={selected || undefined}
      className={cn(choiceRowClassName, className)}
      {...props}
    >
      <ChoiceRowContent
        leading={leading}
        label={label}
        hint={hint}
        trailing={trailing}
        selected={selected}
      />
    </button>
  )
}
