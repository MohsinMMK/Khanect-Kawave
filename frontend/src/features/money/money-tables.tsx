import { useMemo } from "react"
import { useNavigate } from "@tanstack/react-router"
import {
  Calendar03Icon,
  CashIcon,
  CheckmarkCircle02Icon,
  Invoice01Icon,
  MoneyReceive01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseStatusCell,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type {
  DatabaseColumn,
  DatabaseOption,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { formatBusinessDate } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import type { StatusTone } from "@/lib/status-tones"
import type {
  CashSessionView,
  DueQueueRow,
  ReconciliationSource,
} from "@/lib/types"

import { plainDirection, plainMethod } from "./cash-shift"
import { moneyColumn } from "./money-database"

/*
 * The Cash & payments tasks' read-only tables, as shared inline database
 * tables (DESIGN.md "Database views"): the tills, the due queue and the
 * records behind a till's figures. They only show, sorted here by the
 * column menu; the documents they list open from their row's Open.
 */

/** A till is open or closed, coloured as its dot is. */
const TILL_STATUS_OPTIONS: readonly DatabaseOption[] = [
  { value: "open", label: staffLabel("open"), tone: databaseTone("success") },
  { value: "closed", label: staffLabel("closed"), tone: databaseTone("muted") },
]

const TILL_COLUMNS: DatabaseColumn<CashSessionView>[] = [
  {
    id: "status",
    label: "Status",
    icon: CheckmarkCircle02Icon,
    width: 160,
    title: true,
    type: "status",
    options: TILL_STATUS_OPTIONS,
    sortable: true,
    value: (row) => row.status,
    preview: (row) => staffLabel(row.status),
    cell: (row) => (
      <span className="flex min-w-0 flex-1 items-center ps-2">
        <DatabaseStatusCell tone={row.status === "open" ? "success" : "muted"}>
          {staffLabel(row.status)}
        </DatabaseStatusCell>
      </span>
    ),
  },
  // Each till's own figures: a total across tills means nothing.
  moneyColumn(
    "open",
    "Start cash",
    (row: CashSessionView) => row.opening_cash,
    { noSum: true }
  ),
  moneyColumn("exp", "Should be", (row: CashSessionView) => row.expected_cash, {
    noSum: true,
  }),
  moneyColumn(
    "var",
    "Difference",
    (row: CashSessionView) => row.variance_amount
  ),
]

/** The shop's tills: start cash, what it should hold and the difference. */
export function TillsTable({ rows }: { rows: readonly CashSessionView[] }) {
  return (
    <DatabaseInlineTable
      label="Tills"
      storageKey="kawave.money.tills.table.v1"
      columns={TILL_COLUMNS}
      rows={rows}
      rowId={(row) => row.id}
      rowLabel={(row) => `${staffLabel(row.status)} till`}
      empty="No tills yet. Open the till to start taking cash."
      sortInBrowser
    />
  )
}

/** The due queue's status as a coloured chip. */
const DUE_STATUS: Record<
  "overdue" | "due_today" | "upcoming" | "unavailable",
  { label: string; tone: StatusTone }
> = {
  overdue: { label: "Overdue", tone: "destructive" },
  due_today: { label: "Due today", tone: "warning" },
  upcoming: { label: "Upcoming", tone: "muted" },
  unavailable: { label: "Unavailable", tone: "muted" },
}

/** Every due status as a choice, coloured as its chip is. */
const DUE_STATUS_OPTIONS: readonly DatabaseOption[] = Object.entries(
  DUE_STATUS
).map(([value, { label, tone }]) => ({
  value,
  label,
  tone: databaseTone(tone),
}))

type DueRow = DueQueueRow & { id: string }

function dueStatus(row: DueQueueRow) {
  return DUE_STATUS[row.due_status] ?? DUE_STATUS.unavailable
}

/** A document's number as the title column; the row opens it. */
function documentColumn<R extends { doc_number: string }>(): DatabaseColumn<R> {
  return {
    id: "document",
    label: "Document",
    icon: Invoice01Icon,
    width: 180,
    title: true,
    type: "identifier",
    sortable: true,
    value: (row) => row.doc_number,
    cell: (row) => (
      <span className="flex min-w-0 flex-1 items-center ps-2">
        <DatabaseReadCell>
          <bdi>{row.doc_number}</bdi>
        </DatabaseReadCell>
      </span>
    ),
  }
}

/** Documents still owed by customers or to suppliers; a row opens its document. */
export function DueQueueTable({
  rows,
  kind,
}: {
  rows: readonly DueQueueRow[]
  kind: "receivable" | "payable"
}) {
  const navigate = useNavigate()
  const columns = useMemo(
    (): DatabaseColumn<DueRow>[] => [
      documentColumn<DueRow>(),
      moneyColumn("open", "Still owed", (row: DueRow) => row.open_amount),
      {
        id: "party",
        label: kind === "receivable" ? "Customer" : "Supplier",
        icon: UserCircleIcon,
        width: 220,
        type: "text",
        sortable: true,
        value: (row) => row.party_name,
        cell: (row, wrapped) => (
          <DatabaseReadCell wrapped={wrapped}>
            <bdi>{row.party_name}</bdi>
          </DatabaseReadCell>
        ),
      },
      {
        id: "status",
        label: "Status",
        icon: CheckmarkCircle02Icon,
        width: 160,
        type: "status",
        options: DUE_STATUS_OPTIONS,
        value: (row) => row.due_status,
        preview: (row) => dueStatus(row).label,
        cell: (row) => (
          <DatabaseStatusCell tone={dueStatus(row).tone}>
            {dueStatus(row).label}
          </DatabaseStatusCell>
        ),
      },
      {
        id: "due",
        label: "Due",
        icon: Calendar03Icon,
        width: 150,
        type: "date",
        sortable: true,
        value: (row) => row.due_on,
        cell: (row) => (
          <DatabaseReadCell>
            {row.due_on ? formatBusinessDate(row.due_on) : "Unavailable"}
          </DatabaseReadCell>
        ),
      },
    ],
    [kind]
  )
  const tableRows = useMemo(
    () => rows.map((row) => ({ ...row, id: row.document_id })),
    [rows]
  )
  return (
    <DatabaseInlineTable
      label={kind === "receivable" ? "Customer due" : "Supplier due"}
      storageKey={`kawave.money.due-queue.${kind}.table.v1`}
      columns={columns}
      rows={tableRows}
      rowId={(row) => row.id}
      rowLabel={(row) => `${row.doc_number}, ${row.party_name}`}
      onOpen={(row) =>
        void navigate({
          to: "/documents/$documentId",
          params: { documentId: row.document_id },
        })
      }
      empty="Nothing due"
      sortInBrowser
    />
  )
}

type SourceRow = ReconciliationSource & { id: string }

/**
 * The records behind a till's figures. `withMethod` adds the payment method
 * (the till's own records); the shop-wide card list has only card payments.
 */
export function SourcesTable({
  rows,
  label,
  withMethod,
}: {
  rows: readonly ReconciliationSource[]
  label: string
  withMethod: boolean
}) {
  const navigate = useNavigate()
  const columns = useMemo(
    (): DatabaseColumn<SourceRow>[] => [
      documentColumn<SourceRow>(),
      ...(withMethod
        ? [
            {
              id: "method",
              label: "Method",
              icon: CashIcon,
              width: 160,
              type: "select",
              sortable: true,
              value: (row: SourceRow) => plainMethod(row.method),
              cell: (row: SourceRow) => (
                <DatabaseReadCell>{plainMethod(row.method)}</DatabaseReadCell>
              ),
            } satisfies DatabaseColumn<SourceRow>,
          ]
        : []),
      {
        id: "direction",
        label: "Direction",
        icon: MoneyReceive01Icon,
        width: 140,
        type: "select",
        sortable: true,
        value: (row) => plainDirection(row.direction),
        cell: (row) => (
          <DatabaseReadCell>{plainDirection(row.direction)}</DatabaseReadCell>
        ),
      },
      moneyColumn("amount", "Amount", (row: SourceRow) => row.amount),
    ],
    [withMethod]
  )
  const tableRows = useMemo(
    () =>
      rows.map((row, index) => ({
        ...row,
        id: `${row.document_id}-${row.method}-${row.direction}-${index}`,
      })),
    [rows]
  )
  return (
    <DatabaseInlineTable
      label={label}
      storageKey={`kawave.money.till-sources.${withMethod ? "till" : "card"}.table.v1`}
      columns={columns}
      rows={tableRows}
      rowId={(row) => row.id}
      rowLabel={(row) => `${row.doc_number}, ${plainDirection(row.direction)}`}
      onOpen={(row) =>
        void navigate({
          to: "/documents/$documentId",
          params: { documentId: row.document_id },
        })
      }
      empty="No records"
      sortInBrowser
    />
  )
}
