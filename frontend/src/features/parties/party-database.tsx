import {
  ArchiveIcon,
  UserCircleIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { DatabaseTextCell } from "@/components/database/database-cells"
import type {
  DatabaseColumn,
  DatabaseFilter,
  DatabaseGroup,
  DatabaseOption,
  DatabaseRule,
} from "@/components/database/database-model"
import { propertyColumn } from "@/components/database/database-property"
import { Badge } from "@/components/ui/badge"
import {
  partyEntityType,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { formatPostedOn } from "@/lib/posted-on"
import type { Party } from "@/lib/types"

import { PartyAvatar } from "./party-avatar"
import type { PartyFieldEdit } from "./party-request"
import { profileProblem, type PartyRecordKind } from "./party-sheet-model"

/*
 * What the Customers and Suppliers databases share (DESIGN.md "Database
 * views"): the name, status, type, contact and text columns, the Status
 * and Type filters and boards, the Status and Type rules the server
 * applies, and how a party reads on a card. Each register adds its own
 * columns, such as a customer's balance or a supplier's terms.
 */

/** Search wording shared by both registers: they search the same fields. */
export const PARTY_SEARCH_PLACEHOLDER = "Find name, phone, email or contact"

export const TYPE_OPTIONS: readonly DatabaseOption[] = [
  { value: "person", label: "Person", tone: "info" },
  { value: "company", label: "Company", tone: "warning" },
]

export const STATUS_OPTIONS: readonly DatabaseOption[] = [
  { value: "active", label: "Active", tone: "success" },
  { value: "archived", label: "Archived", tone: "secondary" },
]

/** How a register may change its parties. */
export type PartyEditing<R extends Party> = {
  /** May change parties (the contacts permission). */
  canEdit: boolean
  save: (row: R, edit: PartyFieldEdit) => Promise<unknown>
}

const NOUN: Record<PartyRecordKind, string> = {
  customer: "customer",
  supplier: "supplier",
}

/** The Type a party groups under: unclassified ones read as people. */
export function partyTypeOf(row: Party) {
  return partyEntityType(row) === "company" ? "company" : "person"
}

/** Active or Archived, as the Status column and board read a party. */
export function partyStatusOf(row: Party) {
  return row.is_active ? "active" : "archived"
}

/** Archived parties only show; the rest edit for people who may. */
function editableFor<R extends Party>({ canEdit }: PartyEditing<R>) {
  return (row: R) => canEdit && row.is_active
}

export function partyStatusFilter(): DatabaseFilter {
  return {
    id: "status",
    label: "Status",
    icon: ArchiveIcon,
    anyLabel: "Active",
    options: [{ value: "archived", label: "Archived" }],
  }
}

export function partyTypeFilter(): DatabaseFilter {
  return {
    id: "type",
    label: "Type",
    icon: UserCircleIcon,
    anyLabel: "Any type",
    options: TYPE_OPTIONS,
  }
}

/** The Type board: moving a card makes the party a person or a company. */
export function partyTypeGroup<R extends Party>(
  kind: PartyRecordKind,
  editing: PartyEditing<R>
): DatabaseGroup<R> {
  return {
    id: "type",
    label: "Type",
    icon: UserCircleIcon,
    options: TYPE_OPTIONS,
    of: partyTypeOf,
    move: editing.canEdit
      ? (row, to) =>
          editing.save(row, {
            field: "entity_type",
            value: to === "company" ? "company" : "person",
          })
      : undefined,
    locked: `Only people who may change ${NOUN[kind]}s can move them`,
  }
}

/**
 * The Status board: a lane each for active and archived parties, each
 * loading its own pages. Archiving and restoring ask first on the record,
 * so cards do not move between them.
 */
export function partyStatusGroup<R extends Party>(
  kind: PartyRecordKind
): DatabaseGroup<R> {
  return {
    id: "status",
    label: "Status",
    icon: ArchiveIcon,
    options: STATUS_OPTIONS,
    of: partyStatusOf,
    locked: `Archive or restore a ${NOUN[kind]} from its record`,
  }
}

/** Whether a party is active or archived; it changes on the record. */
export function partyStatusColumn<R extends Party>(): DatabaseColumn<R> {
  return {
    ...propertyColumn<R>({
      type: "status",
      id: "status",
      label: "Status",
      icon: ArchiveIcon,
      width: 120,
      read: (row) =>
        row.is_active
          ? { tone: "success", label: "Active" }
          : { tone: "muted", label: "Archived" },
    }),
    options: STATUS_OPTIONS,
    filterValue: partyStatusOf,
  }
}

/** The one choice of an "is any of" or "is none of" rule; else null. */
function oneChoice(rule: DatabaseRule) {
  if (rule.op !== "any_of" && rule.op !== "none_of") return null
  const value = rule.value
  if (!Array.isArray(value) || value.length !== 1) return null
  return { value: String(value[0]), not: rule.op === "none_of" }
}

/**
 * Whether the server applies a rule on the shared Status or Type column:
 * one choice, kept or left out (`status` and `entity_type` take one
 * value). Other rules on them stay on the loaded rows.
 */
export function partyRuleServed(rule: DatabaseRule): boolean {
  const one = oneChoice(rule)
  if (!one) return false
  if (rule.column === "status")
    return STATUS_OPTIONS.some((option) => option.value === one.value)
  if (rule.column === "type")
    return TYPE_OPTIONS.some((option) => option.value === one.value)
  return false
}

/**
 * The Status and Type a view asks the server for: the chips' choice,
 * replaced by the view's served rules on those columns. Without either,
 * a register shows its active parties of every type.
 */
export function partyServerChoices(
  chosen: Record<string, string[]>,
  served: readonly DatabaseRule[]
): {
  archived: boolean
  /** The view picks Active or Archived itself (a Status board then keeps
   * to that lane). */
  statusChosen: boolean
  type: "person" | "company" | undefined
} {
  let archived = chosen.status?.[0] === "archived"
  let statusChosen = Boolean(chosen.status?.length)
  const chip = chosen.type?.[0]
  let type: "person" | "company" | undefined =
    chip === "person" || chip === "company" ? chip : undefined
  for (const rule of served) {
    const one = oneChoice(rule)
    if (!one) continue
    if (rule.column === "status") {
      archived = (one.value === "archived") !== one.not
      statusChosen = true
    } else if (rule.column === "type") {
      const company = (one.value === "company") !== one.not
      type = company ? "company" : "person"
    }
  }
  return { archived, statusChosen, type }
}

/** The title column: picture, name and the other role's badge. */
export function partyNameColumn<R extends Party>(
  kind: PartyRecordKind,
  editing: PartyEditing<R>
): DatabaseColumn<R> {
  const editable = editableFor(editing)
  const label = kind === "customer" ? "Customer" : "Supplier"
  return {
    id: "name",
    label,
    icon: UserIcon,
    width: 260,
    title: true,
    type: "text",
    sortable: true,
    value: (row) => row.display_name,
    cell: (row, wrapped) => {
      const otherRole = kind === "customer" ? row.is_supplier : row.is_customer
      return (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <PartyAvatar party={row} size="sm" />
          <DatabaseTextCell
            title
            value={row.display_name}
            label={label}
            wrapped={wrapped}
            onSave={
              editable(row)
                ? (value) => {
                    if (!value) throw new Error(`A ${NOUN[kind]} needs a name.`)
                    return editing.save(row, { field: "display_name", value })
                  }
                : undefined
            }
          />
          {otherRole ? (
            <span className="shrink-0 pe-2 max-xl:hidden">
              <Badge variant="outline">{otherRoleLabel(kind)}</Badge>
            </span>
          ) : null}
        </span>
      )
    },
  }
}

function otherRoleLabel(kind: PartyRecordKind) {
  return kind === "customer" ? "Also a supplier" : "Also a customer"
}

/**
 * The Type column. An unclassified party filters as a person, as the
 * server's type filter and the Type board read it.
 */
export function partyTypeColumn<R extends Party>(
  editing: PartyEditing<R>
): DatabaseColumn<R> {
  const column = propertyColumn<R>({
    type: "select",
    id: "type",
    label: "Type",
    icon: UserCircleIcon,
    width: 130,
    filter: "type",
    group: "type",
    options: TYPE_OPTIONS,
    read: (row) => {
      const type = partyEntityType(row)
      return type === "unknown" ? "" : type
    },
    preview: (row) => (partyTypeOf(row) === "company" ? "Company" : "Person"),
    editable: editableFor(editing),
    save: (row, value) =>
      editing.save(row, {
        field: "entity_type",
        value: value === "company" ? "company" : "person",
      }),
  })
  return { ...column, filterValue: partyTypeOf }
}

/** The party's own mobile or email, edited in place. */
export function partyContactColumn<R extends Party>(
  field: "phone" | "email",
  editing: PartyEditing<R>
): DatabaseColumn<R> {
  return propertyColumn<R>({
    type: field,
    id: field,
    label: field === "phone" ? "Mobile" : "Email",
    read: (row) => row[field],
    editable: editableFor(editing),
    save: (row, value) => editing.save(row, { field, value }),
  })
}

type TextField = keyof PartyCommercialProfile | "notes"

/**
 * A text field edited in place. Business details are checked as the
 * record's own fields check them, such as a contact email's shape.
 */
export function partyTextColumn<R extends Party>(
  column: {
    id: string
    label: string
    icon: DatabaseColumn<R>["icon"]
    field: Exclude<TextField, "map_url">
    width?: number
    type?: "tel" | "email"
  },
  editing: PartyEditing<R>
): DatabaseColumn<R> {
  const { id, label, icon, field, width = 200, type } = column
  return propertyColumn<R>({
    type: type === "tel" ? "phone" : (type ?? "text"),
    id,
    label,
    icon,
    width,
    read: (row) => row[field],
    check: (row: R, value: string) =>
      field === "notes" ? null : profileProblem(row, field, value),
    editable: editableFor(editing),
    save: (row: R, value: string) => editing.save(row, { field, value }),
  })
}

export function partyAddedColumn<R extends Party>(): DatabaseColumn<R> {
  return propertyColumn<R>({
    type: "date",
    id: "added",
    label: "Added",
    width: 140,
    sortable: true,
    read: (row) => row.created_at,
    format: formatPostedOn,
  })
}

/** How a party reads on a card or a list row. */
export function partyFace(kind: PartyRecordKind) {
  return (row: Party) => {
    const otherRole = kind === "customer" ? row.is_supplier : row.is_customer
    return {
      title: row.display_name,
      leading: <PartyAvatar party={row} size="sm" />,
      subtitle: otherRole ? otherRoleLabel(kind) : undefined,
      muted: !row.is_active,
    }
  }
}
