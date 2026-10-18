import { useEffect, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  Calendar03Icon,
  Clock01Icon,
  File01Icon,
  Note01Icon,
  RefreshIcon,
  Tag01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { QuoteStatusBadge } from "@/components/document-status-badges"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { TaskActionBar } from "@/components/task-action-bar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Item } from "@/components/ui/item"
import { cn } from "@/lib/utils"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { ActivityTimeline } from "@/features/sales-documents/activity-timeline"
import { DraftDocumentPaper } from "@/features/sales-documents/draft-document-paper"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { SalesReservationsPanel } from "@/features/sales/sales-reservations-panel"
import {
  fetchQuoteActivity,
  fetchSalesWorkItem,
  fetchSettings,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { QuoteRevisionState } from "@/lib/document-status"
import { formatQatarPostedOn } from "@/lib/posted-on"
import type { QuoteRevision } from "@/lib/quote-approval"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { isBooksRole } from "@/lib/roles"
import type { SalesWorkFulfillmentResult, SalesWorkItem } from "@/lib/types"
import { ConvertToInvoiceSheet } from "./convert-to-invoice-sheet"
import { QuoteCommandDialog } from "./quote-command-dialog"
import {
  useQuoteRevisionCommand,
  type QuoteCommandAction,
} from "./use-quote-revision-command"
import { QuoteDeliveryHistory } from "./quote-delivery-history"
import {
  cancelNoun,
  quoteMenuActions,
  quotePath,
  quotePathNotice,
  quotePrimaryAction,
  type QuoteActionId,
} from "./quote-lifecycle"
import { quoteDuplicateReason, useDuplicateQuote } from "./quote-duplicate"
import { QuoteFact, QuoteFacts, QuoteInternalMemo } from "./quote-facts"
import { kindLabel } from "./quote-lines"
import { quoteExpired } from "./quotes-filters"
import { QuotePdfDialog } from "./quote-pdf-dialog"
import { QuoteRevisionPaper } from "./quote-revision-paper"
import { QuoteAcceptanceDialog, QuoteConfirmDialog } from "./quote-transitions"
import { useQuoteTransition } from "./use-quote-transition"
import { quoteCapabilities, useQuoteRevision } from "./use-quote-revision"

/** Under the work item's key, so its refreshes also refresh the activity. */
function quoteActivityQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "activity"] as const)
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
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
            <Fact label="Declined (Qatar time)">
              {formatQatarPostedOn(decline.declined_at)}
            </Fact>
            <Fact label="Link recipient">
              <bdi>{decline.recipient_email}</bdi>
            </Fact>
            <Fact label="Reason">
              {decline.reason ? (
                <span className="whitespace-pre-line">{decline.reason}</span>
              ) : (
                "No reason given"
              )}
            </Fact>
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
 * Saved (non-draft) quotation, sales order or held cart: a summary column
 * beside the customer paper. The frozen revision paper is shown when one
 * exists; otherwise the saved lines, marked as not a frozen revision. One
 * primary action per state; everything else is in the Actions menu.
 */
