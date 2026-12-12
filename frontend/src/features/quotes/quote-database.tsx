import { recordKindColumns } from "@/components/database/database-kinds"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Calendar03Icon,
  Clock01Icon,
  FileDollarIcon,
  Money03Icon,
  SentIcon,
  Tag01Icon,
  TextIcon,
  UserIcon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import {
  customRulesToQuery,
  customSortOf,
} from "@/components/database/database-custom-properties"
import { recordLink } from "@/components/database/database-links-model"
import { propertyColumn } from "@/components/database/database-property"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseSort,
  type DatabaseView,
} from "@/components/database/database-model"
import { IconTile } from "@/components/icon-tile"
import { Badge } from "@/components/ui/badge"
import { MoneyText } from "@/components/money-text"
import { quoteStatusPresentation } from "@/lib/document-status"
import { formatMoney } from "@/lib/money"
import type { QuoteRevision } from "@/lib/quote-approval"
import { formatShopDay, shopDay, shopToday } from "@/lib/shop-time"
import type {
  SalesWorkItem,
  SalesWorkKind,
  SalesWorkSort,
  SalesWorkSortKey,
  SalesWorkStage,
  SalesWorkStatus,
  SalesWorkSummary,
} from "@/lib/types"

import {
  anyOfValues,
  columnServerRules,
  firstSort,
  passesServerRules,
  serverRules,
} from "@/components/database/database-server-rules"

import { kindLabel } from "./quote-lines"
import type { QuoteRegisterQuery } from "./quote-register-query"
import { DEFAULT_QUOTE_SORT } from "./quote-search"
import {
  QUOTE_STAGE_VALUES,
  STAGE_OPTIONS,
  TYPE_OPTIONS,
  quoteExpired,
  quoteStageDefinition,
  salesWorkPartyName,
} from "./quotes-filters"

/*
 * The Quotes register as a shared database (DESIGN.md "Database views"):
 * its columns, the Stage and Type filters, the Status and Type boards and
 * the views it starts with. A quote's status moves only through sending,
 * acceptance, invoicing and cancelling, and its figures come from its
 * lines, so every cell only shows. Filters and sort go to the server; a
 * view keeps them in this browser.
 */

type Row = SalesWorkSummary

export const QUOTE_VIEWS_STORAGE_KEY = "kawave.quotes.views.v1"

const SECONDARY_COLUMNS = ["created", "updated"]
// The card's subtitle already names the customer.
const CARD_HIDDEN = [
  ...SECONDARY_COLUMNS,
  "customer",
  "type",
  "expires",
  "title",
  "sent",
  "owner",
]

export const DEFAULT_QUOTE_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All quotes",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: [...CARD_HIDDEN, "status"],
  }),
]

/** The lifecycle states, in order: the Status board's lanes. */
const LIFECYCLE: readonly SalesWorkStatus[] = [
  "draft",
  "issued",
  "accepted",
  "partially_fulfilled",
  "fulfilled",
  "cancelled",
]

function statusOption(
  value: string,
  presentation: ReturnType<typeof quoteStatusPresentation>
): DatabaseOption {
  return { value, label: presentation.label, tone: presentation.variant }
}

/** Lifecycle states as board lanes, worded and coloured as the status chip. */
export const QUOTE_LIFECYCLE_OPTIONS: readonly DatabaseOption[] = LIFECYCLE.map(
  (status) => statusOption(status, quoteStatusPresentation(status))
)

/**
 * Every status a row's chip can show: the lifecycle states plus a sent
 * quote the customer declined or let lapse.
 */
const QUOTE_STATUS_OPTIONS: readonly DatabaseOption[] = [
  ...QUOTE_LIFECYCLE_OPTIONS,
  statusOption("declined", quoteStatusPresentation("issued", "declined")),
  statusOption("expired", quoteStatusPresentation("issued", null, true)),
]

/** The status a row's chip shows: declined and expired before the state. */
function quoteChipStatus(row: Row): string {
  if (row.status === "issued" && row.quote_state === "declined")
    return "declined"
  if (quoteExpired(row)) return "expired"
  return row.status
}

