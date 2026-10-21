import {
  useId,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
} from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

import { FieldGroup, FieldLabel } from "@/components/ui/field"
import { SectionTitle } from "@/components/workspace-heading"

/**
 * The record profile's building blocks, in the Settings shape (owner
 * decisions, 21 Oct 2026): titled sections of rows, each label over its
 * field or value, without icons. Every record sheet, full page and add form
 * (customer, supplier, catalog item, device, purchase, warranty claim) uses
 * these, and a saved record's details are the same open fields as its add
 * form (`InlineField`), so a record reads alike new or saved.
 */

/** The sections of a profile tab or add form, stacked with room between. */
export function RecordSections({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-8">{children}</div>
}

/** A titled group of detail rows, read as a description list. */
export function RecordSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="@container/record flex min-w-0 flex-col gap-4"
    >
      <SectionTitle id={titleId} size="sm" level={3}>
        {title}
      </SectionTitle>
      <dl className={RECORD_ROWS}>{children}</dl>
    </section>
  )
}

/**
 * The list that holds detail rows, spaced like the add forms' rows. Inside a
 * `RecordSection` on a wide column, two `half` rows sit side by side (Name
 * and Type), as a `SettingsFieldPair` does in an add form.
 */
export const RECORD_ROWS =
  "grid min-w-0 grid-cols-1 gap-x-4 gap-y-5 text-sm @md/record:grid-cols-2 [&>:not([data-half])]:col-span-full"

/**
 * A detail row: its label over the value or field, at every width. A row
 * marked `data-invalid` turns only its label red (`RECORD_ROW_INVALID_LABEL`);
 * the field's own error says what is wrong.
 */
export const RECORD_ROW_STACK = "group/field flex min-w-0 flex-col gap-1.5"

/** The label's colour while its row is marked `data-invalid`. */
export const RECORD_ROW_INVALID_LABEL =
  "group-data-[invalid=true]/field:text-destructive"

/** A read row's label, set like a field's label so both read alike. */
export const RECORD_ROW_LABEL =
  "flex min-w-0 items-center text-sm leading-snug font-medium"

/** A label over a start-aligned value and its actions. */
export function RecordRow({
  label,
  labelId,
  half = false,
  children,
  actions,
}: {
  label: string
  labelId?: string
  /** Takes half of a wide section, beside another half row. */
  half?: boolean
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <div data-half={half || undefined} className={RECORD_ROW_STACK}>
      <dt id={labelId} className={RECORD_ROW_LABEL}>
        <span className="truncate">{label}</span>
      </dt>
      <dd className="flex min-h-9 min-w-0 items-center gap-1">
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

/**
 * A saved record's open field: the add forms' label over the field, inside
 * the record's detail list. `htmlFor` names the field when the label can;
 * a control with its own hidden label (a date picker, a combobox) leaves it
 * out. `FormSheet` starts focus outside `data-slot="record-field"`.
 */
export function RecordOpenRow({
  label,
  htmlFor,
  half = false,
  invalid = false,
  saved,
  onBlur,
  onKeyDown,
  children,
}: {
  label: string
  htmlFor?: string
  half?: boolean
  invalid?: boolean
  /**
   * A field that saves itself: true for a moment after a save, when a small
   * tick fades in beside the label (DESIGN.md Motion). The toast says it in
   * words, so the tick is only a glance.
   */
  saved?: boolean
  onBlur?: FocusEventHandler<HTMLElement>
  onKeyDown?: KeyboardEventHandler<HTMLElement>
  children: ReactNode
}) {
  return (
    <div
      data-slot="record-field"
      data-half={half || undefined}
      data-invalid={invalid || undefined}
      className={RECORD_ROW_STACK}
    >
      <dt
        className={cn(
          "flex min-w-0 items-center gap-1",
          RECORD_ROW_INVALID_LABEL
        )}
      >
        {htmlFor ? (
          <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
        ) : (
          <span className={RECORD_ROW_LABEL}>{label}</span>
        )}
        {saved === undefined ? null : (
          <HugeiconsIcon
            icon={Tick02Icon}
            aria-hidden="true"
            data-slot="record-field-saved"
            data-visible={saved || undefined}
            className="size-3.5 shrink-0 text-success opacity-0 transition-opacity duration-(--duration-moderate) ease-(--ease-standard) data-visible:opacity-100"
          />
        )}
      </dt>
      <dd
        className="flex min-w-0 flex-col gap-1"
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      >
        {children}
      </dd>
    </div>
  )
}

/** The muted placeholder for a detail nobody has filled in yet. */
export function NotAdded({ children = "Not added" }: { children?: string }) {
  return <span className="text-foreground/55">{children}</span>
}

/**
 * A titled group of add-form fields, like a profile section. Its fields sit
 * in a `FieldGroup` of rows, so a `SettingsFieldPair` inside puts two short
 * fields side by side on wide columns.
 */
export function RecordFieldSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-4">
      <SectionTitle id={titleId} size="sm" level={3}>
        {title}
      </SectionTitle>
      <FieldGroup layout="rows">{children}</FieldGroup>
    </section>
  )
}

/**
 * One add-form field, as in Settings: its label over the field, its error
 * under it. `invalid` turns the label red alongside the field's own error.
 */
export function RecordFieldRow({
  label,
  htmlFor,
  invalid = false,
  labelId,
  children,
}: {
  label: string
  htmlFor: string
  invalid?: boolean
  /** Lets a control that a label can't name (a toggle group) point at the row label with `aria-labelledby`. */
  labelId?: string
  children: ReactNode
}) {
  return (
    // A plain row like `SettingsRow`: `Field` owns its own spacing. The label
    // names the field itself, so the row needs no group role.
    <div
      data-slot="record-field-row"
      data-invalid={invalid || undefined}
      className={RECORD_ROW_STACK}
    >
      {/* Only the label turns red when invalid. FieldLabel owns its colour,
          so the red sits on a wrapper, as on a detail row's `<dt>`. */}
      <div className={cn("flex min-w-0", RECORD_ROW_INVALID_LABEL)}>
        <FieldLabel id={labelId} htmlFor={htmlFor}>
          {label}
        </FieldLabel>
      </div>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  )
}