export function QuoteRecordPage({
  work,
  done,
  onClearDone,
}: {
  work: SalesWorkItem
  done?: "issued" | "accepted"
  onClearDone?: () => void
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const caps = quoteCapabilities(user, books)
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const revision = useQuoteRevision(work, caps.readRevision)
  const quote = revision.quote
  const path = quotePath(work, revision.read, caps)
  const primary = quotePrimaryAction({
    work,
    path,
    revision: revision.read,
    caps,
  })
  const menu = quoteMenuActions({
    work,
    path,
    revision: revision.read,
    caps,
    primary,
  })
  const pathNotice = quotePathNotice(work, path, revision.read)
  const transition = useQuoteTransition()
  const command = useQuoteRevisionCommand(work.id)
  const [commandAction, setCommandAction] = useState<QuoteCommandAction | null>(
    null
  )
  const [dialog, setDialog] = useState<
    "accept" | "cancel" | "pdf" | "convert" | null
  >(null)
  const [notice, setNotice] = useState("")
  const [dismissedDone, setDismissedDone] = useState<typeof done>()
  const doneMatchesStatus =
    done === "issued"
      ? work.status === "issued" && (!quote || quote.state === "pending")
      : done === "accepted"
        ? work.status === "accepted" && (!quote || quote.state === "accepted")
        : false
  useEffect(() => {
    // Includes customer decline/acceptance learned from a revision refresh.
    if (done && !doneMatchesStatus) onClearDone?.()
  }, [done, doneMatchesStatus, onClearDone])

  function clearSuccess() {
    setDismissedDone(done)
    onClearDone?.()
  }
  const [reloadError, setReloadError] = useState<unknown>(null)
  const [reloading, setReloading] = useState(false)
  const duplicate = useDuplicateQuote()
  const busy =
    transition.pending || command.pending || reloading || duplicate.pending

  async function reloadWork() {
    const latest = await fetchSalesWorkItem(work.id)
    queryClient.setQueryData(keys.salesWorkItem(latest.id), latest)
  }

  async function reload() {
    setReloading(true)
    setReloadError(null)
    try {
      await reloadWork()
      if (revision.read.status !== "skipped") await revision.query.refetch()
      setNotice("")
    } catch (error) {
      setReloadError(error)
    } finally {
      setReloading(false)
    }
  }

  function runAction(id: QuoteActionId) {
    if (transition.isLocked() || command.pending) return
    if (
      [
        "record-acceptance",
        "revise",
        "convert",
        "invoice-remaining",
        "cancel",
      ].includes(id)
    )
      clearSuccess()
    if (id === "send") setCommandAction("send")
    else if (id === "record-acceptance") {
      if (path === "detailed") setCommandAction("accept")
      else {
        transition.reset()
        setDialog("accept")
      }
    } else if (id === "revise") setCommandAction("revise")
    else if (id === "convert" || id === "invoice-remaining")
      setDialog("convert")
    else if (id === "download-pdf") setDialog("pdf")
    else if (id === "reload") void reload()
    else if (id === "cancel") {
      transition.reset()
      setDialog("cancel")
    }
  }

  async function posted(result: SalesWorkFulfillmentResult) {
    queryClient.setQueryData(keys.salesWorkItem(work.id), result.work_item)
    await queryClient.invalidateQueries({ queryKey: keys.salesWork })
  }

  const revisionState = (quote?.state ?? null) as QuoteRevisionState | null
  const primaryButton = primary ? (
    <Button
      size="header-action"
      disabled={busy || Boolean(primary.disabledReason)}
      aria-describedby={
        primary.disabledReason ? "quote-record-primary-reason" : undefined
      }
      onClick={() => runAction(primary.id)}
    >
      {primary.label}
    </Button>
  ) : null
  const closed = work.status === "fulfilled" || work.status === "cancelled"
  const liveConditionsChanged =
    !closed && (work.has_price_changes || work.has_availability_changes)
  const openForChanges = work.status === "draft" || work.status === "issued"

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        leading={
          <Link
            to="/quotes"
            aria-label="Back to quotes"
            aria-disabled={busy || undefined}
            onClick={(event) => {
              if (transition.isLocked()) event.preventDefault()
            }}
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon" }),
              "shrink-0"
            )}
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              aria-hidden="true"
              className="rtl:rotate-180"
            />
          </Link>
        }
        title={work.work_number}
        titleProps={{ compact: true, wrapOnPhone: true }}
        actions={
          <DocumentActionsMenu
            disabled={busy}
            groups={[
              {
                id: "record",
                actions: menu.map((action) => ({
                  id: action.id,
                  label: action.label,
                  disabledReason: action.disabledReason,
                  variant: action.destructive ? "destructive" : undefined,
                  onSelect: () => runAction(action.id),
                })),
              },
              {
                id: "copy",
                actions: [
                  {
                    id: "duplicate",
                    label: "Duplicate quote",
                    disabledReason: quoteDuplicateReason(work),
                    onSelect: () => duplicate.duplicate(work),
                  },
                ],
              },
            ]}
          />
        }
      />
      {done && doneMatchesStatus && done !== dismissedDone ? (
        <Alert>
          <AlertTitle>
            {done === "issued" ? "Quote sent" : "Order accepted"}
          </AlertTitle>
          <AlertDescription>
            <span className="flex flex-wrap items-center gap-2">
              <Link
                to="/quotes/new"
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" })
                )}
              >
                New quote
              </Link>
              {onClearDone ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={clearSuccess}
                >
                  Dismiss
                </Button>
              ) : null}
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          {quote?.state === "declined" ? (
            <QuoteDeclineFacts quote={quote} books={books} />
          ) : null}
          <section
            aria-label="Quote summary"
            className="flex min-w-0 flex-col gap-3"
          >
            <QuoteStatusBadge
              status={work.status}
              revisionState={revisionState}
              expired={quoteExpired({
                status: work.status,
                quote_state: revisionState,
                expires_at: quote?.expires_at ?? null,
              })}
            />
            <dl className="grid min-w-0 grid-cols-2 gap-4">
              <Fact label="Total">
                <MoneyText value={work.total} />
              </Fact>
            </dl>
            {primary?.disabledReason ? (
              <p
                id="quote-record-primary-reason"
                className="text-sm text-muted-foreground"
              >
                {primary.label}: {primary.disabledReason}
              </p>
            ) : null}
            {primaryButton ? (
              <div className="hidden md:flex md:flex-col">{primaryButton}</div>
            ) : null}
            {quote && caps.send ? (
              <Collapsible className="min-w-0">
                <CollapsibleTrigger
                  render={<Button variant="ghost" size="sm" />}
                >
                  Email delivery history
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="pt-3">
                    <QuoteDeliveryHistory
                      key={`${quote.revision_id}:${quote.snapshot_hash}`}
                      quote={quote}
                      canReadHistory={caps.send}
                    />
                  </div>
                </CollapsibleContent>
              </Collapsible>
            ) : null}
          </section>
          {pathNotice ? (
            <Alert variant="warning">
              <AlertTitle>{pathNotice}</AlertTitle>
              <AlertDescription>
                This quote could not be loaded, so sending and accepting are
                paused.
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  disabled={busy}
                  onClick={() => void reload()}
                >
                  Reload
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm">
              {notice}
            </p>
          ) : null}
          {transition.error && dialog === null ? (
            <ErrorAlert error={transition.error} />
          ) : null}
          {reloadError ? (
            <ErrorAlert error={reloadError} title="Could not reload" />
          ) : null}
          {quote && revision.query.isError ? (
            <ErrorAlert
              error={revision.query.error}
              title="Latest quote state unavailable"
              onRetry={() => void revision.query.refetch()}
            />
          ) : null}
          <QuoteFacts>
            <QuoteFact icon={UserIcon} label="Customer">
              <bdi dir="auto">{work.party_name ?? "Walk-in customer"}</bdi>
            </QuoteFact>
            <QuoteFact icon={File01Icon} label="Type">
              {kindLabel(work.kind)}
            </QuoteFact>
            <QuoteFact icon={Calendar03Icon} label="Created">
              {formatQatarPostedOn(work.created_at)}
            </QuoteFact>
            {quote ? (
              <QuoteFact icon={Clock01Icon} label="Valid until (Qatar time)">
                {formatQatarPostedOn(quote.expires_at)}
              </QuoteFact>
            ) : null}
            {quote?.snapshot.customer_reference ? (
              <QuoteFact icon={Tag01Icon} label="Customer reference">
                <bdi dir="auto">{quote.snapshot.customer_reference}</bdi>
              </QuoteFact>
            ) : null}
            {quote?.snapshot.terms ? (
              <QuoteFact icon={Note01Icon} label="Terms">
                <bdi dir="auto" className="whitespace-pre-line">
                  {quote.snapshot.terms}
                </bdi>
              </QuoteFact>
            ) : null}
            <QuoteFact icon={RefreshIcon} label="Last change">
              {formatQatarPostedOn(work.updated_at)}
            </QuoteFact>
          </QuoteFacts>
          <QuoteInternalMemo memo={work.memo} />
          {liveConditionsChanged ? (
            <Alert variant={openForChanges ? "destructive" : "warning"}>
              <AlertTitle>
                {openForChanges
                  ? "Prices or stock changed"
                  : "Prices or stock changed since then"}
              </AlertTitle>
              <AlertDescription>
                {openForChanges
                  ? "Check every highlighted item. When you accept, you choose to keep the saved prices or use current prices."
                  : "The accepted quote stays as it was. Availability is checked again when you make the invoice."}
                {openForChanges && work.has_availability_changes ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    disabled={busy}
                    onClick={() => void reload()}
                  >
                    Check current prices and stock
                  </Button>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          <section aria-label="Lines" className="flex min-w-0 flex-col gap-2">
            <h2 className="text-sm font-medium">Lines</h2>
            <ul className="flex flex-col divide-y text-sm">
              {work.lines.map((line) => (
                <li key={line.id} className="flex flex-col gap-1 py-2">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 font-medium" dir="auto">
                      {line.item_name}
                    </span>
                    <MoneyText value={line.line_amount} />
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {displayQuantity(line.remaining_quantity)}{" "}
                    {line.base_unit_symbol ?? ""} remaining · saved price{" "}
                    <MoneyText value={line.unit_price} />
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
                  </span>
                  {!closed && Number(line.remaining_quantity) > 0 ? (
                    <span>
                      <Badge
                        variant={line.available ? "secondary" : "destructive"}
                      >
                        {line.available
                          ? "Available now"
                          : (line.availability_reason ?? "Unavailable")}
                      </Badge>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
          <p className="text-sm text-muted-foreground">
            Saving or accepting does not reserve stock or move money. Stock is
            only checked when you make the invoice.
          </p>
          <SalesReservationsPanel
            work={work}
            canReserve={books}
            disabled={busy}
            onChanged={() => reloadWork().catch(setReloadError)}
          />
          {work.fulfillments.length ? (
            <section
              aria-label="Invoices"
              className="flex min-w-0 flex-col gap-2"
            >
              <h2 className="text-sm font-medium">Invoices</h2>
              {work.fulfillments.map((item) => (
                <Item
                  key={item.id}
                  variant="outline"
                  size="sm"
                  render={
                    <Link
                      to="/documents/$documentId"
                      params={{ documentId: item.document_id }}
                    />
                  }
                  aria-disabled={busy || undefined}
                  tabIndex={busy ? -1 : undefined}
                  onClick={(event) => {
                    if (transition.isLocked()) event.preventDefault()
                  }}
                  className="justify-between"
                >
                  <span>{item.document_number}</span>
                  <MoneyText value={item.total} />
                </Item>
              ))}
            </section>
          ) : null}
          {work.kind === "held_cart" ? null : (
            <ActivityTimeline
              queryKey={quoteActivityQueryKey(work.id)}
              queryFn={(signal) => fetchQuoteActivity(work.id, signal)}
            />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {revision.read.status === "pending" ? (
            <LoadingBlock label="Loading quote" />
          ) : quote ? (
            <PaperPreview label="Quote">
              <QuoteRevisionPaper quote={quote} />
            </PaperPreview>
          ) : (
            <>
              {revision.read.status === "error" && !pathNotice ? (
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
            </>
          )}
        </div>
      </div>
      <div className="md:hidden">
        {primaryButton ? <TaskActionBar>{primaryButton}</TaskActionBar> : null}
      </div>
      <QuoteAcceptanceDialog
        open={dialog === "accept"}
        onOpenChange={(open) => setDialog(open ? "accept" : null)}
        work={work}
        transition={transition}
        title="Mark as accepted"
      />
      <QuoteConfirmDialog
        open={dialog === "cancel"}
        onOpenChange={(open) => setDialog(open ? "cancel" : null)}
        title={`Cancel ${work.work_number}?`}
        description={`Cancelling closes this ${cancelNoun(work.kind)}. It can't be accepted or invoiced afterwards; invoices already made stay unchanged.`}
        confirmLabel={`Cancel ${cancelNoun(work.kind)}`}
        destructive
        transition={transition}
        onConfirm={() =>
          transition.run(work, { action: "cancel" }, () => setDialog(null))
        }
      />
      <QuoteCommandDialog
        work={work}
        quote={quote}
        action={commandAction}
        onActionChange={setCommandAction}
        command={command}
        onChanged={async () => {
          await reloadWork()
          await queryClient.invalidateQueries({ queryKey: keys.salesWork })
        }}
        refetchRevision={async () => {
          const latest = await revision.query.refetch()
          return { error: latest.error }
        }}
        onNotice={setNotice}
      />
      {quote ? (
        <QuotePdfDialog
          key={`${quote.revision_id}:${quote.snapshot_hash}`}
          open={dialog === "pdf"}
          onOpenChange={(open) => setDialog(open ? "pdf" : null)}
          quote={quote}
          onReload={async () => {
            const latest = await revision.query.refetch()
            if (latest.error) throw latest.error
            if (!latest.data) throw new Error("The quote could not be loaded.")
            return latest.data
          }}
        />
      ) : null}
      {work.status === "accepted" ||
      work.status === "partially_fulfilled" ||
      work.status === "fulfilled" ? (
        <ConvertToInvoiceSheet
          open={dialog === "convert"}
          onOpenChange={(open) => setDialog(open ? "convert" : null)}
          work={work}
          onPosted={posted}
        />
      ) : null}
    </div>
  )
}
