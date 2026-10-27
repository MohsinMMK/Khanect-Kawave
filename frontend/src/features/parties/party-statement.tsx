import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { MoneyText } from "@/components/money-text"
import { SheetMoreMenu } from "@/components/record-sheet-parts"
import { DropdownMenuGroup } from "@/components/ui/dropdown-menu"
import { MoreActionItems } from "@/components/workspace-toolbar"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { numberCell, type ExportColumn } from "@/lib/export-table"
import { QueryGate } from "@/components/query-state"
import { SearchField } from "@/components/search-field"
import { SectionTitle } from "@/components/workspace-heading"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Item } from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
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

const STATEMENT_EXPORT_COLUMNS: ExportColumn<PartyStatementLine>[] = [
  { header: "Document", value: (row) => row.doc_number },
  { header: "Date", value: (row) => formatPostedOn(row.posted_at) },
  { header: "Type", value: (row) => staffLabel(row.doc_type) },
  { header: "Kind", value: (row) => statementKindLabel(row.entry_kind) },
  { header: "Amount", value: (row) => numberCell(row.amount) },
  { header: "Still owed", value: (row) => numberCell(row.open_amount) },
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
  const searchId = `${kind}-statement-search`
  const searchLabel = `Search ${kind} documents`
  const countLabel =
    visibleRows.length === rows.length
      ? `${rows.length} ${rows.length === 1 ? "line" : "lines"}`
      : `${visibleRows.length} of ${rows.length} ${rows.length === 1 ? "line" : "lines"}`
  // The lines the search leaves, downloaded as shown.
  const download = useRegisterDownload({
    name: title,
    columns: STATEMENT_EXPORT_COLUMNS,
    rows: visibleRows,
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
            <>
              <RecordPanel className="hidden md:block">
                <Table grid className="w-full">
                  <TableHeader variant="muted">
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead variant="records" numeric>
                        Amount
                      </TableHead>
                      <TableHead variant="records" numeric>
                        Still owed
                      </TableHead>
                      <TableHead className="w-10">
                        <span className="sr-only">Open</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRows.map((row) => (
                      <TableRow key={`${row.document_id}:${row.entry_kind}`}>
                        <TableCell wrap>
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
                          <span className="mt-0.5 block text-xs text-foreground/60">
                            <bdi dir="ltr">{formatPostedOn(row.posted_at)}</bdi>
                          </span>
                        </TableCell>
                        <TableCell wrap>
                          <span>{staffLabel(row.doc_type)}</span>
                          <span className="mt-0.5 block text-xs text-foreground/60">
                            {statementKindLabel(row.entry_kind)}
                          </span>
                        </TableCell>
                        <TableCell variant="records" numeric wrap>
                          <MoneyText value={row.amount} />
                        </TableCell>
                        <TableCell variant="records" numeric wrap>
                          <MoneyText value={row.open_amount} />
                        </TableCell>
                        <TableCell variant="records" numeric wrap>
                          <HugeiconsIcon
                            icon={ArrowRight01Icon}
                            size={17}
                            strokeWidth={1.8}
                            className="ms-auto rtl:rotate-180"
                            aria-hidden="true"
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </RecordPanel>
              <RecordPanel render={<ul />} divided className="md:hidden">
                {visibleRows.map((row) => (
                  <li key={`${row.document_id}:${row.entry_kind}`}>
                    <Item
                      render={
                        <Link
                          to="/documents/$documentId"
                          params={{ documentId: row.document_id }}
                          aria-label={`Open ${row.doc_number}`}
                        />
                      }
                      variant="list-row"
                      size="row"
                      interactive="button"
                      className="justify-between"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium">
                          <bdi>{row.doc_number}</bdi>
                        </span>
                        <span className="mt-1 block text-xs text-foreground/65">
                          {staffLabel(row.doc_type)} ·{" "}
                          {statementKindLabel(row.entry_kind)}
                        </span>
                        <span className="mt-1 block text-xs text-foreground/60">
                          <bdi dir="ltr">{formatPostedOn(row.posted_at)}</bdi>
                        </span>
                      </span>
                      <span className="text-end tabular-nums">
                        <span className="block font-medium">
                          <MoneyText value={row.amount} />
                        </span>
                        <span className="mt-1 block text-xs text-foreground/65">
                          Open <MoneyText value={row.open_amount} />
                        </span>
                      </span>
                    </Item>
                  </li>
                ))}
              </RecordPanel>
            </>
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
        <Empty variant="compact">
          <EmptyHeader>
            <EmptyDescription>{emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  )
}

/**
 * Party-scoped statement lookup. Independent per-side drafts live above the
 * statement gate so a failed refetch and Retry keeps the same-party queries.
 * Callers key by party id, so a different party resets both drafts.
 */
export function PartyStatementAccounts({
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
