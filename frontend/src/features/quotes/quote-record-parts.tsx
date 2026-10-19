import { useState, type ReactNode } from "react"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  File01Icon,
  Invoice01Icon,
  Money01Icon,
  Note01Icon,
  PackageIcon,
  RefreshIcon,
  Tag01Icon,
  UserIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons"

import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock, QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordPageTabs } from "@/components/record-page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ActivityTimeline } from "@/features/sales-documents/activity-timeline"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { QuoteStatusDot } from "@/features/sales-documents/document-status-dots"
import { DraftDocumentPaper } from "@/features/sales-documents/draft-document-paper"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { SalesReservationsPanel } from "@/features/sales/sales-reservations-panel"
import { fetchQuoteActivity, fetchSettings } from "@/lib/api"
import { formatQatarPostedOn } from "@/lib/posted-on"
import type { QuoteRevision } from "@/lib/quote-approval"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"
import { QuoteDeliveryHistory } from "./quote-delivery-history"
import { kindLabel } from "./quote-lines"
import { QuoteRevisionPaper } from "./quote-revision-paper"
import { quoteExpired, salesWorkPartyName } from "./quotes-filters"
import type { QuoteRecordActions } from "./use-quote-record-actions"

/*
 * A saved quote, sales order or held sale as a record, the same in its sheet
 * and on its full page (the Customers standard): what the last action left
 * to say, every detail, and the Preview, Items and Activity sections.
 */

type QuoteSection = "details" | "preview" | "items" | "activity"

/** Under the work item's key, so its refreshes also refresh the activity. */
function quoteActivityQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "activity"] as const)
}

/** Where staff choose between saved and current prices for this record. */
function priceChoiceHint(work: SalesWorkItem, sentRevision: boolean): string {
  if (work.status === "draft")
    return work.kind === "quotation"
      ? "When you send the quote, you choose to keep the saved prices or use current prices."
      : "When you accept the order, you choose to keep the saved prices or use current prices."
  // A sent quote's accept keeps the sent prices; only a revision changes them.
  if (sentRevision) return "Revise the quote to use current prices."
  return "When you accept, you choose to keep the saved prices or use current prices."
}

/**
 * What the record has to say before its details: the last action's notice
 * or why it stopped, a version that could not be read, the customer's
 * decline, and prices or stock that changed since the quote was saved.
 */
