import {
  createContext,
  useContext,
  useId,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
} from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

import { propertyIcon } from "@/components/property-icons"
import { FieldGroup, FieldLabel } from "@/components/ui/field"
import { SectionTitle } from "@/components/workspace-heading"

/**
 * The record profile's building blocks (DESIGN.md "Property rows", owner
 * decision 13 Nov 2026): titled sections of property rows, each one line of
 * icon, label, then the field or value, as on a database page. Every record
 * sheet, full page and add form outside Settings (catalog item, device,
 * purchase, payment, warranty claim) uses these, and a saved record's
 * details are the same open fields as its add form (`InlineField`), so a
 * record reads alike new or saved. A row draws the icon its label maps to
 * (`propertyIcon`) unless it names one.
 *
 * Settings keeps its own shape: rows in a plain `RECORD_ROWS` list, outside
 * a `RecordSection` or `RecordRows`, stay label over field without icons.
 */

/** How rows inside read: Settings' label over field, or a property line. */
const RecordLayoutContext = createContext<"stack" | "properties">("stack")

/** A property line: the label column, then the field. */
const PROPERTY_ROW = "group/field group/row flex min-w-0 items-start rounded-md"

/** The label column of a property line: icon, then the name. */
const PROPERTY_LABEL =
  "flex h-9 w-30 min-w-0 shrink-0 items-center gap-2 px-1.5 text-sm text-muted-foreground md:h-8 md:w-40 [&_svg]:size-4 [&_svg]:shrink-0"

/**
 * The field column of a property line. `data-slot="property-value"` lets
 * the fields inside read as text until used (index.css).
 */
const PROPERTY_VALUE = "flex min-w-0 flex-1 flex-col gap-1"

/** The list of property lines, close together like a database page's. */
const RECORD_PROPERTIES = "flex min-w-0 flex-col gap-0.5 text-sm"

function PropertyIcon({
  label,
  icon,
}: {
  label: string
  icon?: IconSvgElement
}) {
  return <HugeiconsIcon icon={icon ?? propertyIcon(label)} aria-hidden="true" />
}

/** The sections of a profile tab or add form, stacked with room between. */
export function RecordSections({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-6">{children}</div>
}

/** A section named by its small title, its content close under it. */
function TitledSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2">
      <SectionTitle id={titleId} size="sm" level={3}>
        {title}
      </SectionTitle>
      {children}
    </section>
  )
}

/** A titled group of property rows, read as a description list. */
export function RecordSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <TitledSection title={title}>
      <RecordRows>{children}</RecordRows>
    </TitledSection>
  )
}

/**
 * A list of property rows without a title: `RecordRow`, `RecordOpenRow` and
 * `InlineField` inside it read as property lines.
 */
export function RecordRows({
  id,
  children,
}: {
  id?: string
  children: ReactNode
}) {
  return (
    <RecordLayoutContext.Provider value="properties">
      <dl id={id} className={RECORD_PROPERTIES}>
        {children}
      </dl>
    </RecordLayoutContext.Provider>
  )
}

/**
 * Settings' list of stacked rows (label over field). Everything else uses
 * `RecordSection` or `RecordRows`, whose rows are property lines.
 */
export const RECORD_ROWS =
  "grid min-w-0 grid-cols-1 gap-x-4 gap-y-4 text-sm @md/record:grid-cols-6 [&>:not([data-half],[data-third])]:col-span-full @md/record:[&>[data-half]]:col-span-3 @md/record:[&>[data-third]]:col-span-3 @lg/record:[&>[data-third]]:col-span-2"

/**
 * A detail row: its label over the value or field, at every width. A row
 * marked `data-invalid` turns only its label red (`RECORD_ROW_INVALID_LABEL`);
 * the field's own error says what is wrong.
 */
const RECORD_ROW_STACK = "group/field flex min-w-0 flex-col gap-1.5"

