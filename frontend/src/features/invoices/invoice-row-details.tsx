import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  HashtagIcon,
  Money03Icon,
  PackageIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import { CompactEmpty } from "@/components/compact-empty"
import { DatabaseReadCell } from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { isItemLineKind } from "@/lib/render-document"
import { DocumentLinesTable } from "@/features/documents/document-lines-table"
import { fetchDocument } from "@/lib/api"
import { fetchInvoiceDraft } from "@/lib/invoice-drafts"
import { displayQuantity, formatMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"

import { editorStateFromDraft, loadDraftCatalog } from "./invoice-draft-handoff"
import {
  invoiceLineAmount,
  type InvoiceEditorLine,
} from "./invoice-editor-model"

/**
 * An invoice's or a return's item lines, unfolded under its register row:
 * the peek's Items table (same query, same column choices), read-only
 * because a posted document never changes here. Discount lines stay in
 * the totals, as on the paper, so the rows match the row's line count.
 */
export function InvoiceLinesDetail({ documentId }: { documentId: string }) {
  const document = useQuery({
    queryKey: keys.document(documentId),
    queryFn: () => fetchDocument(documentId),
  })
  return (
    <QueryGate
      isPending={document.isPending}
      error={document.error}
      onRetry={() => void document.refetch()}
      isRetrying={document.isFetching}
      recovery="The items could not be loaded. Check the connection and try again."
    >
      {document.data ? (
        // No Unit cost, as in the peek: staff may turn this to the customer.
        <DocumentLinesTable
          document={{
            ...document.data,
            // item_count leaves discount and charge lines out; so does this.
            lines: document.data.lines.filter((line) =>
              isItemLineKind(line.line_kind)
            ),
          }}
          cost={false}
          storageKey="kawave.invoices.lines.views.v1"
        />
      ) : null}
    </QueryGate>
  )
}

const DRAFT_LINE_COLUMNS: DatabaseColumn<InvoiceEditorLine>[] = [
  {
    id: "item",
    label: "Item",
    icon: PackageIcon,
    width: 280,
    title: true,
    type: "text",
    value: (line) => line.title,
    cell: (line) => (
      <DatabaseReadCell wrapped>
        <span className="flex min-w-0 flex-col gap-1">
          <bdi className="font-medium break-words">{line.title}</bdi>
          {line.attention ? (
            <span className="text-xs text-destructive">{line.attention}</span>
          ) : line.identifiers[0] ? (
            <bdi className="truncate text-xs text-muted-foreground">
              {line.identifiers[0]}
            </bdi>
          ) : null}
        </span>
      </DatabaseReadCell>
    ),
  },
  {
    id: "quantity",
    label: "Quantity",
    icon: HashtagIcon,
    width: 120,
    type: "quantity",
    // The figure filters and sorts; the cell and download keep the unit.
    filterValue: (line) => line.quantity || "1",
    compare: (a, b) => Number(a.quantity || "1") - Number(b.quantity || "1"),
    value: (line) => draftQuantity(line),
    cell: (line) => (
      <DatabaseReadCell>
        <bdi dir="ltr">{draftQuantity(line)}</bdi>
      </DatabaseReadCell>
    ),
  },
  {
    id: "unit_price",
    label: "Unit price",
    icon: Tag01Icon,
    width: 130,
    type: "money",
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => (line.unit_price ? Number(line.unit_price) : null),
    cell: (line) => (
      <DatabaseReadCell numeric>
        {line.unit_price ? <MoneyText value={line.unit_price} /> : null}
      </DatabaseReadCell>
    ),
  },
  {
    id: "amount",
    label: "Amount",
    icon: Money03Icon,
    width: 140,
    type: "money",
    numeric: true,
    money: true,
    format: (value) => formatMoney(String(value)),
    value: (line) => {
      const amount = invoiceLineAmount(line)
      return amount === null ? null : Number(amount)
    },
    cell: (line) => {
      const amount = invoiceLineAmount(line)
      return (
        <DatabaseReadCell numeric>
          {amount === null ? null : <MoneyText value={amount} />}
        </DatabaseReadCell>
      )
    },
  },
]

function draftQuantity(line: InvoiceEditorLine): string {
  const unit = line.pack_symbol ?? line.base_unit_symbol
  return `${displayQuantity(line.quantity || "1")}${unit ? ` ${unit}` : ""}`
}

/**
 * A draft's lines, unfolded under its register row. A draft saves only ids,
 * so its lines are rebuilt as the draft's editor rebuilds them (same
 * queries), and opening the draft afterwards starts from them.
 */
export function InvoiceDraftLinesDetail({ draftId }: { draftId: string }) {
  const queryClient = useQueryClient()
  const draft = useQuery({
    queryKey: keys.invoiceDraft(draftId),
    queryFn: () => fetchInvoiceDraft(draftId),
  })
  const view = draft.data
  const lines = useQuery({
    queryKey: businessQueryKey([
      "invoice-drafts",
      "editor-state",
      draftId,
      view?.version ?? 0,
    ]),
    queryFn: async () =>
      editorStateFromDraft(view!, await loadDraftCatalog(queryClient)),
    enabled: Boolean(view && view.status === "open"),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
  const failed = draft.error ? draft : lines.error ? lines : null
  const closed = Boolean(view && view.status !== "open")
  return (
    <QueryGate
      isPending={draft.isPending || (!closed && lines.isPending)}
      error={failed?.error ?? null}
      onRetry={() => void failed?.refetch()}
      isRetrying={failed?.isFetching ?? false}
      recovery="The draft's lines could not be loaded. Check the connection and try again."
    >
      {closed ? (
        <CompactEmpty>This draft is closed.</CompactEmpty>
      ) : (
        <DatabaseInlineTable
          label="Draft lines"
          storageKey="kawave.invoices.draft-lines.views.v1"
          columns={DRAFT_LINE_COLUMNS}
          rows={lines.data?.lines ?? []}
          rowId={(line) => line.key}
          rowLabel={(line) => line.title}
          empty="No lines yet."
          stackOnPhones
        />
      )}
    </QueryGate>
  )
}