export function QuoteAlerts({
  work,
  actions,
}: {
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
}) {
  const { quote, revision } = actions
  const closed = work?.status === "fulfilled" || work?.status === "cancelled"
  const liveConditionsChanged =
    work !== undefined &&
    !closed &&
    (work.has_price_changes || work.has_availability_changes)
  const openForChanges = work?.status === "draft" || work?.status === "issued"
  return (
    <>
      {actions.notice ? (
        <p role="status" className="text-sm">
          {actions.notice}
        </p>
      ) : null}
      {actions.transition.error && actions.dialog === null ? (
        <ErrorAlert error={actions.transition.error} />
      ) : null}
      {actions.reloadError ? (
        <ErrorAlert error={actions.reloadError} title="Could not reload" />
      ) : null}
      {actions.pathNotice ? (
        <ErrorAlert
          error={null}
          title={actions.pathNotice}
          recovery="Sending and accepting wait until it loads."
          onRetry={() => void actions.reload()}
          isRetrying={actions.busy}
          retryLabel="Reload"
        />
      ) : null}
      {quote && revision.query.isError ? (
        <ErrorAlert
          error={revision.query.error}
          title="Latest quote state unavailable"
          onRetry={() => void revision.query.refetch()}
        />
      ) : null}
      {quote?.state === "declined" ? (
        <QuoteDeclineFacts quote={quote} books={actions.books} />
      ) : null}
      {liveConditionsChanged ? (
        <Alert variant={openForChanges ? "destructive" : "warning"}>
          <AlertTitle>
            {openForChanges
              ? "Prices or stock changed"
              : "Prices or stock changed since then"}
          </AlertTitle>
          <AlertDescription>
            {openForChanges
              ? `Check every highlighted item. ${priceChoiceHint(work, quote !== undefined)}`
              : "The accepted quote stays as it was. Availability is checked again when you make the invoice."}
            {openForChanges && work.has_availability_changes ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                disabled={actions.busy}
                onClick={() => void actions.reload()}
              >
                Check current prices and stock
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}

function DeclineFact({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words" dir="auto">
        {children}
      </dd>
    </div>
  )
}

/**
 * The customer's recorded decline of the current revision: when, by which
 * link recipient, and their optional reason. Staff revise for a new offer.
 */
function QuoteDeclineFacts({
  quote,
  books,
}: {
  quote: QuoteRevision
  books: boolean
}) {
  const decline = quote.decline
  return (
    <Alert variant="warning">
      <AlertTitle>Declined by customer</AlertTitle>
      <AlertDescription>
        {decline ? (
          <dl className="mt-2 grid min-w-0 gap-2">
            <DeclineFact label="Declined (Qatar time)">
              {formatQatarPostedOn(decline.declined_at)}
            </DeclineFact>
            <DeclineFact label="Link recipient">
              <bdi>{decline.recipient_email}</bdi>
            </DeclineFact>
            <DeclineFact label="Reason">
              {decline.reason ? (
                <span className="whitespace-pre-line">{decline.reason}</span>
              ) : (
                "No reason given"
              )}
            </DeclineFact>
          </dl>
        ) : (
          <p>Decline details are unavailable. Reload to read them.</p>
        )}
        <p className="mt-2">
          {books
            ? "Edit the quote to prepare a new offer; the declined version stays on record."
            : "An owner or accountant can edit this quote."}
        </p>
      </AlertDescription>
    </Alert>
  )
}

/**
 * Every detail of the record: its total, status and dates, what the saved
 * version says (reference, terms), the staff memo, the customer and the
 * invoices made from it. The register row's facts stand in until it loads.
 */
export function QuoteDetails({
  row,
  work,
  actions,
}: {
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
  actions: QuoteRecordActions
}) {
  const quote = actions.quote
  const kind = row?.kind ?? work?.kind
  const status = work?.status ?? row?.status
  const total = work?.total ?? row?.total
  const party = work ?? row
  const expiresAt = quote?.expires_at ?? row?.expires_at ?? null
  const quoteState = quote?.state ?? row?.quote_state ?? null
  const memo = work?.memo.trim() ? work.memo : null
  const expired =
    status !== undefined &&
    quoteExpired({ status, quote_state: quoteState, expires_at: expiresAt })
  const noun = kind ? kindLabel(kind) : "Quote"
  return (
    <RecordSections>
      <RecordSection title={noun} oneLine>
        <RecordRow icon={Money01Icon} label="Total">
          {total ? <MoneyText value={total} /> : <NotAdded>—</NotAdded>}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          {status ? (
            <QuoteStatusDot
              status={status}
              revisionState={quoteState}
              expired={expired}
            />
          ) : (
            "—"
          )}
        </RecordRow>
        <RecordRow icon={File01Icon} label="Type">
          {kind ? kindLabel(kind) : "—"}
        </RecordRow>
        <RecordRow icon={Calendar03Icon} label="Created">
          {formatQatarPostedOn(work?.created_at ?? row?.created_at ?? null)}
        </RecordRow>
        {kind === "held_cart" ? null : (
          <RecordRow icon={Clock01Icon} label="Valid until">
            {expiresAt ? formatQatarPostedOn(expiresAt) : "—"}
          </RecordRow>
        )}
        {quote?.snapshot.customer_reference ? (
          <RecordRow icon={Tag01Icon} label="Reference">
            <bdi dir="auto">{quote.snapshot.customer_reference}</bdi>
          </RecordRow>
        ) : null}
        {quote?.snapshot.terms ? (
          <RecordRow icon={Note01Icon} label="Terms">
            <bdi dir="auto" className="whitespace-pre-line">
              {quote.snapshot.terms}
            </bdi>
          </RecordRow>
        ) : null}
        <RecordRow icon={RefreshIcon} label="Last change">
          {formatQatarPostedOn(work?.updated_at ?? row?.updated_at ?? null)}
        </RecordRow>
        {memo ? (
          // Staff only; never printed or sent to the customer.
          <RecordRow icon={Note01Icon} label="Internal memo">
            <span dir="auto" className="whitespace-pre-line">
              {memo}
            </span>
          </RecordRow>
        ) : null}
      </RecordSection>
      <RecordSection title="Customer" oneLine>
        <RecordRow icon={UserIcon} label="Customer">
          <bdi dir="auto">{party ? salesWorkPartyName(party) : "—"}</bdi>
        </RecordRow>
      </RecordSection>
      {work?.fulfillments.length ? (
        <RecordSection title="Invoices" oneLine>
          {work.fulfillments.map((item) => (
            <RecordRow key={item.id} icon={Invoice01Icon} label="Invoice">
              <span className="flex min-w-0 flex-wrap items-center gap-x-3">
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: item.document_id }}
                  aria-disabled={actions.busy || undefined}
                  tabIndex={actions.busy ? -1 : undefined}
                  onClick={(event) => {
                    if (actions.transition.isLocked()) event.preventDefault()
                  }}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {item.document_number}
                </Link>
                <MoneyText value={item.total} />
              </span>
            </RecordRow>
          ))}
        </RecordSection>
      ) : null}
    </RecordSections>
  )
}

/**
 * The record's sections as tabs: Details (the sheet only; the full page
 * shows them in its left column), the paper Preview, the Items with their
 * availability and reserved stock, and Activity with email delivery.
 */
export function QuoteSections({
  row,
  work,
  actions,
  layout,
}: {
  row: SalesWorkSummary | undefined
  work: UseQueryResult<SalesWorkItem>
  actions: QuoteRecordActions
  layout: "sheet" | "page"
}) {
  const fullPage = layout === "page"
  const item = work.data
  const [section, setSection] = useState<QuoteSection>("details")
  const shownSection: QuoteSection =
    fullPage && section === "details" ? "preview" : section
  const kind = row?.kind ?? item?.kind
  const noun = kind ? kindLabel(kind) : "Quote"
  const itemCount = item?.lines.length ?? row?.line_count
  // Held sales record no activity.
  const hasActivity = kind !== "held_cart"
  const content = fullPage ? "mt-0" : "mt-2"
  const gate = (children: (work: SalesWorkItem) => ReactNode) => (
    <QueryGate
      isPending={!item && work.isPending}
      error={item ? null : work.error}
      onRetry={() => void work.refetch()}
      isRetrying={work.isFetching}
    >
      {item ? children(item) : null}
    </QueryGate>
  )

  const list = (
    <TabsList variant="bar" aria-label={`${noun} sections`}>
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      <TabsTrigger value="preview">
        <HugeiconsIcon icon={ViewIcon} aria-hidden="true" />
        Preview
      </TabsTrigger>
      <TabsTrigger value="items">
        <HugeiconsIcon icon={PackageIcon} aria-hidden="true" />
        Items
        {itemCount !== undefined ? (
          <span className="text-muted-foreground tabular-nums">
            {itemCount}
          </span>
        ) : null}
      </TabsTrigger>
      {hasActivity ? (
        <TabsTrigger value="activity">
          <HugeiconsIcon icon={Activity01Icon} aria-hidden="true" />
          Activity
        </TabsTrigger>
      ) : null}
    </TabsList>
  )

  return (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as QuoteSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <QuoteDetails row={row} work={item} actions={actions} />
          </TabsContent>
        )}
        <TabsContent value="preview" className={content}>
          {gate((loaded) => (
            <QuotePreview work={loaded} actions={actions} />
          ))}
        </TabsContent>
        <TabsContent value="items" className={content}>
          {gate((loaded) => (
            <div className="flex min-w-0 flex-col gap-6">
              <QuoteLines work={loaded} />
              <SalesReservationsPanel
                work={loaded}
                canReserve={actions.books}
                disabled={actions.busy}
                onChanged={() =>
                  actions.reloadWork().catch(actions.setReloadError)
                }
              />
            </div>
          ))}
        </TabsContent>
        {hasActivity ? (
          <TabsContent value="activity" className={content}>
            {gate((loaded) => (
              <QuoteActivity work={loaded} actions={actions} />
            ))}
          </TabsContent>
        ) : null}
      </RecordPageTabs>
    </Tabs>
  )
}