/**
 * A read-only value standing where a field would be: the field's height
 * (44px on phones, 32px from md) so a row does not jump between reading and
 * editing.
 */
export const RECORD_ROW_VALUE =
  "flex min-h-9 min-w-0 items-center in-data-[slot=property-value]:px-3 md:min-h-8"

/**
 * A read-only value with a text-link action after it (Add item's "New
 * product · Choose an existing product"). The pair keeps the value's inset as
 * one block, so when a phone wraps the link under the value both start on
 * the same line. Its value is plain text inside, not `RECORD_ROW_VALUE`.
 */
export const RECORD_ROW_VALUE_ACTION =
  "flex min-h-9 min-w-0 flex-wrap items-center justify-between gap-x-4 in-data-[slot=property-value]:px-3 md:min-h-8"

/** The label's colour while its row is marked `data-invalid`. */
const RECORD_ROW_INVALID_LABEL =
  "group-data-[invalid=true]/field:text-destructive"

/** A read row's label, set like a field's label so both read alike. */
export const RECORD_ROW_LABEL =
  "flex min-w-0 items-center text-sm leading-snug font-medium"

/** A property line: icon and label, then the value and its actions. */
export function RecordRow({
  label,
  icon,
  labelId,
  half = false,
  third = false,
  children,
  hint,
  actions,
}: {
  label: string
  /** The label's icon; the label's own (`propertyIcon`) when left out. */
  icon?: IconSvgElement
  labelId?: string
  /** Settings only: takes half of a wide stacked list. */
  half?: boolean
  /** Settings only: takes a third of a wide stacked list. */
  third?: boolean
  children: ReactNode
  /** A short line under the value, such as when the oldest one started. */
  hint?: ReactNode
  actions?: ReactNode
}) {
  const properties = useContext(RecordLayoutContext) === "properties"
  const value = (
    <span
      dir="auto"
      className="flex min-w-0 flex-1 [overflow-wrap:anywhere] whitespace-pre-line text-foreground"
    >
      {children}
    </span>
  )
  return (
    <div
      data-half={half || undefined}
      data-third={third || undefined}
      className={properties ? PROPERTY_ROW : RECORD_ROW_STACK}
    >
      <dt
        id={labelId}
        className={properties ? PROPERTY_LABEL : RECORD_ROW_LABEL}
      >
        {properties ? <PropertyIcon label={label} icon={icon} /> : null}
        <span className="truncate">{label}</span>
      </dt>
      <dd
        className={cn(RECORD_ROW_VALUE, "gap-1", properties && "flex-1 px-3")}
      >
        {hint ? (
          <span className="flex min-w-0 flex-1 flex-col">
            {value}
            <span dir="auto" className="text-xs text-muted-foreground">
              {hint}
            </span>
          </span>
        ) : (
          value
        )}
        {actions}
      </dd>
    </div>
  )
}

/**
 * A saved record's open field: the add forms' property line, inside the
 * record's detail list. `htmlFor` names the field when the label can;
 * a control with its own hidden label (a date picker, a combobox) leaves it
 * out. `FormSheet` starts focus outside `data-slot="record-field"`.
 */
