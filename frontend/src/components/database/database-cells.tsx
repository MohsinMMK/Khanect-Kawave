import {
  useContext,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPrimitive,
} from "@/components/ui/combobox"
import {
  DatabaseCellBox,
  DatabaseCellButton,
  DatabaseCellInput,
  DatabaseCellTextarea,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip"
import { formatDateOnly, parseDateOnly } from "@/lib/date-only"
import { displayQuantity, formatMoney } from "@/lib/money"
import { formatPhone } from "@/lib/phone-number"
import type { StatusTone } from "@/lib/status-tones"
import { enterKeptFromPosting } from "@/lib/keep-enter-from-posting"
import { toast } from "@/lib/toast"

import { DatabaseCellContext } from "./database-lines-model"
import { usePendingSave } from "./use-pending-save"
import type { DatabaseOption } from "./database-model"
import { databaseTone } from "./database-status"

/*
 * The shared cells. An editable cell is an open field like Notion's: it
 * saves when left or on Enter (which keeps the focus on the cell, so the
 * arrows go on to the next row), Escape puts back what was saved, and a
 * failed save says why and keeps the typed text marked as not saved, so
 * it can be corrected or undone with Escape. A cell with `check` marks
 * what does not fit its type while it is typed, with a short note under
 * it, and never saves it. A read-only cell (posted records, figures the
 * server works out) only shows.
 */

/** A blank cell's mark. */
function EmptyMark() {
  return <span className="text-muted-foreground">—</span>
}

/** A read-only cell. */
export function DatabaseReadCell({
  children,
  wrapped = false,
  numeric = false,
}: {
  children: ReactNode
  wrapped?: boolean
  numeric?: boolean
}) {
  const empty = children === null || children === undefined || children === ""
  return (
    <DatabaseCellBox wrapped={wrapped} numeric={numeric}>
      {empty ? <EmptyMark /> : children}
    </DatabaseCellBox>
  )
}

function failed(error: unknown) {
  toast.error(error instanceof Error ? error.message : "That did not save.")
}

/**
 * A field's note while what is typed does not fit, such as "Enter a
 * number.": shown under the field while it has the focus, and named as
 * the field's description so a screen reader says it too.
 */
function CellNote({
  note,
  shown,
  noteId,
  children,
}: {
  note: string | null
  /** The field has the focus. */
  shown: boolean
  noteId: string
  children: ReactElement
}) {
  return (
    <Tooltip open={note !== null && shown}>
      <TooltipTrigger render={children} />
      {note !== null ? (
        <TooltipPopup id={noteId} side="bottom" align="start">
          {note}
        </TooltipPopup>
      ) : null}
    </Tooltip>
  )
}

/**
 * A text cell. `onSave` gets the trimmed text when it changed; without it
 * (or `readOnly`) the field only shows. A phone reads spaced out
 * (`formatPhone`) and edits as it is stored.
 */
export function DatabaseTextCell({
  value,
  label,
  onSave,
  readOnly = false,
  wrapped = false,
  title = false,
  type = "text",
  placeholder,
  check,
}: {
  value: string
  /** The column's name, for screen readers. */
  label: string
  onSave?: (next: string) => Promise<unknown> | void
  readOnly?: boolean
  wrapped?: boolean
  title?: boolean
  type?: "text" | "email" | "tel"
  placeholder?: string
  /** What is wrong with the typed (trimmed) text, or null when it fits. */
  check?: (next: string) => string | null
}) {
  const noteId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  /** The text the last save refused, while it is still the draft. */
  const [refused, setRefused] = useState<string | null>(null)
  /** The text being saved, so Enter and then leaving save it once. */
  /** The text whose save is under way, numbered so a repeat of an older text keeps its own mark. */
  const saving = useRef<{ text: string; seq: number } | null>(null)
  const savedCount = useRef(0)
  const locked = readOnly || !onSave
  const note = draft !== null && check ? check(draft.trim()) : null
  const invalid =
    note !== null || (refused !== null && draft?.trim() === refused)
  const phone = type === "tel" && value ? formatPhone(value) : value
  const shown = draft ?? phone

  function save() {
    if (draft === null) return
    // What does not fit stays marked and is never sent.
    if (note !== null) return
    const next = draft.trim()
    if (next === value.trim() || !onSave) {
      setDraft(null)
      setRefused(null)
      return
    }
    if (saving.current?.text === next) return
    savedCount.current += 1
    const seq = savedCount.current
    saving.current = { text: next, seq }
    // `then` also catches a save that throws before returning a promise.
    Promise.resolve()
      .then(() => onSave(next))
      .then(
        // Text typed while it saved stays as the next draft.
        () =>
          setDraft((current) => (current?.trim() === next ? null : current)),
        // The typed text stays, marked as not saved, until it is
        // corrected, saved again or undone with Escape.
        (error: unknown) => {
          // A newer save's outcome describes the cell, not this one's.
          if (savedCount.current !== seq) return
          failed(error)
          setRefused(next)
        }
      )
      .finally(() => {
        // A newer text's save keeps its own mark.
        if (saving.current?.seq === seq) saving.current = null
      })
  }

  function onKeyDown(
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>
  ) {
    if (event.key === "Escape" && draft !== null) {
      // Only puts the saved value back; the side peek stays open.
      event.preventDefault()
      event.stopPropagation()
      setDraft(null)
      setRefused(null)
    } else if (event.key === "Enter" && !event.shiftKey) {
      // Saves and keeps the focus here, so the keyboard carries on.
      event.preventDefault()
      save()
    }
  }

  const field = {
    value: shown,
    readOnly: locked,
    "aria-label": label,
    "aria-invalid": invalid || undefined,
    "aria-describedby": note !== null ? noteId : undefined,
    dir: "auto" as const,
    placeholder: placeholder ?? (title ? "Untitled" : locked ? "" : "Empty"),
    onChange: (event: { target: { value: string } }) =>
      setDraft(event.target.value),
    onFocus: () => {
      setFocused(true)
      if (!locked && draft === null && phone !== value) setDraft(value)
    },
    onBlur: () => {
      setFocused(false)
      save()
    },
    onKeyDown,
  }
  const input = wrapped ? (
    <DatabaseCellTextarea {...field} primary={title} />
  ) : (
    <DatabaseCellInput {...field} type={type} primary={title} />
  )
  return check ? (
    <CellNote note={note} shown={focused} noteId={noteId}>
      {input}
    </CellNote>
  ) : (
    input
  )
}

/** A choice shown as a chip, or plain text when it has no tone. */
export function OptionChip({ option }: { option: DatabaseOption }) {
  return option.tone ? (
    <Badge variant={option.tone} size="lg">
      {option.label}
    </Badge>
  ) : (
    <span className="truncate">{option.label}</span>
  )
}

/**
 * A single-choice cell: the chip, and a menu of the choices when it can
 * change. `options` may include "" for no value.
 */
export function DatabaseSelectCell({
  value,
  label,
  options,
  onSave,
  readOnly = false,
  wrapped = false,
}: {
  value: string
  label: string
  options: readonly DatabaseOption[]
  onSave?: (next: string) => Promise<unknown> | void
  readOnly?: boolean
  wrapped?: boolean
}) {
  const [pending, saveNow] = usePendingSave<string>(failed)
  const current = pending ?? value
  const option = options.find((o) => o.value === current)
  const chip = option && option.value ? <OptionChip option={option} /> : null
  if (readOnly || !onSave) {
    return <DatabaseReadCell wrapped={wrapped}>{chip}</DatabaseReadCell>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <DatabaseCellButton
            wrapped={wrapped}
            // A choice with no value shows as Empty, and is read out as Empty.
            aria-label={`${label}: ${chip ? option?.label : "Empty"}`}
          />
        }
      >
        {chip ?? <span className="text-muted-foreground">Empty</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="auto" className="w-56">
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(next: string) => {
            if (next === current) return
            saveNow(next, () => onSave(next))
          }}
        >
          {options.map((choice) => (
            <DropdownMenuRadioItem
              key={choice.value || "none"}
              value={choice.value}
            >
              {choice.value ? (
                <OptionChip option={choice} />
              ) : (
                <span className="text-muted-foreground">{choice.label}</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A several-choice cell (tags): the chosen chips, and a menu that ticks
 * choices on and off when it can change. Each tick saves the whole set.
 */
export function DatabaseTagsCell({
  value,
  label,
  options,
  onSave,
  readOnly = false,
  wrapped = false,
}: {
  value: readonly string[]
  label: string
  options: readonly DatabaseOption[]
  onSave?: (next: string[]) => Promise<unknown> | void
  readOnly?: boolean
  wrapped?: boolean
}) {
  const [pending, saveNow] = usePendingSave<readonly string[]>(failed)
  const current = pending ?? value
  const chosen = options.filter((option) => current.includes(option.value))
  const chips = chosen.length ? (
    <span className="flex min-w-0 flex-wrap gap-1">
      {chosen.map((option) => (
        <OptionChip
          key={option.value}
          option={{ ...option, tone: option.tone ?? "secondary" }}
        />
      ))}
    </span>
  ) : null
  if (readOnly || !onSave) {
    return <DatabaseReadCell wrapped={wrapped}>{chips}</DatabaseReadCell>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <DatabaseCellButton
            wrapped={wrapped}
            aria-label={`${label}: ${
              chosen.map((option) => option.label).join(", ") || "Empty"
            }`}
          />
        }
      >
        {chips ?? <span className="text-muted-foreground">Empty</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" width="auto" className="w-56">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={current.includes(option.value)}
            closeOnClick={false}
            onCheckedChange={(checked: boolean) => {
              // Kept in the options' order, whatever order they were ticked.
              const next = options
                .map((choice) => choice.value)
                .filter((choice) =>
                  choice === option.value ? checked : current.includes(choice)
                )
              saveNow(next, () => onSave(next))
            }}
          >
            <OptionChip
              option={{ ...option, tone: option.tone ?? "secondary" }}
            />
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A yes-or-no cell: a tick box that saves when pressed. */
export function DatabaseCheckboxCell({
  value,
  label,
  onSave,
  readOnly = false,
}: {
  value: boolean
  label: string
  onSave?: (next: boolean) => Promise<unknown> | void
  readOnly?: boolean
}) {
  const [pending, saveNow] = usePendingSave<boolean>(failed)
  const locked = readOnly || !onSave
  return (
    <DatabaseCellBox>
      <Checkbox
        aria-label={label}
        checked={pending ?? value}
        disabled={locked}
        onCheckedChange={(next: boolean) => {
          if (!onSave) return
          saveNow(next, () => onSave(next))
        }}
      />
    </DatabaseCellBox>
  )
}

/**
 * A date cell: the date as the shop reads it, and a calendar that saves
 * the day pressed. Clear date takes it away.
 */
export function DatabaseDateCell({
  value,
  label,
  format,
  onSave,
}: {
  /** YYYY-MM-DD, or "" for none. */
  value: string
  label: string
  format: (value: string) => string
  onSave: (next: string) => Promise<unknown> | void
}) {
  const [open, setOpen] = useState(false)
  const [pending, saveNow] = usePendingSave<string>(failed)
  const current = pending ?? value
  const selected = current ? parseDateOnly(current) : undefined

  function save(next: string) {
    setOpen(false)
    if (next === current) return
    saveNow(next, () => onSave(next))
  }

  // The years the calendar offers, worked out once.
  const [months] = useState(() => {
    const year = new Date().getFullYear()
    return { start: new Date(year - 100, 0, 1), end: new Date(year + 20, 0, 1) }
  })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <DatabaseCellButton
            aria-label={`${label}: ${current ? format(current) : "Empty"}`}
          />
        }
      >
        {current ? (
          format(current)
        ) : (
          <span className="text-muted-foreground">Empty</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} variant="calendar">
        <Calendar
          mode="single"
          selected={selected}
          captionLayout="dropdown"
          startMonth={months.start}
          endMonth={months.end}
          defaultMonth={selected}
          onSelect={(date) => {
            if (date) save(formatDateOnly(date))
          }}
          timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
        />
        {current ? (
          <div className="border-t p-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-center"
              onClick={() => save("")}
            >
              Clear date
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

/**
 * A linked record's cell (a relation): the record's name as a button that
 * opens it. Without `onOpen` the name only shows.
 */
export function DatabaseLinkCell({
  label,
  children,
  onOpen,
  wrapped = false,
}: {
  /** What pressing it does, for screen readers, such as "Open Apple". */
  label: string
  children: ReactNode
  onOpen?: () => void
  wrapped?: boolean
}) {
  if (!onOpen) {
    return <DatabaseReadCell wrapped={wrapped}>{children}</DatabaseReadCell>
  }
  return (
    <DatabaseCellButton wrapped={wrapped} aria-label={label} onClick={onOpen}>
      <span className="truncate underline decoration-border underline-offset-4">
        {children}
      </span>
    </DatabaseCellButton>
  )
}

/**
 * A figure cell: quantities, prices, rates. Two ways to edit:
 * - `onChange`, live: every keystroke goes to the parent, as a draft
 *   document's line does (the parent validates and totals as you type).
 * - `onSave`, on leave or Enter, as a saved record's figure does.
 * A plain Enter saves the row (`onSave`) or the cell's form (`onChange`)
 * and keeps the focus here; Enter with a modifier passes through. Escape
 * puts back the figure the cell had when it was entered. Without either (or read only) it shows the
 * figure through `format`.
 */
export function DatabaseNumberCell({
  value,
  label,
  onChange,
  onSave,
  readOnly = false,
  format,
  placeholder,
  id,
  disabled = false,
  check,
}: {
  /** The figure as typed or stored ("" when blank). */
  value: string
  /** The column's name, for screen readers. */
  label: string
  onChange?: (next: string) => void
  onSave?: (next: string) => Promise<unknown> | void
  readOnly?: boolean
  /** How the figure reads when it only shows. */
  format?: (value: string) => ReactNode
  placeholder?: string
  id?: string
  /** Shown as a field but not editable for now, such as while saving. */
  disabled?: boolean
  /**
   * What is wrong with the typed (trimmed) figure, or null when it fits;
   * for a saved record's figure (`onSave`).
   */
  check?: (next: string) => string | null
}) {
  const scope = useContext(DatabaseCellContext)
  const noteId = useId()
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  /** The figure the last save refused, while it is still the draft. */
  const [refused, setRefused] = useState<string | null>(null)
  /** The figure when the cell was entered, for Escape. */
  const atFocus = useRef<string | null>(null)
  /** The text whose save is under way, numbered so a repeat of an older text keeps its own mark. */
  const saving = useRef<{ text: string; seq: number } | null>(null)
  const savedCount = useRef(0)
  const locked = readOnly || scope.readOnly || (!onChange && !onSave)

  if (locked) {
    return (
      <DatabaseReadCell numeric>
        {value === "" ? null : format ? format(value) : value}
      </DatabaseReadCell>
    )
  }

  const shown = onChange ? value : (draft ?? value)
  const note = !onChange && draft !== null && check ? check(draft.trim()) : null

  function save() {
    if (onChange || draft === null) return
    // What does not fit stays marked and is never sent.
    if (note !== null) return
    const next = draft.trim()
    if (next === value.trim() || !onSave) {
      setDraft(null)
      setRefused(null)
      return
    }
    if (saving.current?.text === next) return
    savedCount.current += 1
    const seq = savedCount.current
    saving.current = { text: next, seq }
    Promise.resolve()
      .then(() => onSave(next))
      .then(
        () =>
          setDraft((current) => (current?.trim() === next ? null : current)),
        // The typed text stays, marked as not saved, until it is
        // corrected, saved again or undone with Escape.
        (error: unknown) => {
          // A newer save's outcome describes the cell, not this one's.
          if (savedCount.current !== seq) return
          failed(error)
          setRefused(next)
        }
      )
      .finally(() => {
        // A newer text's save keeps its own mark.
        if (saving.current?.seq === seq) saving.current = null
      })
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      // Enter with a modifier is the page's own (a sheet's Cmd+Enter).
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return
      // A plain Enter saves and keeps the focus here: a saved record's
      // figure saves the row; a draft line's figure saves its form, as
      // Enter in any other field of that form does.
      // In a posting sheet, where only the footer button posts, Enter
      // does nothing, as in the sheet's other fields.
      event.preventDefault()
      if (onChange) {
        const form = event.currentTarget.form
        const key = event.nativeEvent
        queueMicrotask(() => {
          if (!enterKeptFromPosting(key)) form?.requestSubmit()
        })
      } else save()
      return
    }
    if (event.key !== "Escape") return
    if (onChange) {
      const before = atFocus.current
      if (before === null || before === value) return
      event.preventDefault()
      event.stopPropagation()
      onChange(before)
    } else if (draft !== null) {
      event.preventDefault()
      event.stopPropagation()
      setDraft(null)
      setRefused(null)
    }
  }

  const input = (
    <DatabaseCellInput
      id={id}
      value={shown}
      inputMode="decimal"
      aria-label={label}
      aria-invalid={
        scope.invalid ||
        note !== null ||
        (refused !== null && !onChange && draft?.trim() === refused) ||
        undefined
      }
      aria-describedby={note !== null ? noteId : scope.describedBy}
      placeholder={placeholder ?? "Empty"}
      numeric
      disabled={disabled}
      onFocus={() => {
        atFocus.current = value
        setFocused(true)
      }}
      onChange={(event) =>
        onChange ? onChange(event.target.value) : setDraft(event.target.value)
      }
      onBlur={() => {
        atFocus.current = null
        setFocused(false)
        save()
      }}
      onKeyDown={onKeyDown}
    />
  )
  return check && !onChange ? (
    <CellNote note={note} shown={focused} noteId={noteId}>
      {input}
    </CellNote>
  ) : (
    input
  )
}

/** A quantity: a figure that reads without trailing zeros. */
export function DatabaseQuantityCell(
  props: Omit<Parameters<typeof DatabaseNumberCell>[0], "format">
) {
  return <DatabaseNumberCell {...props} format={displayQuantity} />
}

/** An amount of money: a figure that reads in the shop's currency. */
export function DatabaseMoneyCell(
  props: Omit<Parameters<typeof DatabaseNumberCell>[0], "format">
) {
  return (
    <DatabaseNumberCell
      {...props}
      format={(value) => (
        <span className="font-medium">{formatMoney(value)}</span>
      )}
    />
  )
}

/** One choice of a picker cell; `keywords` also match the search. */
export type DatabasePickerOption = {
  value: string
  label: string
  keywords?: string
}

/**
 * A searchable choice cell, such as a line's item or device: type to
 * narrow the choices, pick with the arrows and Enter. It changes at once
 * through `onChange` ("" for none). Read only, it shows the chosen label.
 */
export function DatabasePickerCell({
  value,
  label,
  options,
  onChange,
  placeholder = "Choose",
  empty = "Nothing matches",
  disabled = false,
  readOnly = false,
  title = false,
  shown,
  id,
  emptyValueLabel,
}: {
  value: string
  /** The cell's name, for screen readers, such as "Item 2". */
  label: string
  options: readonly DatabasePickerOption[]
  /**
   * A first choice that clears the cell back to "", such as "No supplier".
   * Leave out when the cell must hold a choice.
   */
  emptyValueLabel?: string
  onChange?: (next: string) => void
  placeholder?: string
  /** What the list says when nothing matches the search. */
  empty?: ReactNode
  disabled?: boolean
  readOnly?: boolean
  /** The name column's cell: its text reads as the line's name. */
  title?: boolean
  /** How the choice reads when it only shows (defaults to its label). */
  shown?: ReactNode
  id?: string
}) {
  const scope = useContext(DatabaseCellContext)
  const optionLabel = (choice: string) =>
    options.find((option) => option.value === choice)?.label ?? ""
  const labelFor = (choice: string) =>
    choice === "" ? (emptyValueLabel ?? "") : optionLabel(choice)
  if (readOnly || scope.readOnly || !onChange) {
    return (
      <DatabaseReadCell>
        {shown ?? (optionLabel(value) || null)}
      </DatabaseReadCell>
    )
  }
  const values = options.map((option) => option.value)
  return (
    <Combobox<string>
      items={emptyValueLabel === undefined ? values : ["", ...values]}
      value={value || null}
      onValueChange={(next) => onChange(next ?? "")}
      itemToStringLabel={labelFor}
      filter={(choice, search) => {
        const needle = search.trim().toLocaleLowerCase()
        if (!needle) return true
        if (choice === "")
          return labelFor(choice).toLocaleLowerCase().includes(needle)
        const option = options.find((candidate) => candidate.value === choice)
        return `${option?.label ?? ""} ${option?.keywords ?? ""}`
          .toLocaleLowerCase()
          .includes(needle)
      }}
      disabled={disabled}
      autoHighlight
    >
      <ComboboxPrimitive.Input
        id={id}
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={scope.invalid || undefined}
        aria-describedby={scope.describedBy}
        render={<DatabaseCellInput primary={title} dir="auto" />}
        className="disabled:cursor-not-allowed"
      />
      <ComboboxContent>
        <ComboboxEmpty>{empty}</ComboboxEmpty>
        <ComboboxList>
          {(choice: string) => (
            <ComboboxItem key={choice} value={choice}>
              <bdi>{labelFor(choice)}</bdi>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

/**
 * A record's status as a read-only cell: the status chip in its tone, the
 * same colour its filter and board column use. It takes the place of the
 * old registers' status dot.
 */
export function DatabaseStatusCell({
  tone,
  children,
}: {
  tone: StatusTone
  children: string
}) {
  return (
    <DatabaseReadCell>
      <DatabaseStatusChip tone={tone}>{children}</DatabaseStatusChip>
    </DatabaseReadCell>
  )
}

/**
 * The status chip on its own, for a property row or a record's header:
 * the same chip `DatabaseStatusCell` shows in a table.
 */
export function DatabaseStatusChip({
  tone,
  children,
}: {
  tone: StatusTone
  children: string
}) {
  return (
    <OptionChip
      option={{ value: children, label: children, tone: databaseTone(tone) }}
    />
  )
}
