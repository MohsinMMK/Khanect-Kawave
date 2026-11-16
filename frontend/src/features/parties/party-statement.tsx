import { useMemo, useState } from "react"
import {
  Calendar03Icon,
  Invoice01Icon,
  Money03Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { MoneyText } from "@/components/money-text"
import { SheetMoreMenu } from "@/components/record-sheet-parts"
import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import { useDatabaseInlineView } from "@/components/database/use-database-inline-view"
import {
  databaseExportColumns,
  type DatabaseColumn,
} from "@/components/database/database-model"
import { DropdownMenuGroup } from "@/components/ui/dropdown-menu"
import { MoreActionItems } from "@/components/workspace-toolbar"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { numberCell, type ExportColumn } from "@/lib/export-table"
import { QueryGate } from "@/components/query-state"
import { SearchField } from "@/components/search-field"
import { SectionTitle } from "@/components/workspace-heading"
import { Button, buttonVariants } from "@/components/ui/button"
import { CompactEmpty } from "@/components/compact-empty"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { fetchPartyStatement } from "@/lib/api"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { Party, PartyStatementLine } from "@/lib/types"

function statementKindLabel(entryKind: string): string {
  if (entryKind === "receivable") return "Customer owes"
  if (entryKind === "payable") return "You owe"
  if (entryKind === "customer_deposit") return "Customer deposit"
  if (entryKind === "supplier_advance") return "Supplier advance"
  return staffLabel(entryKind)
}

/** Books-only document lookup over saved statement lines. No UUID or amount search. */
function statementRowSearchFields(row: PartyStatementLine): string[] {
  const fields: string[] = []
  for (const value of [
    row.doc_number,
    staffLabel(row.doc_type),
    statementKindLabel(row.entry_kind),
  ]) {
    const normalized = value.toLocaleLowerCase()
    if (normalized.trim() !== "") fields.push(normalized)
  }
  return fields
}

function tokenizeStatementQuery(query: string): string[] {
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token !== "")
}

function matchesStatementRow(
  row: PartyStatementLine,
  tokens: readonly string[]
): boolean {
  if (tokens.length === 0) return true
  const fields = statementRowSearchFields(row)
  return tokens.every((token) => fields.some((field) => field.includes(token)))
}

/** How a column downloads when it differs from its sort value. */
const STATEMENT_EXPORT_VALUES: Partial<
  Record<string, ExportColumn<PartyStatementLine>["value"]>
> = {
  date: (row) => formatPostedOn(row.posted_at),
  amount: (row) => numberCell(row.amount),
  "still-owed": (row) => numberCell(row.open_amount),
}

/** The view's columns as shown, in its order and names, for Download. */
function statementExportColumns(
  columns: readonly DatabaseColumn<PartyStatementLine>[]
): ExportColumn<PartyStatementLine>[] {
  return databaseExportColumns(columns).map((column, index) => {
    const value = STATEMENT_EXPORT_VALUES[columns[index].id]
    return value ? { ...column, value } : column
  })
}

function statementRowId(row: PartyStatementLine) {
  return `${row.document_id}:${row.entry_kind}`
}

/** The statement's lines as a read-only table: the document opens by its link. */
const STATEMENT_COLUMNS: DatabaseColumn<PartyStatementLine>[] = [
  {
    id: "document",
    label: "Document",
    icon: Invoice01Icon,
    width: 200,
    title: true,
    sortable: true,
    value: (row) => row.doc_number,
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <span className="flex min-w-0 flex-col">
          <Link
            to="/documents/$documentId"
            params={{ documentId: row.document_id }}
            className={buttonVariants({
              variant: "link",
              size: "text-link",
            })}
          >
            <bdi>{row.doc_number}</bdi>
          </Link>
        </span>
      </DatabaseReadCell>
    ),
  },
  {
    id: "date",
    label: "Date",
    icon: Calendar03Icon,
    width: 160,
    sortable: true,
    value: (row) => row.posted_at,
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi dir="ltr">{formatPostedOn(row.posted_at)}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "type",
    label: "Type",
    icon: Tag01Icon,
    width: 160,
    sortable: true,
    value: (row) => staffLabel(row.doc_type),
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {staffLabel(row.doc_type)}
      </DatabaseReadCell>
    ),
  },
  {
    id: "kind",
    label: "Kind",
    icon: Tag01Icon,
    width: 160,
    sortable: true,
    value: (row) => statementKindLabel(row.entry_kind),
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        {statementKindLabel(row.entry_kind)}
      </DatabaseReadCell>
    ),
  },
  {
    id: "amount",
    label: "Amount",
    icon: Money03Icon,
    width: 140,
    numeric: true,
    money: true,
    locked: true,
    sortable: true,
    value: (row) => Number(row.amount),
    cell: (row) => (
      <DatabaseReadCell numeric>
        <MoneyText value={row.amount} />
      </DatabaseReadCell>
    ),
  },
  {
    id: "still-owed",
    label: "Still owed",
    icon: Money03Icon,
    width: 140,
    numeric: true,
    money: true,
    locked: true,
    sortable: true,
    value: (row) => Number(row.open_amount),
    cell: (row) => (
      <DatabaseReadCell numeric>
        <MoneyText value={row.open_amount} />
      </DatabaseReadCell>
    ),
  },
]

