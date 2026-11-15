import {
  Alert02Icon,
  Building03Icon,
  Clock01Icon,
  IdIcon,
  Location01Icon,
  Note01Icon,
  UserGroupIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import {
  customRulesToQuery,
  customSortOf,
} from "@/components/database/database-custom-properties"
import { splitRules } from "@/components/database/database-engine"
import {
  copyAs,
  makeView,
  viewRules,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseRule,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { propertyColumn } from "@/components/database/database-property"
import type {
  CustomerRegisterRow,
  CustomerSort,
  CustomerSortKey,
} from "@/lib/types"

import type { CustomerRegisterQuery } from "./customer-register-query"
import { CUSTOMER_BALANCES, CUSTOMER_TYPES } from "./customer-register-search"
import { customerBalanceLabel } from "./customer-register-views"
import {
  partyAddedColumn,
  partyContactColumn,
  partyFace,
  partyNameColumn,
  partyRuleServed,
  partyServerChoices,
  partyStatusColumn,
  partyStatusFilter,
  partyStatusGroup,
  partyTextColumn,
  partyTypeColumn,
  partyTypeFilter,
  partyTypeGroup,
  type PartyEditing,
} from "./party-database"

/*
 * The Customers register as a shared database (DESIGN.md "Database
 * views"): its columns, filters, groupings and the views it starts with.
 * Filters, rules the server can apply and the first sort key go to the
 * server; other rules and later sort keys order the loaded rows. A view
 * keeps them in this browser.
 */

type Row = CustomerRegisterRow

export const CUSTOMER_VIEWS_STORAGE_KEY = "kawave.customers.views.v1"

const SECONDARY_COLUMNS = [
  "status",
  "overdue",
  "contact",
  "legal",
  "address",
  "notes",
  "added",
]

export const DEFAULT_CUSTOMER_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All customers",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: [...SECONDARY_COLUMNS, "type", "email", "group", "activity"],
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "balance",
    hidden: [...SECONDARY_COLUMNS, "type", "email", "group", "balance"],
  }),
  makeView({
    id: "archived",
    name: "Archived",
    layout: "table",
    filters: { status: ["archived"] },
    hidden: SECONDARY_COLUMNS,
  }),
]

const BALANCE_TONE = {
  overdue: "warning",
  owing: "secondary",
  settled: "success",
} as const

export const BALANCE_OPTIONS: readonly DatabaseOption[] = CUSTOMER_BALANCES.map(
  (value) => ({
    value,
    label: customerBalanceLabel(value),
    tone: BALANCE_TONE[value],
  })
)

/** The column a server sort key belongs to, and back. */
const SORT_COLUMNS: Record<string, CustomerSortKey> = {
  name: "name",
  owed: "owed",
  activity: "activity",
  added: "added",
}

export function customerSortOf(sort: DatabaseSort | null): CustomerSort {
  const key = sort ? SORT_COLUMNS[sort.column] : undefined
  return key && sort ? `${key}_${sort.dir}` : "name_asc"
}

/** The chosen options of an "is any of" or "is none of" rule. */
function ruleChoices(rule: DatabaseRule): string[] | null {
  if (rule.op !== "any_of" && rule.op !== "none_of") return null
  return Array.isArray(rule.value) ? rule.value.map(String) : null
}

/** The balances a Balance rule keeps; none when it keeps every one. */
function balancesOf(rule: DatabaseRule) {
  const chosen = ruleChoices(rule)
  if (!chosen) return null
  const kept = CUSTOMER_BALANCES.filter(
    (state) => chosen.includes(state) !== (rule.op === "none_of")
  )
  return kept.length ? kept : null
}

/**
 * Whether the server applies a rule (`serverRuleColumns`): one Status or
 * Type, Balances as a list (`balance` takes several), and one Group. Every
 * other rule on a built-in column filters the loaded rows.
 */
export function customerRuleServed(
  rule: DatabaseRule,
  column: DatabaseColumn<Row>
): boolean {
  if (column.id === "balance") return balancesOf(rule) !== null
  if (column.id === "group") {
    const chosen = ruleChoices(rule)
    return rule.op === "any_of" && chosen?.length === 1
  }
  return partyRuleServed(rule)
}

/**
 * The server query a view asks for: the chips, then the rules the
 * server applies on `columns` (the view's, from `serverRuleColumns`), the
 * first sort key and the shop's own properties' filters and sort. A
 * customer without a type counts as a person, as the server's type filter
 * does.
 */
export function customerQueryOf(
  view: DatabaseView,
  settledSearch: string,
  books: boolean,
  columns: readonly DatabaseColumn<Row>[]
): CustomerRegisterQuery {
  const chosen = view.filters
  const served = splitRules(viewRules(view), columns).server
  const { archived, statusChosen, type } = partyServerChoices(chosen, served)
  let balance: readonly (typeof CUSTOMER_BALANCES)[number][] =
    CUSTOMER_BALANCES.filter((state) => chosen.balance?.includes(state))
  let group = books ? chosen.group?.[0] || undefined : undefined
  for (const rule of served) {
    if (rule.column === "balance") {
      const kept = balancesOf(rule) ?? CUSTOMER_BALANCES
      const within = balance.length ? balance : CUSTOMER_BALANCES
      // Rules that leave no balance at all keep the narrowest one sent.
      const both = within.filter((state) => kept.includes(state))
      balance = both.length ? both : kept
    } else if (rule.column === "group" && books) {
      group = ruleChoices(rule)?.[0] ?? group
    }
  }
  return {
    archived,
    statusChosen,
    settledSearch,
    balance,
    type: CUSTOMER_TYPES.find((option) => option === type),
    group,
    sort: customerSortOf(view.sort),
    cpFilters: customRulesToQuery(served, columns).filters,
    cpSort: customSortOf(view, columns),
  }
}