/**
 * Each saved line: what remains to invoice at its saved price, the current
 * price when it changed, and whether it is available now.
 */
function QuoteLines({ work }: { work: SalesWorkItem }) {
  const closed = work.status === "fulfilled" || work.status === "cancelled"
  if (!work.lines.length)
    return <p className="py-3 text-sm text-muted-foreground">No item lines.</p>
  return (
    <ul
      aria-label="Lines"
      className="flex min-w-0 flex-col divide-y divide-border"
    >
      {work.lines.map((line) => {
        const unit = line.pack_symbol ?? line.base_unit_symbol
        return (
          <li
            key={line.id}
            className="flex min-w-0 flex-col gap-1 py-3 text-sm"
          >
            <span className="flex min-w-0 items-start justify-between gap-3">
              <span className="flex min-w-0 flex-col gap-1">
                <bdi className="font-medium break-words">{line.item_name}</bdi>
                {line.sku ? (
                  <bdi className="truncate text-xs text-muted-foreground">
                    {line.sku}
                  </bdi>
                ) : null}
              </span>
              <span className="shrink-0 tabular-nums">
                <MoneyText value={line.line_amount} />
              </span>
            </span>
            <span className="text-xs text-muted-foreground">
              <bdi dir="ltr">
                {displayQuantity(line.transaction_quantity ?? line.quantity)}
                {unit ? ` ${unit}` : ""}
              </bdi>{" "}
              × <MoneyText value={line.unit_price} />
              {line.price_changed ? (
                <>
                  {" "}
                  · now{" "}
                  {line.current_unit_price ? (
                    <MoneyText value={line.current_unit_price} />
                  ) : (
                    "no saved price"
                  )}
                </>
              ) : null}
              {" · "}
              {displayQuantity(line.remaining_quantity)}{" "}
              {line.base_unit_symbol ?? ""} remaining
            </span>
            {!closed && Number(line.remaining_quantity) > 0 ? (
              <span>
                <Badge variant={line.available ? "secondary" : "destructive"}>
                  {line.available
                    ? "Available now"
                    : (line.availability_reason ?? "Unavailable")}
                </Badge>
              </span>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The customer's paper: the frozen revision when one exists, otherwise the
 * saved lines, marked as not a saved version.
 */
function QuotePreview({
  work,
  actions,
}: {
  work: SalesWorkItem
  actions: QuoteRecordActions
}) {
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const { revision, quote } = actions
  if (revision.read.status === "pending")
    return <LoadingBlock label="Loading quote" />
  if (quote)
    return (
      <PaperPreview label="Quote">
        <QuoteRevisionPaper quote={quote} />
      </PaperPreview>
    )
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {revision.read.status === "error" && !actions.pathNotice ? (
        <ErrorAlert
          error={revision.query.error}
          title="This quote version could not be loaded"
          onRetry={() => void revision.query.refetch()}
        />
      ) : null}
      <p className="text-sm text-muted-foreground">
        Not a saved version. The paper shows the saved items.
      </p>
      <PaperPreview label={`${kindLabel(work.kind)} preview`}>
        <DraftDocumentPaper
          kind="quotation"
          title={kindLabel(work.kind)}
          record={{
            number: work.work_number,
            state: "Not a saved version",
          }}
          issuerName={settings.data?.shop_name || "Your shop"}
          customer={work.party_name ? { name: work.party_name } : null}
          lines={work.lines.map((line) => ({
            key: line.id,
            title: line.item_name,
            identity: line.sku ? [line.sku] : [],
            quantityLabel: `${displayQuantity(line.transaction_quantity ?? line.quantity)}${(line.pack_symbol ?? line.base_unit_symbol) ? ` ${line.pack_symbol ?? line.base_unit_symbol}` : ""}`,
            unitPrice: line.unit_price,
            amount: line.line_amount,
          }))}
          totals={{
            subtotal: work.total,
            discount: "0.00",
            total: work.total,
          }}
          footnote="Saved items. Prices and availability are checked again when the sale is invoiced."
        />
      </PaperPreview>
    </div>
  )
}

/** The record's history, then the emails sent of the current version. */
function QuoteActivity({
  work,
  actions,
}: {
  work: SalesWorkItem
  actions: QuoteRecordActions
}) {
  const quote = actions.quote
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {work.kind === "held_cart" ? null : (
        <ActivityTimeline
          queryKey={quoteActivityQueryKey(work.id)}
          queryFn={(signal) => fetchQuoteActivity(work.id, signal)}
        />
      )}
      {quote && actions.caps.send ? (
        <section
          aria-label="Email delivery history"
          className="flex min-w-0 flex-col gap-2"
        >
          <h3 className="text-sm font-medium">Email delivery history</h3>
          <QuoteDeliveryHistory
            key={`${quote.revision_id}:${quote.snapshot_hash}`}
            quote={quote}
            canReadHistory={actions.caps.send}
          />
        </section>
      ) : null}
    </div>
  )
}
