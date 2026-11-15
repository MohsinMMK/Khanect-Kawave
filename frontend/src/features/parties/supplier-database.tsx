import {
  Briefcase01Icon,
  Building03Icon,
  Call02Icon,
  CalendarCheckOut01Icon,
  IdIcon,
  Location01Icon,
  MailAtSign01Icon,
  MapsLocation01Icon,
  Note01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseReadCell } from "@/components/database/database-cells"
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
  type DatabaseRule,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import type { Party, SupplierSort } from "@/lib/types"

import { mapLinkLabel } from "./party-contact-links"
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
import { termsLabel } from "./party-sheet-model"
import type { SupplierRegisterQuery } from "./supplier-register-query"
import { SUPPLIER_TYPES } from "./supplier-search"

/*
 * The Suppliers register as a shared database (DESIGN.md "Database
 * views"): its columns, filters, groupings and the views it starts with.
 * Filters, rules the server can apply and the first sort key go to the
 * server; other rules and later sort keys order the loaded rows. A view
 * keeps them in this browser.
 */

export const SUPPLIER_VIEWS_STORAGE_KEY = "kawave.suppliers.views.v1"

const SECONDARY_COLUMNS = [
  "status",
  "role",
  "contactPhone",
  "contactEmail",
  "legal",
  "location",
  "address",
  "notes",
  "added",
]

export const DEFAULT_SUPPLIER_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All suppliers",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: [...SECONDARY_COLUMNS, "type", "email", "terms"],
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "type",
    hidden: [...SECONDARY_COLUMNS, "type", "email", "terms"],
  }),
  makeView({
    id: "archived",
    name: "Archived",
    layout: "table",
    filters: { status: ["archived"] },
    hidden: SECONDARY_COLUMNS,
  }),
]

const SORTABLE = ["name", "added"] as const

export function supplierSortOf(sort: DatabaseSort | null): SupplierSort {
  const key = SORTABLE.find((column) => column === sort?.column)
  return key && sort ? `${key}_${sort.dir}` : "name_asc"
}

/**
 * Whether the server applies a rule (`serverRuleColumns`): one Status or
 * Type. Every other rule on a built-in column filters the loaded rows.
 */
export function supplierRuleServed(rule: DatabaseRule): boolean {
  return partyRuleServed(rule)
}

/**
 * The server query a view asks for: the chips, then the rules the server
 * applies on `columns` (the view's, from `serverRuleColumns`), the first
 * sort key and the shop's own properties' filters and sort.
 */
export function supplierQueryOf(
  view: DatabaseView,
  settledSearch: string,
  columns: readonly DatabaseColumn<Party>[]
): SupplierRegisterQuery {
  const served = splitRules(viewRules(view), columns).server
  const { archived, statusChosen, type } = partyServerChoices(
    view.filters,
    served
  )
  return {
    archived,
    statusChosen,
    settledSearch,
    type: SUPPLIER_TYPES.find((option) => option === type),
    sort: supplierSortOf(view.sort),
    cpFilters: customRulesToQuery(served, columns).filters,
    cpSort: customSortOf(view, columns),
  }
}

export function supplierFilters(): DatabaseFilter[] {
  return [partyStatusFilter(), partyTypeFilter()]
}

export function supplierGroups(
  editing: PartyEditing<Party>
): DatabaseGroup<Party>[] {
  return [partyTypeGroup("supplier", editing), partyStatusGroup("supplier")]
}

/**
 * Every Suppliers column. Names and contact details edit in place for
 * people who may change suppliers; archived suppliers only show. Payment
 * terms are a books setting, so only the books roles see them, and they
 * change on the supplier's page.
 */
/**
 * The built-in columns the owner may turn into properties of the shop's
 * own (Change type), by the server's field name, which matches the id.
 */
const SUPPLIER_COPY_FIELDS: Record<string, string> = Object.fromEntries(
  [
    "phone",
    "email",
    "type",
    "contact",
    "role",
    "contactPhone",
    "contactEmail",
    "legal",
    "address",
    "notes",
    "terms",
  ].map((id) => [id, id])
)

export function supplierColumns(
  editing: PartyEditing<Party> & { books: boolean }
): DatabaseColumn<Party>[] {
  return copyAs(
    "supplier",
    [
      partyNameColumn("supplier", editing),
      partyStatusColumn<Party>(),
      partyTypeColumn(editing),
      partyContactColumn("phone", editing),
      partyContactColumn("email", editing),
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
          id: "role",
          label: "Job title",
          icon: Briefcase01Icon,
          field: "contact_role",
          width: 160,
        },
        editing
      ),
      partyTextColumn(
        {
          id: "contactPhone",
          label: "Contact mobile",
          icon: Call02Icon,
          field: "contact_phone",
          width: 170,
          type: "tel",
        },
        editing
      ),
      partyTextColumn(
        {
          id: "contactEmail",
          label: "Contact email",
          icon: MailAtSign01Icon,
          field: "contact_email",
          width: 220,
          type: "email",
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
      {
        id: "location",
        label: "Location",
        icon: MapsLocation01Icon,
        width: 180,
        type: "text",
        value: (row) =>
          row.map_url ? mapLinkLabel(row.map_url, row.address).label : "",
        cell: (row) => (
          <DatabaseReadCell>
            {row.map_url ? mapLinkLabel(row.map_url, row.address).label : ""}
          </DatabaseReadCell>
        ),
      },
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
      ...(editing.books
        ? [
            {
              id: "terms",
              label: "Pay within",
              icon: CalendarCheckOut01Icon,
              width: 140,
              type: "number",
              hint: "Change it on the supplier's page.",
              value: (row: Party) => termsOf(row) ?? null,
              preview: (row: Party) => termsText(row) || null,
              cell: (row: Party) => (
                <DatabaseReadCell>{termsText(row)}</DatabaseReadCell>
              ),
            } satisfies DatabaseColumn<Party>,
          ]
        : []),
      partyAddedColumn<Party>(),
    ],
    SUPPLIER_COPY_FIELDS
  )
}

/** The supplier's payment terms in days, when the server sent them. */
function termsOf(row: Party): number | undefined {
  const days: number | null | undefined =
    row.effective_supplier_payment_terms_days
  return days ?? undefined
}

function termsText(row: Party) {
  const days = termsOf(row)
  return days === undefined ? "" : termsLabel(days)
}

/** How a supplier reads on a card or a list row. */
export const supplierFace = partyFace("supplier")