function PartyStatementSection({
  kind,
  title,
  description,
  rows,
  emptyDescription,
  query,
  onQueryChange,
  headingLevel = 3,
}: {
  kind: "customer" | "supplier"
  title: string
  description: string
  rows: PartyStatementLine[]
  emptyDescription: string
  query: string
  onQueryChange: (value: string) => void
  headingLevel?: 2 | 3
}) {
  const tokens = useMemo(() => tokenizeStatementQuery(query), [query])
  const visibleRows = useMemo(
    () => rows.filter((row) => matchesStatementRow(row, tokens)),
    [rows, tokens]
  )
  // Customer and supplier lines keep their own saved layout. The table's
  // header rules and sort apply to the count and Download as well.
  const inlineView = useDatabaseInlineView({
    label: title,
    storageKey: `kawave.party-statement.${kind}.views.v1`,
    columns: STATEMENT_COLUMNS,
    rows: visibleRows,
    rowId: statementRowId,
    sortInBrowser: true,
  })
  const shownRows = inlineView.shown
  const searchId = `${kind}-statement-search`
  const searchLabel = `Search ${kind} documents`
  const countLabel =
    shownRows.length === rows.length
      ? `${rows.length} ${rows.length === 1 ? "line" : "lines"}`
      : `${shownRows.length} of ${rows.length} ${rows.length === 1 ? "line" : "lines"}`
  // The lines the search and header rules leave, downloaded as shown.
  const download = useRegisterDownload({
    name: title,
    columns: () => statementExportColumns(inlineView.columns),
    rows: shownRows,
  })
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <SectionTitle level={headingLevel}>{title}</SectionTitle>
          {rows.length ? (
            <p className="mt-1 text-sm text-foreground/65">{description}</p>
          ) : null}
        </div>
        {rows.length ? (
          <SheetMoreMenu label={`More ${kind} account actions`}>
            <DropdownMenuGroup>
              <MoreActionItems actions={[download]} />
            </DropdownMenuGroup>
          </SheetMoreMenu>
        ) : null}
      </div>
      {rows.length ? (
        <>
          <Field className="min-w-0">
            <FieldLabel htmlFor={searchId} className="sr-only">
              {searchLabel}
            </FieldLabel>
            <SearchField
              id={searchId}
              value={query}
              onValueChange={onQueryChange}
              placeholder="Search document number or type"
              clearLabel={`Clear ${kind} document search`}
            />
          </Field>
          <p className="text-sm text-foreground/65">
            <bdi>{countLabel}</bdi>
          </p>
          {visibleRows.length ? (
            <DatabaseInlineTable
              label={title}
              storageKey={`kawave.party-statement.${kind}.views.v1`}
              columns={STATEMENT_COLUMNS}
              rows={visibleRows}
              rowId={statementRowId}
              rowLabel={(row) => row.doc_number}
              empty="No matching documents."
              sortInBrowser
              inlineView={inlineView}
            />
          ) : (
            <Empty variant="compact">
              <EmptyHeader>
                <EmptyDescription>No matching documents.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onQueryChange("")}
                >
                  Clear search
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </>
      ) : (
        <CompactEmpty>{emptyDescription}</CompactEmpty>
      )}
    </section>
  )
}

/**
 * Party-scoped statement lookup. Independent per-side drafts live above the
 * statement gate so a failed refetch and Retry keeps the same-party queries.
 * Callers key by party id, so a different party resets both drafts.
 */
function PartyStatementAccounts({
  customerRows,
  supplierRows,
  showCustomerAccount,
  showSupplierAccount,
  statementPending,
  statementError,
  statementFetching,
  onRetryStatement,
  headingLevel = 3,
}: {
  customerRows: PartyStatementLine[]
  supplierRows: PartyStatementLine[]
  showCustomerAccount: boolean
  showSupplierAccount: boolean
  statementPending: boolean
  statementError: unknown
  statementFetching: boolean
  onRetryStatement: () => void
  headingLevel?: 2 | 3
}) {
  const [customerQuery, setCustomerQuery] = useState("")
  const [supplierQuery, setSupplierQuery] = useState("")
  return (
    <QueryGate
      isPending={statementPending}
      error={statementError}
      onRetry={onRetryStatement}
      isRetrying={statementFetching}
      recovery="Account activity could not be loaded. Check the connection and try again."
    >
      {showCustomerAccount ? (
        <PartyStatementSection
          kind="customer"
          title="Customer account"
          headingLevel={headingLevel}
          description="Unpaid invoices and deposits are listed separately."
          rows={customerRows}
          emptyDescription="No customer account activity yet."
          query={customerQuery}
          onQueryChange={setCustomerQuery}
        />
      ) : null}
      {showSupplierAccount ? (
        <PartyStatementSection
          kind="supplier"
          title="Supplier account"
          headingLevel={headingLevel}
          description="Unpaid purchases and advances are listed separately."
          rows={supplierRows}
          emptyDescription="No supplier account activity yet."
          query={supplierQuery}
          onQueryChange={setSupplierQuery}
        />
      ) : null}
    </QueryGate>
  )
}

/**
 * A customer's or supplier's Account tab: their open documents on each side
 * they trade on, loaded from the party statement.
 */
export function PartyAccount({ party }: { party: Party }) {
  const statement = useQuery({
    queryKey: keys.partyStatement(party.id),
    queryFn: () => fetchPartyStatement(party.id),
  })
  const customerRows = (statement.data ?? []).filter((line) =>
    ["receivable", "customer_deposit"].includes(line.entry_kind)
  )
  const supplierRows = (statement.data ?? []).filter((line) =>
    ["payable", "supplier_advance"].includes(line.entry_kind)
  )
  return (
    <PartyStatementAccounts
      customerRows={customerRows}
      supplierRows={supplierRows}
      showCustomerAccount={party.is_customer || customerRows.length > 0}
      showSupplierAccount={party.is_supplier || supplierRows.length > 0}
      statementPending={statement.isPending}
      statementError={statement.error}
      statementFetching={statement.isFetching}
      onRetryStatement={() => void statement.refetch()}
      headingLevel={3}
    />
  )
}