const STAGE_FILTER_OPTIONS: readonly DatabaseOption[] = STAGE_OPTIONS.map(
  ({ value, label }) => ({ value, label })
)

/** Types as filter choices and board lanes ("Held sales"). */
const TYPE_FILTER_OPTIONS: readonly DatabaseOption[] = TYPE_OPTIONS.map(
  ({ value, label }) => ({ value, label })
)

/** One record's type, as its cell reads ("Held sale"). */
const TYPE_CELL_OPTIONS: readonly DatabaseOption[] = TYPE_OPTIONS.map(
  ({ value }) => ({ value, label: kindLabel(value) })
)

const STATUS_LOCKED =
  "Status changes through sending, acceptance, invoicing and cancelling"

export function quoteFilters(): DatabaseFilter[] {
  return [
    {
      id: "stage",
      label: "Stage",
      icon: Activity01Icon,
      anyLabel: "All stages",
      options: STAGE_FILTER_OPTIONS,
    },
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      anyLabel: "All types",
      options: TYPE_FILTER_OPTIONS,
    },
  ]
}

export function quoteGroups(): DatabaseGroup<Row>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: Activity01Icon,
      options: QUOTE_LIFECYCLE_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      options: TYPE_FILTER_OPTIONS,
      of: (row) => row.kind,
      locked: "The type is set when the record is created",
    },
  ]
}

/** The column a server sort key belongs to. */
const SORT_COLUMNS: Record<string, SalesWorkSortKey> = {
  number: "number",
  customer: "customer",
  expires: "expires",
  updated: "date",
  total: "total",
}

export function quoteSortOf(sort: DatabaseSort | null): SalesWorkSort {
  const key = sort ? SORT_COLUMNS[sort.column] : undefined
  return key && sort ? `${key}_${sort.dir}` : DEFAULT_QUOTE_SORT
}

/** The server stage of each status a chip shows. */
const STATUS_STAGE: Record<string, SalesWorkStage> = {
  draft: "draft",
  issued: "issued",
  accepted: "accepted",
  partially_fulfilled: "partially_fulfilled",
  fulfilled: "fulfilled",
  cancelled: "cancelled",
  declined: "declined",
  expired: "expired",
}

/** The one value a column's "Is any of" rules leave, if exactly one. */
function oneAllowed(view: DatabaseView, column: string): string | undefined {
  const allowed = anyOfValues(
    columnServerRules(serverRules(view, QUOTE_COLUMNS), column)
  )
  return allowed?.length === 1 ? allowed[0] : undefined
}

/**
 * The server stage a view asks for: its Stage filter, else a Status rule
 * that allows one status. The server takes one stage; other Status rules
 * are tested on the rows (`quotePassesRules`).
 */
export function quoteStageOf(view: DatabaseView): SalesWorkStage | undefined {
  const chosen = QUOTE_STAGE_VALUES.find(
    (stage) => stage === view.filters.stage?.[0]
  )
  if (chosen) return quoteStageDefinition(chosen).server
  const status = oneAllowed(view, "status")
  return status ? STATUS_STAGE[status] : undefined
}

/** The server kind: the Type filter, else a Type rule allowing one type. */
function quoteKindOf(view: DatabaseView): SalesWorkKind | undefined {
  const wanted = view.filters.type?.[0] ?? oneAllowed(view, "type")
  return TYPE_OPTIONS.find((option) => option.value === wanted)?.value
}

/**
 * The server query a view asks for: the Stage and Type filters, the Status
 * and Type rules the server can say (`serverFilter`) and the first sort key.
 */
export function quoteQueryOf(
  view: DatabaseView,
  settledSearch: string,
  /** The view's columns with the shop's own; the built-ins by default. */
  columns: readonly DatabaseColumn<Row>[] = QUOTE_COLUMNS
): Omit<QuoteRegisterQuery, "limit"> {
  return {
    settledSearch,
    kind: quoteKindOf(view),
    stage: quoteStageOf(view),
    sort: quoteSortOf(firstSort(view)),
    cpFilters: customRulesToQuery(serverRules(view, columns), columns).filters,
    cpSort: customSortOf(view, columns),
  }
}