export function customerFilters(
  groupOptions: readonly DatabaseOption[] | null
): DatabaseFilter[] {
  return [
    partyStatusFilter(),
    {
      id: "balance",
      label: "Balance",
      icon: Wallet01Icon,
      multiple: true,
      options: BALANCE_OPTIONS,
    },
    partyTypeFilter(),
    ...(groupOptions
      ? [
          {
            id: "group",
            label: "Group",
            icon: UserGroupIcon,
            anyLabel: "Any group",
            options: groupOptions,
          },
        ]
      : []),
  ]
}

type Editing = PartyEditing<Row> & {
  /** Customer groups, for the books roles; null hides them. */
  groupOptions: readonly DatabaseOption[] | null
}

export function customerGroups(editing: Editing): DatabaseGroup<Row>[] {
  const { canEdit, groupOptions, save } = editing
  return [
    {
      id: "balance",
      label: "Balance",
      icon: Wallet01Icon,
      options: BALANCE_OPTIONS,
      of: (row) => row.balance,
      locked: "Balances follow invoices and payments",
    },
    partyTypeGroup("customer", editing),
    partyStatusGroup("customer"),
    ...(groupOptions
      ? [
          {
            id: "group",
            label: "Group",
            icon: UserGroupIcon,
            options: [{ value: "", label: "No group" }, ...groupOptions],
            of: (row: Row) => row.customer_group_id ?? "",
            move: canEdit
              ? (row: Row, to: string) =>
                  save(row, { field: "customer_group_id", value: to })
              : undefined,
            locked: "Only people who may change customers can move them",
          },
        ]
      : []),
  ]
}

/**
 * Every Customers column. Names and contact details edit in place for
 * people who may change customers; archived customers and the figures the
 * server works out (balance, owed, activity) only show.
 */
export function customerColumns(editing: Editing): DatabaseColumn<Row>[] {
  const { canEdit, groupOptions, save } = editing
  const editable = (row: Row) => canEdit && row.is_active
  return copyAs(
    "customer",
    [
      partyNameColumn("customer", editing),
      partyStatusColumn<Row>(),
      partyTypeColumn(editing),
      partyContactColumn("phone", editing),
      partyContactColumn("email", editing),
      ...(groupOptions
        ? [
            {
              ...propertyColumn<Row>({
                type: "select",
                id: "group",
                label: "Group",
                icon: UserGroupIcon,
                filter: "group",
                group: "group",
                read: (row) => row.customer_group_id,
                value: (row) => row.customer_group_name ?? "",
                // A group since removed from the list still shows its name.
                options: (row) => {
                  const current = row.customer_group_id ?? ""
                  const known = groupOptions.some((o) => o.value === current)
                  return [
                    { value: "", label: "No group" },
                    ...groupOptions,
                    ...(current && !known
                      ? [
                          {
                            value: current,
                            label: row.customer_group_name ?? "",
                          },
                        ]
                      : []),
                  ]
                },
                editable,
                save: (row, value) =>
                  save(row, { field: "customer_group_id", value }),
              }),
              // Rules and the Group board choose among the groups; the cell
              // reads the group's name, which a rule matches by label too.
              options: groupOptions,
            },
          ]
        : []),
      propertyColumn<Row>({
        type: "select",
        id: "balance",
        label: "Balance",
        icon: Wallet01Icon,
        width: 130,
        filter: "balance",
        group: "balance",
        hint: "Overdue owes past its due date; Owes owes only what is not yet due.",
        options: BALANCE_OPTIONS,
        read: (row) => row.balance,
      }),
      propertyColumn<Row>({
        type: "money",
        id: "owed",
        label: "Still owed",
        sortable: true,
        read: (row) => row.owed,
      }),
      propertyColumn<Row>({
        type: "money",
        id: "overdue",
        label: "Overdue",
        icon: Alert02Icon,
        read: (row) => row.overdue_amount,
      }),
      propertyColumn<Row>({
        type: "date",
        id: "activity",
        label: "Last activity",
        icon: Clock01Icon,
        sortable: true,
        read: (row) => row.last_activity_on,
      }),
      partyTextColumn(
        {
          id: "contact",
          label: "Contact person",
          icon: IdIcon,
          field: "contact_name",
        },
        editing
      ),
      partyTextColumn(
        {
          id: "legal",
          label: "Legal name",
          icon: Building03Icon,
          field: "legal_name",
        },
        editing
      ),
      partyTextColumn(
        {
          id: "address",
          label: "Address",
          icon: Location01Icon,
          field: "address",
          width: 240,
        },
        editing
      ),
      partyTextColumn(
        {
          id: "notes",
          label: "About",
          icon: Note01Icon,
          field: "notes",
          width: 240,
        },
        editing
      ),
      partyAddedColumn<Row>(),
    ],
    CUSTOMER_COPY_FIELDS
  )
}

/**
 * The built-in columns the owner may turn into properties of the shop's
 * own (Change type), by the server's field name, which matches the id.
 */
const CUSTOMER_COPY_FIELDS = byId([
  "phone",
  "email",
  "type",
  "group",
  "contact",
  "legal",
  "address",
  "notes",
])

function byId(ids: readonly string[]): Record<string, string> {
  return Object.fromEntries(ids.map((id) => [id, id]))
}

/** How a customer reads on a card or a list row. */
export const customerFace = partyFace("customer")