export function RecordOpenRow({
  label,
  icon,
  htmlFor,
  half = false,
  third = false,
  invalid = false,
  saved,
  onBlur,
  onKeyDown,
  children,
}: {
  label: string
  icon?: IconSvgElement
  htmlFor?: string
  half?: boolean
  third?: boolean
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
  const properties = useContext(RecordLayoutContext) === "properties"
  const tick =
    saved === undefined ? null : (
      <HugeiconsIcon
        icon={Tick02Icon}
        aria-hidden="true"
        data-slot="record-field-saved"
        data-visible={saved || undefined}
        className="size-3.5 shrink-0 text-success opacity-0 transition-opacity duration-(--duration-moderate) ease-(--ease-standard) data-visible:opacity-100"
      />
    )
  if (properties)
    return (
      <div
        data-slot="record-field"
        data-invalid={invalid || undefined}
        className={PROPERTY_ROW}
      >
        <dt className={cn(PROPERTY_LABEL, RECORD_ROW_INVALID_LABEL)}>
          <PropertyIcon label={label} icon={icon} />
          {htmlFor ? (
            <label htmlFor={htmlFor} className="truncate">
              {label}
            </label>
          ) : (
            <span className="truncate">{label}</span>
          )}
          {tick}
        </dt>
        <dd
          data-slot="property-value"
          className={PROPERTY_VALUE}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
        >
          {children}
        </dd>
      </div>
    )
  return (
    <div
      data-slot="record-field"
      data-half={half || undefined}
      data-third={third || undefined}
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
        {tick}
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
 * A titled group of add-form fields, like a profile section: property lines
 * close together under the title.
 */
export function RecordFieldSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <TitledSection title={title}>
      <FieldGroup layout="record-rows">{children}</FieldGroup>
    </TitledSection>
  )
}

/**
 * An add form's property lines with no heading: the one list of a new
 * record's page (Add item), the title above it naming the record.
 */
export function RecordFieldList({
  label,
  children,
}: {
  /** The list's name for screen readers, such as "Item details". */
  label: string
  children: ReactNode
}) {
  return (
    <FieldGroup role="group" aria-label={label} layout="record-rows">
      {children}
    </FieldGroup>
  )
}

/**
 * A repeated group of add-form fields (one item of a model, one line of a
 * list): a head line naming it, with its action at the end, then its
 * property lines.
 */
export function RecordFieldGroup({
  label,
  detail,
  action,
  children,
}: {
  label: string
  /** A muted note after the name, such as what the fields add up to. */
  detail?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <FieldGroup role="group" aria-label={label} layout="record-rows">
      <div className="flex min-h-9 min-w-0 items-center justify-between gap-2 px-1.5 md:min-h-8">
        <p className="min-w-0 truncate text-sm">
          <span className="font-medium">{label}</span>
          {detail ? (
            <span className="text-muted-foreground"> · {detail}</span>
          ) : null}
        </p>
        {action}
      </div>
      {children}
    </FieldGroup>
  )
}

/**
 * Fields that belong together (Color, RAM and Storage). Property lines sit
 * one under another at every width, so this only groups them.
 */
export function RecordFieldPair({ children }: { children: ReactNode }) {
  return <>{children}</>
}

/**
 * One add-form field as a property line: icon and label, then the field,
 * its error under it. `invalid` turns the label red alongside the field's
 * own error.
 */
export function RecordFieldRow({
  label,
  icon,
  htmlFor,
  invalid = false,
  labelId,
  children,
}: {
  label: string
  /** The label's icon; the label's own (`propertyIcon`) when left out. */
  icon?: IconSvgElement
  /**
   * The field the label names. Left out for a value that names itself (a
   * shared database cell with its own label), where the label only shows.
   */
  htmlFor?: string
  invalid?: boolean
  /** Lets a control that a label can't name (a toggle group) point at the row label with `aria-labelledby`. */
  labelId?: string
  children: ReactNode
}) {
  return (
    <div
      data-slot="record-field-row"
      data-invalid={invalid || undefined}
      className={PROPERTY_ROW}
    >
      {htmlFor ? (
        <label
          id={labelId}
          htmlFor={htmlFor}
          className={cn(PROPERTY_LABEL, RECORD_ROW_INVALID_LABEL)}
        >
          <PropertyIcon label={label} icon={icon} />
          <span className="truncate">{label}</span>
        </label>
      ) : (
        <span
          id={labelId}
          className={cn(PROPERTY_LABEL, RECORD_ROW_INVALID_LABEL)}
        >
          <PropertyIcon label={label} icon={icon} />
          <span className="truncate">{label}</span>
        </span>
      )}
      <div data-slot="property-value" className={PROPERTY_VALUE}>
        {children}
      </div>
    </div>
  )
}
