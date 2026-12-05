/**
 * The shared new-record form (DESIGN.md "Add flow"): New opens a property
 * page in the register's side peek, the same panel a saved record opens in,
 * so saving turns it into that record's peek without a jump.
 *
 * The page is the record's picture and large name, then one line per
 * property (label, then the field), like the saved record's page. Nothing
 * is written while it is being filled in: the draft stays on the page, and
 * Save sends it once, valid, through the feature's own mutation (with its
 * own validation and idempotency). Closing with typed values asks before
 * discarding them (`DatabasePeek`'s `dirty`).
 *
 * Tasks that are not a register's new record (a payment, a return, a sale's
 * quick add) keep `RecordAddSheet`, whose rows use the same pieces.
 *
 * @example
 * <DatabasePeek label="New supplier" noun="supplier"
 *   currentId={DATABASE_NEW_RECORD_ID} dirty={typed} onClose={close}
 *   footer={<DatabaseNewRecordFooter>
 *     <Button type="submit" form="new-supplier">Save supplier</Button>
 *   </DatabaseNewRecordFooter>}>
 *   <DatabaseNewRecordForm id="new-supplier" onSubmit={submit}
 *     title={<DatabaseNewTitle id="new-supplier-name" label="Name"
 *       value={name} onChange={setName} />}>
 *     <DatabaseNewProperties label="Supplier details">
 *       <DatabaseNewProperty label="Mobile" htmlFor="new-supplier-phone">
 *         <PhoneNumberInput id="new-supplier-phone" … />
 *       </DatabaseNewProperty>
 *     </DatabaseNewProperties>
 *   </DatabaseNewRecordForm>
 * </DatabasePeek>
 */
import type { FormEvent, ReactNode, Ref } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { propertyIcon } from "@/components/property-icons"
import { DatabaseTitleInput } from "@/components/ui/database"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { cn } from "@/lib/utils"

/** The peek's record id while the page holds a new record. */
export const DATABASE_NEW_RECORD_ID = "new"

/**
 * The new record's page: a form holding the head (`DatabaseNewTitle`) and
 * the properties. It sits in `DatabasePeek` with `currentId` set to
 * `DATABASE_NEW_RECORD_ID` and `dirty` while anything is typed; the saved
 * record's page then takes its place in the same peek.
 */
export function DatabaseNewRecordForm({
  id,
  title,
  onSubmit,
  children,
}: {
  /** Ties the footer's Save (`form={id}`) to this form. */
  id: string
  title?: ReactNode
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  children: ReactNode
}) {
  return (
    <form
      id={id}
      noValidate
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
    >
      {title}
      {children}
    </form>
  )
}

/** The peek's footer for a new record: what saving will do, then Save. */
export function DatabaseNewRecordFooter({
  summary,
  children,
}: {
  summary?: ReactNode
  /** The one action: a submit button with `form` set to the form's id. */
  children: ReactNode
}) {
  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-3">
      <span
        aria-live="polite"
        className="min-w-0 text-sm text-foreground/70 max-md:line-clamp-2 md:truncate"
      >
        {summary}
      </span>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

/**
 * The new record's head: its picture (`icon` until there is one) and the
 * large name, typed into the draft. A problem shows under it after Save.
 *
 * `picture` replaces the icon tile with the record's own cover (Add item's
 * photo), and `context` is a muted line under the name (the brand and
 * product the new item belongs to). `align="sheet"` drops the peek's
 * drag-handle gutter, so the head lines up with `RecordAddSheet`'s rows.
 */
export function DatabaseNewTitle({
  id,
  icon,
  picture,
  context,
  align = "peek",
  label,
  placeholder = "Untitled",
  value,
  onChange,
  problem,
  note,
  required = true,
  disabled,
  autoFocus = true,
  inputRef,
  maxLength = 200,
}: {
  id: string
  icon?: IconSvgElement
  picture?: ReactNode
  context?: ReactNode
  /** "peek" (default) keeps the register page's gutter; "sheet" has none. */
  align?: "peek" | "sheet"
  /** The name's field label, such as "Supplier name". */
  label: string
  placeholder?: string
  value: string
  onChange: (next: string) => void
  /** A problem, or a note with its fix (a duplicate's "Use" link). */
  problem?: ReactNode
  /** A quiet note under the name, such as a possible duplicate's warning. */
  note?: ReactNode
  /** False for a name with a default (an item's own name). */
  required?: boolean
  disabled?: boolean
  autoFocus?: boolean
  inputRef?: Ref<HTMLInputElement>
  maxLength?: number
}) {
  const problemId = `${id}-error`
  const noteId = `${id}-note`
  return (
    <div
      className={cn(
        "group/title flex flex-col gap-1",
        align === "peek" ? "ps-6" : "px-1.5"
      )}
    >
      {picture ? (
        <div className="pb-2">{picture}</div>
      ) : icon ? (
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          <HugeiconsIcon icon={icon} aria-hidden="true" />
        </span>
      ) : null}
      <DatabaseTitleInput
        id={id}
        ref={inputRef}
        value={value}
        aria-label={label}
        aria-required={required || undefined}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? problemId : note ? noteId : undefined}
        placeholder={placeholder}
        disabled={disabled}
        // The page opens on the name, as Notion's new page does.
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- New opens straight onto the name the viewer asked to type.
        autoFocus={autoFocus}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
      />
      {context ? (
        <p className="min-w-0 truncate text-sm text-muted-foreground">
          {context}
        </p>
      ) : null}
      {problem ? (
        <FieldError id={problemId}>{problem}</FieldError>
      ) : note ? (
        <FieldDescription id={noteId}>{note}</FieldDescription>
      ) : null}
    </div>
  )
}

/** The new record's properties, one line each. */
export function DatabaseNewProperties({
  label,
  children,
}: {
  /** The list's name for screen readers, such as "Supplier details". */
  label: string
  children: ReactNode
}) {
  return (
    <div role="list" aria-label={label} className="flex flex-col gap-0.5">
      {children}
    </div>
  )
}

/**
 * One property of a new record: its icon (the label's own, `propertyIcon`,
 * unless it names one) and label in the saved page's label column, then the
 * field, which reads as text until used (index.css `property-value`). A problem shows under the field after Save.
 */
export function DatabaseNewProperty({
  label,
  htmlFor,
  icon,
  problem,
  problemId,
  children,
}: {
  label: string
  htmlFor?: string
  icon?: IconSvgElement
  problem?: string
  /** The problem's id, which the field's `aria-describedby` names. */
  problemId?: string
  children: ReactNode
}) {
  return (
    <div
      role="listitem"
      className="group/row flex min-h-9 items-start rounded-md ps-6 md:min-h-8"
    >
      <div className="w-30 shrink-0 md:w-40">
        <label
          htmlFor={htmlFor}
          className="flex h-9 min-w-0 items-center gap-2 px-1.5 text-sm text-muted-foreground md:h-8 [&_svg]:size-4 [&_svg]:shrink-0"
        >
          <HugeiconsIcon
            icon={icon ?? propertyIcon(label)}
            aria-hidden="true"
          />
          <span className="truncate">{label}</span>
        </label>
      </div>
      <div
        data-slot="property-value"
        className="flex min-w-0 flex-1 flex-col gap-1"
      >
        {children}
        {problem ? (
          <FieldError
            id={problemId ?? (htmlFor ? `${htmlFor}-error` : undefined)}
          >
            {problem}
          </FieldError>
        ) : null}
      </div>
    </div>
  )
}
