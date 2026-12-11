import { useState, type ReactNode } from "react"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  Note01Icon,
  PackageIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons"

import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock, QueryGate } from "@/components/query-state"
import {
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordPageTabs } from "@/components/record-page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { CompactEmpty } from "@/components/compact-empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ActivityTimeline } from "@/features/sales-documents/activity-timeline"
import { displayQuantity } from "@/lib/money"
import { DraftDocumentPaper } from "@/features/sales-documents/draft-document-paper"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { SalesReservationsPanel } from "@/features/sales/sales-reservations-panel"
import { fetchQuoteActivity, fetchSettings } from "@/lib/api"
import { formatShopPostedOn } from "@/lib/posted-on"
import type { QuoteRevision } from "@/lib/quote-approval"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"
import { QuoteDeliveryHistory } from "./quote-delivery-history"
import { quoteActivityQueryKey } from "./quote-record-api"
import { kindLabel } from "./quote-lines"
import { QuoteRevisionPaper } from "./quote-revision-paper"
import { QuoteLinesTable } from "./quote-row-details"
import type { QuoteRecordActions } from "./use-quote-record-actions"

/*
 * A saved quote, sales order or held sale as a record, the same in its sheet
 * and on its full page (the Customers standard): what the last action left
 * to say, every detail, and the Preview, Items and Activity sections.
 */

type QuoteSection = "details" | "preview" | "items" | "activity"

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
            <DeclineFact label="Declined">
              {formatShopPostedOn(decline.declined_at)}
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
  const memo = work?.memo.trim() ? work.memo : null
  const noun = kind ? kindLabel(kind) : "Quote"
  const hasOffer = Boolean(
    quote?.snapshot.customer_reference || quote?.snapshot.terms || memo
  )
  // The total, status, type, dates and customer already show once as the
  // page's properties; only what they do not carry is here.
  if (!hasOffer && !work?.fulfillments.length)
    return <CompactEmpty kind="nothing-yet">Nothing more to show.</CompactEmpty>
  return (
    <RecordSections>
      {hasOffer ? (
        <RecordSection title={noun}>
          {quote?.snapshot.customer_reference ? (
            <RecordRow label="Reference">
              <bdi dir="auto">{quote.snapshot.customer_reference}</bdi>
            </RecordRow>
          ) : null}
          {quote?.snapshot.terms ? (
            <RecordRow label="Terms">
              <bdi dir="auto" className="whitespace-pre-line">
                {quote.snapshot.terms}
              </bdi>
            </RecordRow>
          ) : null}
          {memo ? (
            // Staff only; never printed or sent to the customer.
            <RecordRow label="Internal memo">
              <span dir="auto" className="whitespace-pre-line">
                {memo}
              </span>
            </RecordRow>
          ) : null}
        </RecordSection>
      ) : null}
      {work?.fulfillments.length ? (
        <RecordSection title="Invoices">
          {work.fulfillments.map((item) => (
            <RecordRow key={item.id} label="Invoice">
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
    <TabsList variant="scroll" aria-label={`${noun} sections`}>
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
              <QuoteLinesTable work={loaded} />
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
 * The customer's paper: the frozen revision when one exists, otherwise the
 * saved lines, marked as not a saved version.
 */
export function QuotePreview({
  work,
  actions,
  canvas = false,
}: {
  work: SalesWorkItem
  actions: QuoteRecordActions
  /** The quote page's dotted canvas with zoom. */
  canvas?: boolean
}) {
  const look = canvas
    ? ({ canvas: "dots", zoomable: true } as const)
    : ({ canvas: "plain", zoomable: false } as const)
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const { revision, quote } = actions
  if (revision.read.status === "pending")
    return <LoadingBlock label="Loading quote" />
  if (quote)
    return (
      <PaperPreview label="Quote" {...look}>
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
      <PaperPreview label={`${kindLabel(work.kind)} preview`} {...look}>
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
export function QuoteActivity({
  work,
  actions,
  timeline = "icons",
}: {
  work: SalesWorkItem
  actions: QuoteRecordActions
  /** "dots" on the quote page's History tab. */
  timeline?: "icons" | "dots"
}) {
  const quote = actions.quote
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {work.kind === "held_cart" ? null : (
        <ActivityTimeline
          queryKey={quoteActivityQueryKey(work.id)}
          queryFn={(signal) => fetchQuoteActivity(work.id, signal)}
          variant={timeline}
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
