import {
  Activity01Icon,
  BarCode01Icon,
  Calendar03Icon,
  CheckmarkSquare02Icon,
  CircleArrowDown01Icon,
  HashtagIcon,
  IdIcon,
  Link01Icon,
  LinkSquare02Icon,
  Mail01Icon,
  Money03Icon,
  RulerIcon,
  SearchList01Icon,
  SigmaIcon,
  SmartPhone01Icon,
  Tag01Icon,
  TextIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import type { ReactNode } from "react"

import { MoneyText } from "@/components/money-text"
import { displayQuantity, formatMoney } from "@/lib/money"
import { formatPhone } from "@/lib/phone-number"
import { formatBusinessDate } from "@/lib/shop-time"
import type { StatusTone } from "@/lib/status-tones"

import {
  DatabaseCheckboxCell,
  DatabaseDateCell,
  DatabaseNumberCell,
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseStatusCell,
  DatabaseTagsCell,
  DatabaseTextCell,
} from "./database-cells"
import { DatabaseCellActions } from "./database-cell-actions"
import { defaultCellActions } from "./database-cell-actions-model"
import { DatabaseLinksCell, DatabaseLinksReadCell } from "./database-links"
import type { RecordLink } from "./database-links-model"
import type {
  DatabaseEdit,
  DatabaseRetype,
  DatabaseColumn,
  DatabaseColumnType,
  DatabaseOption,
  DatabaseValue,
} from "./database-model"

/*
 * Property types (DESIGN.md "Database views"): the one place that says how
 * each kind of column shows, edits, checks what is typed, sorts and
 * totals. A register names a property's type and where its value comes
 * from; `propertyColumn` builds the column. A change to a type here
 * reaches every register and record that uses it.
 */

export const PROPERTY_TYPES = {
  text: { label: "Text", icon: TextIcon, width: 200 },
  number: { label: "Number", icon: HashtagIcon, width: 120 },
  money: { label: "Price", icon: Money03Icon, width: 140 },
  quantity: { label: "Quantity", icon: RulerIcon, width: 120 },
  select: { label: "Select", icon: CircleArrowDown01Icon, width: 160 },
  multi_select: { label: "Tags", icon: Tag01Icon, width: 200 },
  status: { label: "Status", icon: Activity01Icon, width: 130 },
  date: { label: "Date", icon: Calendar03Icon, width: 150 },
  checkbox: { label: "Checkbox", icon: CheckmarkSquare02Icon, width: 110 },
  phone: { label: "Phone", icon: SmartPhone01Icon, width: 170 },
  email: { label: "Email", icon: Mail01Icon, width: 220 },
  url: { label: "Link", icon: Link01Icon, width: 220 },
  identifier: { label: "Code or serial", icon: BarCode01Icon, width: 160 },
  relation: { label: "Linked record", icon: LinkSquare02Icon, width: 180 },
  person: { label: "Person", icon: UserIcon, width: 180 },
  unique_id: { label: "ID", icon: IdIcon, width: 110 },
  lookup: { label: "Lookup", icon: SearchList01Icon, width: 200 },
  rollup: { label: "Rollup", icon: SigmaIcon, width: 130 },
} as const satisfies Record<
  string,
  { label: string; icon: IconSvgElement; width: number }
>

export type PropertyType = keyof typeof PROPERTY_TYPES

/** The types whose figures total in the footer and align to the end. */
const NUMERIC: ReadonlySet<PropertyType> = new Set([
  "number",
  "money",
  "quantity",
  "rollup",
])

type Save<R, V> = (row: R, next: V) => Promise<unknown> | void

/** What every property says, whatever its type. */
type Common<R> = {
  id: string
  label: string
  /** Defaults to the type's icon. */
  icon?: IconSvgElement
  /** Defaults to the type's width. */
  width?: number
  sortable?: boolean
  filter?: string
  group?: string
  hint?: string
  /** The values only show for this person; why (`DatabaseColumn.valueLock`). */
  valueLock?: string
  /**
   * Whether this row's value may change now, such as not on an archived
   * record. Only asked when the property has `save`.
   */
  editable?: (row: R) => boolean
  /** The footer and sort value, when it differs from what `read` gives. */
  value?: (row: R) => DatabaseValue
  /** How it reads on a card or list row, when the type's way is not it. */
  preview?: (row: R) => ReactNode
  /** A property the shop added itself: Edit property's panel. */
  edit?: DatabaseEdit
  /** A property the shop added itself: the types it may change to. */
  retype?: DatabaseRetype
  /** A property the shop added itself: renames it everywhere. */
  rename?: (name: string) => void
}

type TextLike<R> = Common<R> & {
  type: "text" | "phone" | "email" | "url" | "identifier"
  read: (row: R) => string | null | undefined
  /**
   * With `save` the cell is a field (locked when the row is not
   * editable); without it the value only shows.
   */
  save?: Save<R, string>
  /** A problem with what was typed, said to the person; else nothing. */
  check?: (row: R, next: string) => string | null | undefined
  /** Holds a scanned code, so the next scan replaces it, never adds to it. */
  scanned?: boolean
}

type Figure<R> = Common<R> & {
  type: "number" | "money" | "quantity"
  /** The figure as stored, such as "12.50"; blank when there is none. */
  read: (row: R) => string | null | undefined
  save?: Save<R, string>
  check?: (row: R, next: string) => string | null | undefined
  /** What shows when there is no figure, such as "Manual". */
  empty?: ReactNode
}

type Choice<R> = Common<R> & {
  type: "select"
  read: (row: R) => string | null | undefined
  /** The choices, which may depend on the row. */
  options: readonly DatabaseOption[] | ((row: R) => readonly DatabaseOption[])
  save?: Save<R, string>
}

type Tags<R> = Common<R> & {
  type: "multi_select"
  read: (row: R) => readonly string[]
  options: readonly DatabaseOption[] | ((row: R) => readonly DatabaseOption[])
  save?: Save<R, string[]>
}

type Status<R> = Common<R> & {
  type: "status"
  /** Status follows what happened to the record, so it only shows. */
  read: (row: R) => { tone: StatusTone; label: string } | null
}

type DateOf<R> = Common<R> & {
  type: "date"
  read: (row: R) => string | null | undefined
  /** Defaults to the shop's business date. */
  format?: (value: string) => string
  /** With `save` the cell picks a date; "" clears it. */
  save?: Save<R, string>
}

type Tick<R> = Common<R> & {
  type: "checkbox"
  read: (row: R) => boolean
  save?: Save<R, boolean>
}

type Relation<R> = Common<R> & {
  type: "relation"
  /** The linked record or records; null or none when nothing is linked. */
  read: (row: R) => RecordLink | readonly RecordLink[] | null
  /** With `save`, finds the records it may link to by name. */
  search?: (text: string, row: R) => Promise<readonly RecordLink[]>
  /** Saves the whole set of linked records. */
  save?: Save<R, RecordLink[]>
}

type Person<R> = Common<R> & {
  type: "person"
  /** The people named, each by id and name. */
  read: (row: R) => readonly { id: string; label: string }[]
  /** With `save`, finds the shop's staff by name. */
  search?: (text: string) => Promise<readonly { id: string; label: string }[]>
  /** Saves the whole set of people. */
  save?: Save<R, { id: string; label: string }[]>
}

type UniqueId<R> = Common<R> & {
  type: "unique_id"
  /** The record's number as text, such as "12"; filled in by itself. */
  read: (row: R) => string | null | undefined
  /** Shown before the number with a hyphen, such as "INV" for INV-12. */
  prefix?: string | null
}

/**
 * What a linked record shows through a lookup, one value per linked
 * record, in link order. Kawave works it out, so it only shows.
 */
type Lookup<R> = Common<R> & {
  type: "lookup"
  read: (row: R) => readonly string[]
  /** The values are amounts of money. */
  money?: boolean
}

/**
 * A rollup's count, sum, average, least or most over the linked records,
 * as stored figures read ("12.50"). Kawave works it out, so it only shows.
 */
type Rollup<R> = Common<R> & {
  type: "rollup"
  read: (row: R) => string | null | undefined
  /** The figure is an amount of money. */
  money?: boolean
}

export type PropertySpec<R> =
  | TextLike<R>
  | Figure<R>
  | Choice<R>
  | Tags<R>
  | Status<R>
  | DateOf<R>
  | Tick<R>
  | Relation<R>
  | Person<R>
  | UniqueId<R>
  | Lookup<R>
  | Rollup<R>

const FIGURE = /^-?\d+(\.\d+)?$/
const WEB_LINK = /^https?:\/\/\S+$/i
const EMAIL = /^\S+@\S+\.\S+$/

/**
 * What is wrong with a typed value for its type, or null. Blank is
 * always allowed: it clears the value. A property's own `check` runs
 * after this one.
 */
export function propertyProblem(
  type: PropertyType,
  next: string
): string | null {
  if (!next) return null
  switch (type) {
    case "number":
    case "quantity":
      return FIGURE.test(next) ? null : "Enter a number."
    case "money":
      return FIGURE.test(next) ? null : "Enter an amount, such as 25.50."
    case "email":
      return EMAIL.test(next) ? null : "Enter an email address."
    case "url":
      return WEB_LINK.test(next)
        ? null
        : "Enter a link that starts with https://."
    default:
      return null
  }
}

function optionsOf<R>(
  options:
    | readonly DatabaseOption[]
    | ((row: R) => readonly DatabaseOption[])
    | undefined,
  row: R
): readonly DatabaseOption[] {
  if (!options) return []
  return typeof options === "function" ? options(row) : options
}

/** The type's check, then the property's: what the cell marks as typed. */
function problemOf<R>(
  spec: TextLike<R> | Figure<R>,
  row: R
): (next: string) => string | null {
  return (next) =>
    propertyProblem(spec.type, next) ?? spec.check?.(row, next) ?? null
}

/**
 * Saves what fits; the cell already marks and holds back what does not,
 * so this only stops a value that reached it some other way.
 */
function checked<R>(
  spec: TextLike<R> | Figure<R>,
  row: R
): ((next: string) => Promise<unknown> | void) | undefined {
  const { save } = spec
  if (!save || (spec.editable && !spec.editable(row))) return undefined
  const problem = problemOf(spec, row)
  return (next) => {
    const found = problem(next)
    if (found) throw new Error(found)
    return save(row, next)
  }
}

function saver<R, V>(
  spec: Common<R> & { save?: Save<R, V> },
  row: R
): ((next: V) => Promise<unknown> | void) | undefined {
  const { save } = spec
  if (!save || (spec.editable && !spec.editable(row))) return undefined
  return (next) => save(row, next)
}

function figureShown(type: Figure<never>["type"], value: string): ReactNode {
  if (type === "money") return <MoneyText value={value} />
  return type === "quantity" ? displayQuantity(value) : value
}

function figureValue(value: string | null | undefined): number | null {
  if (!value) return null
  const figure = Number(value)
  return Number.isFinite(figure) ? figure : null
}

/** The type's own parts of a column: value, cell and card preview. */
function typeParts<R>(
  spec: PropertySpec<R>
): Pick<DatabaseColumn<R>, "value" | "cell" | "preview" | "format"> {
  switch (spec.type) {
    case "text":
    case "phone":
    case "email":
    case "url":
    case "identifier": {
      const { type, label } = spec
      const text = (row: R) => spec.read(row) ?? ""
      // Codes, numbers and addresses read left to right in any language.
      const ltr = type !== "text"
      const input = type === "phone" ? "tel" : type === "email" ? "email" : null
      return {
        value: text,
        preview:
          type === "phone"
            ? (row) => (text(row) ? formatPhone(text(row)) : null)
            : undefined,
        cell: (row, wrapped) => {
          const value = text(row)
          const shown = type === "phone" && value ? formatPhone(value) : value
          const cell = spec.save ? (
            <DatabaseTextCell
              type={input ?? undefined}
              value={value}
              label={label}
              wrapped={input ? false : wrapped}
              onSave={checked(spec, row)}
              check={problemOf(spec, row)}
              scanned={spec.scanned}
            />
          ) : (
            <DatabaseReadCell wrapped={wrapped}>
              {value ? <bdi dir={ltr ? "ltr" : undefined}>{shown}</bdi> : null}
            </DatabaseReadCell>
          )
          // Phones, emails and links carry Copy and the ways to reach them.
          return type === "phone" || type === "email" || type === "url" ? (
            <DatabaseCellActions
              actions={defaultCellActions(type, value)}
              name={shown}
            >
              {cell}
            </DatabaseCellActions>
          ) : (
            cell
          )
        },
      }
    }
    case "number":
    case "money":
    case "quantity": {
      const { type, label, empty } = spec
      const shown = (row: R) => {
        const value = spec.read(row)
        return value ? figureShown(type, value) : (empty ?? null)
      }
      return {
        value: (row) => figureValue(spec.read(row)),
        format:
          type === "money"
            ? (value) => formatMoney(String(value))
            : type === "quantity"
              ? (value) => displayQuantity(String(value))
              : undefined,
        // A card says nothing for a zero figure.
        preview: (row) => (figureValue(spec.read(row)) ? shown(row) : null),
        // A locked figure reads as one that only shows, with its `empty`.
        cell: (row) => {
          const onSave = checked(spec, row)
          return onSave ? (
            <DatabaseNumberCell
              value={spec.read(row) ?? ""}
              label={label}
              format={(value) => figureShown(type, value)}
              onSave={onSave}
              check={problemOf(spec, row)}
            />
          ) : (
            <DatabaseReadCell numeric>{shown(row)}</DatabaseReadCell>
          )
        },
      }
    }
    case "select": {
      const { label } = spec
      const current = (row: R) => spec.read(row) ?? ""
      return {
        value: current,
        preview: (row) => {
          const value = current(row)
          if (!value) return null
          return (
            optionsOf(spec.options, row).find(
              (option) => option.value === value
            )?.label ?? null
          )
        },
        cell: (row, wrapped) => {
          const onSave = saver(spec, row)
          return (
            <DatabaseSelectCell
              value={current(row)}
              label={label}
              options={optionsOf(spec.options, row)}
              wrapped={wrapped}
              readOnly={!onSave}
              onSave={onSave}
            />
          )
        },
      }
    }
    case "multi_select": {
      const { label } = spec
      return {
        value: (row) => spec.read(row),
        preview: (row) => {
          const chosen = spec.read(row)
          return (
            optionsOf(spec.options, row)
              .filter((option) => chosen.includes(option.value))
              .map((option) => option.label)
              .join(", ") || null
          )
        },
        cell: (row, wrapped) => (
          <DatabaseTagsCell
            value={spec.read(row)}
            label={label}
            options={optionsOf(spec.options, row)}
            wrapped={wrapped}
            onSave={saver(spec, row)}
          />
        ),
      }
    }
    case "status":
      return {
        value: (row) => spec.read(row)?.label ?? "",
        preview: (row) => spec.read(row)?.label ?? null,
        cell: (row) => {
          const status = spec.read(row)
          return status ? (
            <DatabaseStatusCell tone={status.tone}>
              {status.label}
            </DatabaseStatusCell>
          ) : (
            <DatabaseReadCell>{null}</DatabaseReadCell>
          )
        },
      }
    case "date": {
      const format =
        spec.format ?? ((value: string) => formatBusinessDate(value))
      const shown = (row: R) => {
        const value = spec.read(row)
        return value ? format(value) : null
      }
      return {
        value: (row) => spec.read(row) ?? null,
        preview: shown,
        cell: (row) => {
          const onSave = saver(spec, row)
          return onSave ? (
            <DatabaseDateCell
              value={spec.read(row) ?? ""}
              label={spec.label}
              format={format}
              onSave={onSave}
            />
          ) : (
            <DatabaseReadCell>{shown(row)}</DatabaseReadCell>
          )
        },
      }
    }
    case "checkbox": {
      const { label } = spec
      return {
        value: (row) => (spec.read(row) ? "Yes" : ""),
        preview: (row) => (spec.read(row) ? "Yes" : null),
        cell: (row) => (
          <DatabaseCheckboxCell
            value={spec.read(row)}
            label={label}
            onSave={saver(spec, row)}
          />
        ),
      }
    }
    case "relation": {
      const { label, search } = spec
      const links = (row: R): readonly RecordLink[] => {
        const linked = spec.read(row)
        if (!linked) return []
        return "id" in linked ? [linked] : linked
      }
      const names = (row: R) =>
        links(row)
          .map((link) => link.label)
          .join(", ")
      return {
        value: names,
        preview: (row) => names(row) || null,
        cell: (row, wrapped) => {
          const onSave = search ? saver(spec, row) : undefined
          if (onSave && search) {
            return (
              <DatabaseLinksCell
                id={spec.id}
                links={links(row)}
                label={label}
                search={(text) => search(text, row)}
                wrapped={wrapped}
                onSave={onSave}
              />
            )
          }
          return <DatabaseLinksReadCell links={links(row)} wrapped={wrapped} />
        },
      }
    }
    case "person": {
      const { label, search } = spec
      // A person has no record page here, so each shows as plain words.
      const people = (row: R): RecordLink[] =>
        spec.read(row).map((person) => ({ id: person.id, label: person.label }))
      const names = (row: R) =>
        people(row)
          .map((person) => person.label)
          .join(", ")
      return {
        value: names,
        preview: (row) => names(row) || null,
        cell: (row, wrapped) => {
          const onSave = search ? saver(spec, row) : undefined
          if (onSave && search) {
            return (
              <DatabaseLinksCell
                id={spec.id}
                links={people(row)}
                label={label}
                find="Find a person"
                search={async (text) =>
                  (await search(text)).map((person) => ({
                    id: person.id,
                    label: person.label,
                  }))
                }
                wrapped={wrapped}
                onSave={(next) =>
                  onSave(
                    next.map(({ id, label: name }) => ({ id, label: name }))
                  )
                }
              />
            )
          }
          return <DatabaseLinksReadCell links={people(row)} wrapped={wrapped} />
        },
      }
    }
    case "unique_id": {
      const shown = (row: R) => {
        const number = spec.read(row)
        if (!number) return null
        return spec.prefix ? `${spec.prefix}-${number}` : number
      }
      return {
        value: (row) => figureValue(spec.read(row)),
        format: (value) =>
          spec.prefix ? `${spec.prefix}-${value}` : String(value),
        preview: shown,
        // Filled in by itself, so it only shows.
        cell: (row) => (
          <DatabaseReadCell numeric>
            {shown(row) ? <bdi dir="ltr">{shown(row)}</bdi> : null}
          </DatabaseReadCell>
        ),
      }
    }
    case "lookup": {
      const { money } = spec
      const names = (row: R) =>
        spec
          .read(row)
          .map((value) => (money ? formatMoney(value) : value))
          .join(", ")
      return {
        value: names,
        preview: (row) => names(row) || null,
        // Worked out from the linked records, so it only shows.
        cell: (row, wrapped) => (
          <DatabaseReadCell wrapped={wrapped}>
            {names(row) || null}
          </DatabaseReadCell>
        ),
      }
    }
    case "rollup": {
      const type = spec.money ? "money" : "number"
      const shown = (row: R) => {
        const value = spec.read(row)
        return value ? figureShown(type, value) : null
      }
      return {
        value: (row) => figureValue(spec.read(row)),
        format: spec.money ? (value) => formatMoney(String(value)) : undefined,
        preview: (row) => (figureValue(spec.read(row)) ? shown(row) : null),
        // Worked out from the linked records, so it only shows.
        cell: (row) => (
          <DatabaseReadCell numeric>{shown(row)}</DatabaseReadCell>
        ),
      }
    }
  }
}

/**
 * The database engine's type for a property type: Tags are `tags`, people
 * and a lookup's values filter by name like linked records, and an ID or a
 * rollup like a number.
 */
export function propertyColumnType(type: PropertyType): DatabaseColumnType {
  switch (type) {
    case "multi_select":
      return "tags"
    case "person":
    case "lookup":
      return "relation"
    case "unique_id":
    case "rollup":
      return "number"
    default:
      return type
  }
}

/**
 * What the engine needs beyond the column's value to filter and sort by
 * type: the choices of a select or tags property (when they do not depend
 * on the row) and a relation's linked names as a list.
 */
function typedParts<R>(
  spec: PropertySpec<R>
): Pick<DatabaseColumn<R>, "options" | "filterValue"> {
  switch (spec.type) {
    case "select":
    case "multi_select":
      return typeof spec.options === "function" ? {} : { options: spec.options }
    case "relation":
      return {
        filterValue: (row) => {
          const linked = spec.read(row)
          if (!linked) return []
          return ("id" in linked ? [linked] : linked).map((link) => link.label)
        },
      }
    case "person":
      return {
        filterValue: (row) => spec.read(row).map((person) => person.label),
      }
    case "lookup":
      return { filterValue: (row) => [...spec.read(row)] }
    default:
      return {}
  }
}

/** A register's column for one property, built from its type. */
export function propertyColumn<R>(spec: PropertySpec<R>): DatabaseColumn<R> {
  const kind = PROPERTY_TYPES[spec.type]
  const parts = typeParts(spec)
  const moneyRollup = spec.type === "rollup" && spec.money === true
  return {
    id: spec.id,
    label: spec.label,
    icon: spec.icon ?? kind.icon,
    width: spec.width ?? kind.width,
    // The typed rules, sort and grouping of the database engine.
    type: moneyRollup ? "money" : propertyColumnType(spec.type),
    ...typedParts(spec),
    ...(NUMERIC.has(spec.type) ? { numeric: true } : {}),
    // A money property's footer is worked exactly on decimal strings.
    ...(spec.type === "money" || moneyRollup ? { money: true } : {}),
    ...(parts.format ? { format: parts.format } : {}),
    ...(spec.sortable ? { sortable: true } : {}),
    ...(spec.filter ? { filter: spec.filter } : {}),
    ...(spec.group ? { group: spec.group } : {}),
    ...(spec.hint ? { hint: spec.hint } : {}),
    ...(spec.valueLock ? { valueLock: spec.valueLock } : {}),
    ...(spec.edit ? { edit: spec.edit } : {}),
    ...(spec.retype ? { retype: spec.retype } : {}),
    ...(spec.rename ? { rename: spec.rename } : {}),
    propertyType: spec.type,
    value: spec.value ?? parts.value,
    cell: parts.cell,
    ...((spec.preview ?? parts.preview)
      ? { preview: spec.preview ?? parts.preview }
      : {}),
  }
}
