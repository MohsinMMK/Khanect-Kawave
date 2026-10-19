import { useId, type ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { SectionTitle } from "@/components/workspace-heading"

/**
 * The record profile's building blocks, from the customer sheet: titled
 * sections of one-line rows (icon and label, then the value and its
 * actions), the same rows for an add form, and the full-page two-column
 * layout. Every record sheet (customer, supplier, catalog item, device,
 * warranty claim) uses these, so rows line up on the same 44px step.
 */

/** The sections of a profile tab or add form, stacked with room between. */
export function RecordSections({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>
}

/** A titled group of detail rows, read as a description list. */
export function RecordSection({
  title,
  oneLine = false,
  children,
}: {
  title: string
  /**
   * Keep every row's label and value on one line, phones included (the
   * customer profile); otherwise narrow columns stack them.
   */
  oneLine?: boolean
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-1">
      <SectionTitle id={titleId} size="sm" level={3}>
        {title}
      </SectionTitle>
      <dl
        data-rows={oneLine ? "line" : undefined}
        className="@container text-sm"
      >
        {children}
      </dl>
    </section>
  )
}

/**
 * One profile row: label over value in a narrow column, side by side from
 * `@sm`. A row being edited keeps this shape in every section, so its field
 * has the column's width to type in.
 */
export const STACKED_ROW_GRID =
  "grid min-h-11 grid-cols-1 gap-1 py-1 @sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)] @sm:gap-3"

/** A read row: side by side always inside a `oneLine` section. */
const ROW_GRID = `${STACKED_ROW_GRID} in-data-[rows=line]:grid-cols-[minmax(0,7rem)_minmax(0,1fr)] in-data-[rows=line]:gap-3`

/**
 * An icon and label beside a start-aligned value and its actions. Narrow
 * columns (phones) stack the label over the value so it keeps room beside
 * the 44px action buttons, unless the section keeps rows on one line (its
 * actions then fold into a ⋯ menu); wider ones show label and value on one
 * line.
 */
export function RecordRow({
  icon,
  label,
  labelId,
  children,
  actions,
}: {
  icon: IconSvgElement
  label: string
  labelId?: string
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <div
      className={`${ROW_GRID} in-data-[rows=line]:items-center @sm:items-center`}
    >
      <dt
        id={labelId}
        className="flex min-w-0 items-center gap-2 text-foreground/70"
      >
        <HugeiconsIcon icon={icon} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{label}</span>
      </dt>
      <dd className="flex min-w-0 items-center gap-1">
        <span
          dir="auto"
          className="flex min-w-0 flex-1 [overflow-wrap:anywhere] whitespace-pre-line text-foreground"
        >
          {children}
        </span>
        {actions}
      </dd>
    </div>
  )
}

/** The muted placeholder for a detail nobody has filled in yet. */
export function NotAdded({ children = "Not added" }: { children?: string }) {
  return <span className="text-foreground/55">{children}</span>
}

/** A titled group of add-form rows, like a profile section. */
export function RecordFieldSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-1">
      <SectionTitle id={titleId} size="sm" level={3}>
        {title}
      </SectionTitle>
      <div className="@container text-sm">{children}</div>
    </section>
  )
}

/** Label column for task forms whose labels run longer than a profile's. */
const WIDE_ROW_GRID =
  "grid min-h-11 grid-cols-1 gap-1 py-1 @sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] @sm:gap-3"

/**
 * One add-form field in the profile's row shape: icon and label, then the
 * field on the same line (stacked on phones), its error under it. `wide`
 * fits longer task-form labels such as "Terminal reference"; `invalid` turns
 * the label red alongside the field's own error.
 */
export function RecordFieldRow({
  icon,
  label,
  htmlFor,
  labelWidth = "default",
  invalid = false,
  labelId,
  children,
}: {
  icon: IconSvgElement
  label: string
  htmlFor: string
  labelWidth?: "default" | "wide"
  invalid?: boolean
  /** Lets a control that a label can't name (a toggle group) point at the row label with `aria-labelledby`. */
  labelId?: string
  children: ReactNode
}) {
  return (
    <div className={labelWidth === "wide" ? WIDE_ROW_GRID : ROW_GRID}>
      <label
        id={labelId}
        htmlFor={htmlFor}
        className={`flex min-w-0 items-center gap-2 @sm:h-9 ${invalid ? "text-destructive" : "text-foreground/70"}`}
      >
        <HugeiconsIcon icon={icon} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{label}</span>
      </label>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  )
}

/**
 * A profile switched to Full page: details in a 32rem column on the start
 * side, the section tabs beside it.
 */
export function RecordProfileColumns({
  details,
  children,
}: {
  details: ReactNode
  children: ReactNode
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,32rem)_minmax(0,1fr)] gap-8">
      <div className="min-w-0 border-e border-border pe-8">{details}</div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
