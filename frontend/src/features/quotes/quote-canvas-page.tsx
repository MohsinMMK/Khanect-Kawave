import { useState, type ReactNode } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FileDownloadIcon,
  GlobeIcon,
  PencilEdit02Icon,
} from "@hugeicons/core-free-icons"

import { DocumentCanvasPage } from "@/components/document-canvas-page"
import { MoneyText } from "@/components/money-text"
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
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SalesReservationsPanel } from "@/features/sales/sales-reservations-panel"
import { calendarDaysBetween } from "@/features/invoices/invoice-terms"
import { QuoteStatusDot } from "@/features/sales-documents/document-status-dots"
import { frozenDocumentTitle } from "@/features/sales-documents/document-look"
import { fetchQuoteActivity } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import { formatShopDay, shopDay, shopToday } from "@/lib/shop-time"
import type { SalesWorkItem } from "@/lib/types"
import { kindLabel } from "./quote-lines"
import type { QuoteAction } from "./quote-lifecycle"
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
      <h3 id="quote-versions-title" className="text-sm font-medium">
        Versions
      </h3>
      <ol className="flex flex-col divide-y border">
        {versions.map((version) => {
          const isCurrent = version.revision_number === current
          return (
            <li
              key={version.revision_number}
              aria-current={isCurrent ? "true" : undefined}
              className="flex min-w-0 items-start gap-3 px-3 py-2 aria-[current]:bg-accent/50"
            >
              <span className="w-8 shrink-0 text-sm font-medium tabular-nums">
                v{version.revision_number}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm">
                  {VERSION_STATES[version.state]} ·{" "}
                  {formatShopDay(version.issued_at)}
                </span>
                {version.line_summary ? (
                  <span
                    className="truncate text-xs text-muted-foreground"
                    dir="auto"
                  >
                    {version.line_summary}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-sm">
                <MoneyText value={version.total} />
              </span>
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
 * left, the next step with New version and Customer page, Details and
 * History tabs, the versions and Mark expired or Cancel; the paper sits on
 * the dotted canvas, under a strip that says when the customer viewed it.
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
  const cancel = menuAction("cancel")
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
              icon={PencilEdit02Icon}
              aria-hidden="true"
              data-icon="inline-start"
            />
            New version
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
              icon={GlobeIcon}
              aria-hidden="true"
              data-icon="inline-start"
            />
            Customer page
          </Button>
        ) : null}
      </div>
    ) : null

  const heading = (
    <div className="flex flex-col gap-1">
      <h2 className="text-lg font-medium break-words" dir="auto">
        {title ?? kindLabel(work.kind)}
      </h2>
      <p className="text-sm text-muted-foreground">
        <bdi>{work.work_number}</bdi>
        {versionLabel ? ` · ${versionLabel}` : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {status}
        {left ? (
          <span className="text-sm text-muted-foreground">{left.words}</span>
        ) : null}
      </div>
    </div>
  )

  const details = (
    <div className="flex min-w-0 flex-col gap-6">
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-3">
        <Fact label="Customer">
          <bdi>{work.party_name ?? "No customer"}</bdi>
        </Fact>
        <Fact label="Total">
          <MoneyText
            value={quote?.render_document?.amounts?.total ?? work.total}
          />
        </Fact>
        {quote ? (
          <Fact label="Sent">{formatShopDay(quote.issued_at)}</Fact>
        ) : null}
        {quote ? (
          <Fact label="Valid until">{formatShopDay(quote.expires_at)}</Fact>
        ) : null}
        {work.owner_name ? (
          <Fact label="Owner">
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

  const ending =
    canExpire || cancel ? (
      <div className="flex flex-wrap gap-2">
        {canExpire ? (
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
        ) : null}
        {cancel ? (
          <Button
            type="button"
            variant="destructive-outline"
            size="sm"
            aria-haspopup="dialog"
            disabled={actions.busy}
            onClick={() => actions.runAction("cancel")}
          >
            {cancel.label}
          </Button>
        ) : null}
      </div>
    ) : null

  const notice = viewed ? (
    <p
      role="note"
      className="border-b bg-info/8 px-4 py-2 text-sm text-info-foreground dark:bg-info/16"
    >
      Viewed by the customer {formatShopDay(viewed.at)}. Make a new version to
      change it.
    </p>
  ) : null

  const sections = (
    <Tabs value={tab} onValueChange={(value) => setTab(value)}>
      <TabsList aria-label="Quote sections">
        <TabsTrigger value="details">Details</TabsTrigger>
        <TabsTrigger value="history">History</TabsTrigger>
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
                size="sm"
                aria-haspopup="dialog"
                aria-label="Download PDF"
                onClick={() => actions.runAction("download-pdf")}
              >
                <HugeiconsIcon
                  icon={FileDownloadIcon}
                  aria-hidden="true"
                  data-icon="inline-start"
                />
                PDF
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
            {heading}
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
            {heading}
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
          { value: "history", label: "History", content: history },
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