/** Whether a sent row passes the view's Status and Type rules exactly. */
export function quotePassesRules(row: Row, view: DatabaseView): boolean {
  return passesServerRules(row, view, QUOTE_COLUMNS)
}

/** The row's kind tile; the table drops it on phones so the number fits. */
function quoteTile(hideOnPhones = false) {
  return (
    <IconTile size="xs" className={hideOnPhones ? "max-md:hidden" : undefined}>
      <HugeiconsIcon
        icon={FileDollarIcon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function shopDayCell(value: string | null | undefined) {
  return (
    <DatabaseReadCell>{value ? formatShopDay(value) : ""}</DatabaseReadCell>
  )
}

/** Whole shop days from today to the quote's last valid day. */
function daysLeft(expiresAt: string, today = shopToday()): number | null {
  const end = shopDay(expiresAt)
  if (!end) return null
  const [ey, em, ed] = end.split("-").map(Number)
  const [ty, tm, td] = today.split("-").map(Number)
  return Math.round(
    (Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86_400_000
  )
}

/**
 * "5 days left" (amber) for a sent quote still waiting that ends within a
 * week; otherwise its last valid day.
 */
export function quoteValidity(
  row: Row,
  today?: string
): { text: string; soon: boolean } | null {
  if (!row.expires_at) return null
  const waiting =
    row.status === "issued" &&
    row.quote_state === "pending" &&
    !quoteExpired(row)
  const left = waiting ? daysLeft(row.expires_at, today) : null
  if (left === null || left < 0 || left > 7) {
    return { text: formatShopDay(row.expires_at), soon: false }
  }
  const text =
    left === 0 ? "Ends today" : left === 1 ? "1 day left" : `${left} days left`
  return { text, soon: true }
}

/** Every Quotes column; each only shows. */
export function quoteColumns(): DatabaseColumn<Row>[] {
  return recordKindColumns("quote", [
    {
      id: "number",
      label: "Quote",
      icon: FileDollarIcon,
      // The number and its version badge sit side by side without clipping.
      width: 260,
      title: true,
      type: "identifier",
      sortable: true,
      value: (row) => row.work_number,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {quoteTile(true)}
          <DatabaseTextCell
            title
            value={row.work_number}
            label="Quote"
            wrapped={wrapped}
          />
          {row.revision_number ? (
            <Badge variant="outline" className="shrink-0">
              v{row.revision_number}
            </Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: "title",
      label: "Title",
      icon: TextIcon,
      width: 220,
      type: "text",
      value: (row) => row.title ?? null,
      preview: (row) => row.title ?? null,
      cell: (row) => <DatabaseReadCell>{row.title ?? ""}</DatabaseReadCell>,
    },
    propertyColumn<Row>({
      type: "relation",
      id: "customer",
      label: "Customer",
      icon: UserIcon,
      width: 220,
      sortable: true,
      read: (row) =>
        recordLink("customer", row.party_id, salesWorkPartyName(row)),
    }),
    {
      id: "type",
      label: "Type",
      icon: Tag01Icon,
      width: 140,
      type: "select",
      options: TYPE_CELL_OPTIONS,
      // The list endpoint narrows to one kind (`kind`).
      serverFilter: true,
      filter: "type",
      group: "type",
      value: (row) => row.kind,
      preview: (row) => kindLabel(row.kind),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.kind}
          label="Type"
          options={TYPE_CELL_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "status",
      label: "Status",
      icon: Activity01Icon,
      width: 160,
      type: "status",
      options: QUOTE_STATUS_OPTIONS,
      // The list endpoint narrows to one stage (`stage`).
      serverFilter: true,
      filter: "stage",
      group: "status",
      hint: STATUS_LOCKED,
      value: quoteChipStatus,
      preview: (row) =>
        quoteStatusPresentation(row.status, row.quote_state, quoteExpired(row))
          .label,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <DatabaseSelectCell
            readOnly
            value={quoteChipStatus(row)}
            label="Status"
            options={QUOTE_STATUS_OPTIONS}
            wrapped={wrapped}
          />
          {row.view_count && quoteChipStatus(row) === "issued" ? (
            <span className="shrink-0 pe-2 text-xs text-muted-foreground tabular-nums">
              Viewed ×{row.view_count}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "total",
      label: "Total",
      icon: Money03Icon,
      width: 140,
      type: "money",
      numeric: true,
      money: true,
      // A cancelled or declined quote will not be sold: it stays out of Sum
      // and Average.
      inCalc: (row) =>
        row.status !== "cancelled" && row.quote_state !== "declined",
      sortable: true,
      format: (value) => formatMoney(String(value)),
      value: (row) => Number(row.total),
      preview: (row) => <MoneyText value={row.total} />,
      cell: (row) => (
        <DatabaseReadCell numeric>
          <MoneyText value={row.total} />
        </DatabaseReadCell>
      ),
    },
    {
      id: "sent",
      label: "Sent",
      icon: SentIcon,
      width: 140,
      type: "date",
      value: (row) => row.sent_at ?? null,
      preview: (row) => (row.sent_at ? formatShopDay(row.sent_at) : null),
      cell: (row) => shopDayCell(row.sent_at),
    },
    {
      id: "created",
      label: "Created",
      icon: Calendar03Icon,
      width: 140,
      type: "date",
      value: (row) => row.created_at,
      preview: (row) => formatShopDay(row.created_at),
      cell: (row) => shopDayCell(row.created_at),
    },
    {
      id: "expires",
      label: "Valid until",
      icon: Calendar03Icon,
      width: 140,
      type: "date",
      sortable: true,
      value: (row) => row.expires_at,
      preview: (row) => quoteValidity(row)?.text ?? null,
      cell: (row) => {
        const validity = quoteValidity(row)
        return (
          <DatabaseReadCell>
            {validity ? (
              <span
                className={
                  validity.soon ? "text-warning-foreground" : undefined
                }
              >
                {validity.text}
              </span>
            ) : (
              ""
            )}
          </DatabaseReadCell>
        )
      },
    },
    {
      id: "updated",
      label: "Last change",
      icon: Clock01Icon,
      width: 140,
      type: "date",
      sortable: true,
      value: (row) => row.updated_at,
      preview: (row) => formatShopDay(row.updated_at),
      cell: (row) => shopDayCell(row.updated_at),
    },
    {
      id: "owner",
      label: "Owner",
      icon: UserCircleIcon,
      width: 160,
      type: "text",
      value: (row) => row.owner_name ?? null,
      preview: (row) => row.owner_name ?? null,
      cell: (row) => (
        <DatabaseReadCell>{row.owner_name ?? ""}</DatabaseReadCell>
      ),
    },
  ])
}

/** The columns, made once for the rows' own rule test. */
const QUOTE_COLUMNS = quoteColumns()

/** How a quote reads on a card or a list row. */
export function quoteFace(row: Row): DatabaseFace {
  return {
    title: row.work_number,
    leading: quoteTile(),
    subtitle: salesWorkPartyName(row),
    muted: row.status === "cancelled",
  }
}

/** The name screen readers give a row ("Select Q-0012, Walk-in customer"). */
export function quoteRowLabel(row: Row) {
  return `${row.work_number}, ${salesWorkPartyName(row)}`
}

/**
 * A loaded quote as a register row, so its page shows the same properties:
 * the current revision's state and expiry when it has one, otherwise the
 * register row's (`fallback`).
 */
export function quoteRowOf(
  work: SalesWorkItem,
  quote: QuoteRevision | undefined,
  fallback: Row | undefined
): Row {
  return {
    id: work.id,
    work_number: work.work_number,
    kind: work.kind,
    status: work.status,
    version: work.version,
    party_id: work.party_id,
    party_name: work.party_name,
    total: work.total,
    line_count: work.lines.length,
    created_at: work.created_at,
    updated_at: work.updated_at,
    quote_state: quote?.state ?? fallback?.quote_state ?? null,
    expires_at: quote?.expires_at ?? fallback?.expires_at ?? null,
  }
}
