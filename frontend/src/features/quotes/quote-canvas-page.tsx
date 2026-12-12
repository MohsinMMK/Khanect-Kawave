import { useState, type ReactNode } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { FileDownloadIcon } from "@hugeicons/core-free-icons"

import { DocumentCanvasPage } from "@/components/document-canvas-page"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SalesReservationsPanel } from "@/features/sales/sales-reservations-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { calendarDaysBetween } from "@/features/invoices/invoice-terms"
import { QuoteStatusDot } from "@/features/sales-documents/document-status-dots"
import { frozenDocumentTitle } from "@/features/sales-documents/document-look"
import { fetchQuoteActivity } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import { formatShopDay, shopDay, shopToday } from "@/lib/shop-time"
import type { SalesWorkItem } from "@/lib/types"
import { kindLabel } from "./quote-lines"
import { QUOTE_ACTION_ICONS, type QuoteAction } from "./quote-lifecycle"
import {
  markQuoteExpired,
  quoteActivityQueryKey,
  useQuoteVersions,
  type QuoteVersionSummary,
} from "./quote-record-api"
import {
  QuoteActivity,
  QuoteAlerts,
  QuoteDetails,
  QuotePreview,
} from "./quote-record-parts"
import { QuoteLinesTable } from "./quote-row-details"
import type { QuoteRecordActions } from "./use-quote-record-actions"

/** Activity that means the customer opened the offer. */
const VIEWED_KINDS = new Set(["public_link_viewed", "quote_viewed"])
/** Activity that means the offer already went to the customer by email. */
const SENT_KINDS = new Set(["emailed", "sent"])

/**
 * "5 days left", "Last day" or "Expired"; null without a valid-until time.
 * Expired follows the instant; the day count follows the shop's calendar.
 */
function daysLeftWords(expiresAt: string | null | undefined): {
  words: string
  expired: boolean
} | null {
  if (!expiresAt) return null
  const end = new Date(expiresAt).getTime()
  if (Number.isNaN(end)) return null
  if (end <= Date.now()) return { words: "Expired", expired: true }
  const lastDay = shopDay(expiresAt)
  const days = lastDay ? calendarDaysBetween(shopToday(), lastDay) : null
  if (days === null) return null
  if (days <= 0) return { words: "Last day", expired: false }
  return {
    words: `${days} ${days === 1 ? "day" : "days"} left`,
    expired: false,
  }
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  )
}

const VERSION_STATES: Record<QuoteVersionSummary["state"], string> = {
  pending: "Sent",
  accepted: "Approved",
  superseded: "Replaced",
  cancelled: "Cancelled",
  declined: "Declined",
}

/** Every sent version, newest first; the one on the paper is marked. */
function QuoteVersions({
  versions,
  current,
}: {
  versions: readonly QuoteVersionSummary[]
  current: number | null
}) {
  if (versions.length === 0) return null
  return (
    <section
      aria-labelledby="quote-versions-title"
      className="flex flex-col gap-2"
    >
      <SectionTitle id="quote-versions-title" level={3} size="sm">
        Versions
      </SectionTitle>
      <ol className="flex flex-col divide-y">
        {versions.map((version) => {
          const isCurrent = version.revision_number === current
          return (
            <li
              key={version.revision_number}
              aria-current={isCurrent ? "true" : undefined}
            >
              <Item variant="list-row" size="row-flush">
                <ItemContent>
                  <ItemTitle>
                    <span className="tabular-nums">
                      v{version.revision_number}
                    </span>
                    {VERSION_STATES[version.state]} ·{" "}
                    {formatShopDay(version.issued_at)}
                    {isCurrent ? (
                      <Badge variant="secondary">Showing</Badge>
                    ) : null}
                  </ItemTitle>
                  {version.line_summary ? (
                    <ItemDescription dir="auto">
                      {version.line_summary}
                    </ItemDescription>
                  ) : null}
                </ItemContent>
                <span className="shrink-0 text-sm">
                  <MoneyText value={version.total} />
                </span>
              </Item>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/**
 * A sent quotation on its full page (`/quotes/<id>`), as a document canvas:
 * the left panel holds its title, number and version, status and days
 * left, the next step with Edit quote and Share link, Details and
 * Activity tabs, the versions and Mark expired; the paper sits on the
 * dotted canvas, under a strip that says when the customer viewed it.
 * Sales orders and held sales keep the record page.
 */
export function QuoteCanvasPage({
  work,
  actions,
  stale,
  doneBanner,
  onClose,
  moreMenu,
}: {
  work: SalesWorkItem
  actions: QuoteRecordActions
  stale: ReactNode
  /** "Quote sent" with New quote, right after sending. */
  doneBanner: ReactNode
  onClose: () => void
  moreMenu: ReactNode
}) {
  const quote = actions.quote
  const [tab, setTab] = useState("details")
  const [expireOpen, setExpireOpen] = useState(false)
  const activity = useQuery({
    queryKey: quoteActivityQueryKey(work.id),
    queryFn: ({ signal }) => fetchQuoteActivity(work.id, signal),
  })
  const versions = useQuoteVersions(work.id, actions.caps.readRevision)
  const expire = useMutation({
    mutationFn: (seen: { expected_version: number; revision_id: string }) =>
      markQuoteExpired(work.id, seen),
    onSuccess: async () => {
      setExpireOpen(false)
      await actions.reload()
      await versions.refetch()
    },
  })

  const title =
    (quote ? frozenDocumentTitle(quote) : null) ?? work.title ?? null
  const versionLabel = quote ? `v${quote.revision_number}` : null
  const number = versionLabel
    ? `${work.work_number} · ${versionLabel}`
    : work.work_number
  const left =
    quote?.state === "pending" ? daysLeftWords(quote.expires_at) : null
  const status = (
    <QuoteStatusDot
      status={work.status}
      revisionState={quote?.state ?? null}
      expired={left?.expired}
    />
  )
  const events = activity.data ?? []
  const viewed = [...events]
    .reverse()
    .find((event) => VIEWED_KINDS.has(event.kind))
  const alreadySent = events.some((event) => SENT_KINDS.has(event.kind))
  const usable = (action: QuoteAction | null | undefined) =>
    action && !action.disabledReason ? action : null
  const primary = usable(actions.primary)
  const menuAction = (id: QuoteAction["id"]) =>
    usable(actions.menu.find((action) => action.id === id))
  const revise = primary?.id === "revise" ? null : menuAction("revise")
  const share = menuAction("share")
  const canPdf =
    actions.caps.exportPdf &&
    actions.revision.read.status === "loaded" &&
    Boolean(quote)
  // Mark expired comes with the versions list on the server (0136).
  const canExpire =
    actions.books &&
    work.status === "issued" &&
    quote?.state === "pending" &&
    !left?.expired &&
    Array.isArray(versions.data)
  const primaryLabel =
    primary?.id === "send" && alreadySent ? "Remind" : primary?.label

  const buttons =
    primary || revise || share ? (
      <div className="flex flex-wrap gap-2">
        {primary ? (
          <Button
            type="button"
            aria-haspopup="dialog"
            disabled={actions.busy}
            onClick={() => actions.runAction(primary.id)}
          >
            {primaryLabel}
          </Button>
        ) : null}
        {revise ? (
          <Button
            type="button"
            variant="outline"
            disabled={actions.busy}
            onClick={() => actions.runAction("revise")}
          >
            <HugeiconsIcon
              icon={QUOTE_ACTION_ICONS.revise}
              aria-hidden="true"
              data-icon="inline-start"
            />
            Edit quote
          </Button>
        ) : null}
        {share ? (
          <Button
            type="button"
            variant="outline"
            aria-haspopup="dialog"
            disabled={actions.busy}
            onClick={() => actions.runAction("share")}
          >
            <HugeiconsIcon
              icon={QUOTE_ACTION_ICONS.share}
              aria-hidden="true"
              data-icon="inline-start"
            />
            Share link
          </Button>
        ) : null}
      </div>
    ) : null

  // The band names the number and, on desktop, the status and amount; the
  // panel adds the title and the days left. Phones have no band for them.
  const heading = (phone: boolean) => (
    <div className="flex flex-col gap-1">
      <SectionTitle className="break-words" dir="auto">
        {title ?? kindLabel(work.kind)}
      </SectionTitle>
      {phone || left ? (
        <div className="flex flex-wrap items-center gap-2">
          {phone ? status : null}
          {left ? (
            <span className="text-sm text-muted-foreground">{left.words}</span>
          ) : null}
        </div>
      ) : null}
      {phone ? (
        <AmountFigure>
          {formatMoney(quote?.render_document?.amounts?.total ?? work.total)}
        </AmountFigure>
      ) : null}
    </div>
  )

  const details = (
    <div className="flex min-w-0 flex-col gap-6">
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-3">
        <Fact label="Customer">
          <bdi>{work.party_name ?? "No customer"}</bdi>
        </Fact>
        {quote ? (
          <Fact label="Date">{formatShopDay(quote.issued_at)}</Fact>
        ) : null}
        {quote ? (
          <Fact label="Valid until">{formatShopDay(quote.expires_at)}</Fact>
        ) : null}
        {work.owner_name ? (
          <Fact label="By">
            <bdi>{work.owner_name}</bdi>
          </Fact>
        ) : null}
      </dl>
      <QuoteDetails row={undefined} work={work} actions={actions} />
      <section aria-label="Items" className="flex min-w-0 flex-col gap-3">
        <QuoteLinesTable work={work} />
        <SalesReservationsPanel
          work={work}
          canReserve={actions.books}
          disabled={actions.busy}
          onChanged={() => actions.reloadWork().catch(actions.setReloadError)}
        />
      </section>
      {versions.data ? (
        <QuoteVersions
          versions={versions.data}
          current={quote?.revision_number ?? null}
        />
      ) : null}
    </div>
  )
  const history = (
    <QuoteActivity work={work} actions={actions} timeline="dots" />
  )

  const ending = canExpire ? (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={actions.busy}
        onClick={() => {
          expire.reset()
          setExpireOpen(true)
        }}
      >
        Mark expired
      </Button>
    </div>
  ) : null

  const notice = viewed ? (
    <div className="px-4 pt-3">
      <Alert variant="info" role="note">
        <AlertDescription>
          Viewed by the customer {formatShopDay(viewed.at)}. Editing the quote
          makes a new version.
        </AlertDescription>
      </Alert>
    </div>
  ) : null

  const sections = (
    <Tabs value={tab} onValueChange={(value) => setTab(value)}>
      <TabsList aria-label="Quote sections">
        <TabsTrigger value="details">Details</TabsTrigger>
        <TabsTrigger value="history">Activity</TabsTrigger>
      </TabsList>
      <TabsContent value="details" className="mt-4">
        {details}
      </TabsContent>
      <TabsContent value="history" className="mt-4">
        {history}
      </TabsContent>
    </Tabs>
  )

  return (
    <>
      <DocumentCanvasPage
        section="Quotes"
        sectionHref="/quotes"
        number={number}
        status={status}
        amount={formatMoney(
          quote?.render_document?.amounts?.total ?? work.total
        )}
        onClose={onClose}
        step={null}
        notice={notice}
        actions={
          <>
            {canPdf ? (
              <Button
                type="button"
                variant="outline"
                size="header-action"
                aria-haspopup="dialog"
                onClick={() => actions.runAction("download-pdf")}
              >
                <HugeiconsIcon
                  icon={FileDownloadIcon}
                  aria-hidden="true"
                  data-icon="inline-start"
                />
                Download PDF
              </Button>
            ) : null}
            {moreMenu}
          </>
        }
        phoneActions={moreMenu}
        canvas={<QuotePreview work={work} actions={actions} canvas />}
        panelSide="start"
        panelLabel="Quote details"
        panel={
          <div className="flex flex-col gap-4 p-4">
            {stale}
            {heading(false)}
            {buttons}
            {doneBanner}
            <QuoteAlerts work={work} actions={actions} />
            {sections}
            {ending}
          </div>
        }
        phoneSummary={
          <>
            {stale}
            {heading(true)}
            {buttons}
            {doneBanner}
            <QuoteAlerts work={work} actions={actions} />
          </>
        }
        phoneTabs={[
          {
            value: "details",
            label: "Details",
            content: (
              <div className="flex flex-col gap-6">
                {details}
                {ending}
              </div>
            ),
          },
          { value: "history", label: "Activity", content: history },
        ]}
      />
      <AlertDialog
        open={expireOpen}
        onOpenChange={(next) => {
          if (!expire.isPending) setExpireOpen(next)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Mark {work.work_number} expired?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The customer can no longer approve this version. Make a new
              version to offer it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {expire.error ? <ErrorAlert error={expire.error} /> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={expire.isPending}>
              Keep it open
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={expire.isPending || !quote}
              onClick={() =>
                quote &&
                expire.mutate({
                  expected_version: quote.version,
                  revision_id: quote.revision_id,
                })
              }
            >
              {expire.isPending ? "Marking…" : "Mark expired"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
