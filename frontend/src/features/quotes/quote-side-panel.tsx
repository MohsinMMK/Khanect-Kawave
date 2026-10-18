import { useId, useState, type ComponentProps } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  Clock01Icon,
  Copy01Icon,
  File01Icon,
  LinkSquare02Icon,
  RefreshIcon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { QuoteStatusBadge } from "@/components/document-status-badges"
import { FormSheet } from "@/components/form-sheet"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { fetchSalesWorkItem } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { keys } from "@/lib/query-keys"
import type { SalesWorkItem, SalesWorkSummary } from "@/lib/types"
import {
  quoteSubjectDuplicateReason,
  useDuplicateQuote,
} from "./quote-duplicate"
import { QuoteFact, QuoteFacts, QuoteInternalMemo } from "./quote-facts"
import { kindLabel } from "./quote-lines"
import {
  formatQuoteDay,
  quoteExpired,
  salesWorkPartyName,
} from "./quotes-filters"
import { quoteCapabilities, useQuoteRevision } from "./use-quote-revision"

/**
 * The facts the Actions menu reads, from the register row or the record.
 * `lines` is present once the record is loaded and `line_count` when a
 * register row supplies it; Duplicate says why it is unavailable from them.
 */
export type QuotePanelSubject = Pick<
  SalesWorkSummary,
  "id" | "work_number" | "kind" | "party_id"
> & {
  line_count?: number
  lines?: SalesWorkItem["lines"]
}

/**
 * Quick look at one quote, sales order or held sale beside the register
 * (`quote=<id>`): a side sheet on tablets and desktops, a bottom drawer on
 * phones. It shows the amount, status, customer, dates and items with the
 * row's actions; sending, accepting and invoicing stay on the full record,
 * one click away.
 */
export function QuoteSidePanel({
  workId,
  row,
  actionsFor,
  onClose,
}: {
  workId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: SalesWorkSummary | undefined
  /** The Actions menu groups, as in the table. */
  actionsFor: (subject: QuotePanelSubject) => DocumentActionGroup[]
  onClose: () => void
}) {
  const open = Boolean(workId)
  // The closing sheet keeps the last quote on screen, so it never flashes empty.
  const [last, setLast] = useState({ workId, row })
  if (workId && (workId !== last.workId || row !== last.row)) {
    setLast({ workId, row })
  }
  const shownId = workId ?? last.workId
  const shownRow = workId ? row : last.row
  const work = useQuery({
    queryKey: keys.salesWorkItem(shownId ?? ""),
    queryFn: () => fetchSalesWorkItem(shownId ?? ""),
    enabled: open,
  })
  const number = shownRow?.work_number ?? work.data?.work_number
  const party = shownRow ?? work.data
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={number ?? "Quote"}
      description={party ? salesWorkPartyName(party) : undefined}
      size="lg"
      contentSizing="content"
      desktopContentSizing="fill"
      footerDensity="compact"
      footer={
        shownId ? (
          <PanelFooter workId={shownId} row={shownRow} work={work.data} />
        ) : null
      }
    >
      {shownId ? (
        <PanelBody
          workId={shownId}
          row={shownRow}
          work={work}
          actionsFor={actionsFor}
        />
      ) : null}
    </FormSheet>
  )
}

/**
 * The validity end and revision state: the register row's, or, when the
 * panel opened from a link without a row, the current revision's.
 */
function usePanelRevision(
  row: SalesWorkSummary | undefined,
  work: SalesWorkItem | undefined
): {
  expiresAt: string | null
  quoteState: SalesWorkSummary["quote_state"]
} {
  const { user } = useAuth()
  const caps = quoteCapabilities(user, false)
  const revision = useQuoteRevision(
    work ?? { id: "", kind: "held_cart", status: "draft" },
    caps.readRevision && !row && Boolean(work)
  )
  if (row) return { expiresAt: row.expires_at, quoteState: row.quote_state }
  return {
    expiresAt: revision.quote?.expires_at ?? null,
    quoteState: revision.quote?.state ?? null,
  }
}

function PanelBody({
  workId,
  row,
  work,
  actionsFor,
}: {
  workId: string
  row: SalesWorkSummary | undefined
  work: ReturnType<typeof useQuery<SalesWorkItem>>
  actionsFor: (subject: QuotePanelSubject) => DocumentActionGroup[]
}) {
  const item = work.data
  const { expiresAt, quoteState } = usePanelRevision(row, item)
  const number = row?.work_number ?? item?.work_number ?? ""
  const kind = row?.kind ?? item?.kind
  const status = row?.status ?? item?.status
  const total = row?.total ?? item?.total
  const party = row ?? item
  // The row's facts with the record's lines once loaded, so the menu's
  // Duplicate knows a device-only record.
  const subject: QuotePanelSubject | undefined = row
    ? { ...row, lines: item?.lines }
    : item
  const expired =
    status !== undefined &&
    quoteExpired({ status, quote_state: quoteState, expires_at: expiresAt })
  const href = `/quotes/${workId}`

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        new URL(href, window.location.origin).toString()
      )
      toast.success("Link copied")
    } catch {
      toast.error("The link could not be copied")
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <AmountFigure>
            {total ? <MoneyText value={total} /> : "—"}
          </AmountFigure>
          {status ? (
            <span className="flex flex-wrap items-center gap-2">
              <QuoteStatusBadge
                status={status}
                revisionState={quoteState}
                expired={expired}
              />
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Copy link"
                  onClick={() => void copyLink()}
                />
              }
            >
              <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>Copy link</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <FullPageLink
                  workId={workId}
                  label={`Open ${number || "quote"} full page`}
                />
              }
            >
              <HugeiconsIcon icon={LinkSquare02Icon} aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>Open full page</TooltipContent>
          </Tooltip>
          {subject ? (
            <DocumentActionsMenu
              trigger="row"
              label={`Actions for ${number}`}
              groups={actionsFor(subject)}
            />
          ) : null}
        </div>
      </div>

      <QuoteFacts>
        <QuoteFact icon={UserIcon} label="Customer">
          <bdi dir="auto">{party ? salesWorkPartyName(party) : "—"}</bdi>
        </QuoteFact>
        <QuoteFact icon={File01Icon} label="Type">
          {kind ? kindLabel(kind) : "—"}
        </QuoteFact>
        <QuoteFact icon={Calendar03Icon} label="Created">
          {formatQuoteDay(row?.created_at ?? item?.created_at)}
        </QuoteFact>
        {kind === "held_cart" ? null : (
          <QuoteFact icon={Clock01Icon} label="Valid until">
            {formatQuoteDay(expiresAt)}
          </QuoteFact>
        )}
        <QuoteFact icon={RefreshIcon} label="Last change">
          {formatQuoteDay(row?.updated_at ?? item?.updated_at)}
        </QuoteFact>
      </QuoteFacts>

      <QueryGate
        isPending={work.isPending}
        error={work.error}
        onRetry={() => void work.refetch()}
      >
        {item ? <PanelLines work={item} /> : null}
      </QueryGate>

      {item ? <QuoteInternalMemo memo={item.memo} /> : null}
    </div>
  )
}

/** A link styled as an icon button; keeps the link role for the tooltip. */
function FullPageLink({
  workId,
  label,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { workId: string; label: string }) {
  return (
    <Link
      {...props}
      to="/quotes/$workId"
      params={{ workId }}
      aria-label={label}
      className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
    />
  )
}

function PanelLines({ work }: { work: SalesWorkItem }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="text-sm font-medium">
        Items{" "}
        <span className="font-normal text-muted-foreground tabular-nums">
          {work.lines.length}
        </span>
      </h3>
      {work.lines.length ? (
        <ul className="flex flex-col divide-y divide-border">
          {work.lines.map((line) => {
            const unit = line.pack_symbol ?? line.base_unit_symbol
            return (
              <li
                key={line.id}
                className="flex min-w-0 items-start justify-between gap-3 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <bdi className="font-medium break-words">
                    {line.item_name}
                  </bdi>
                  {line.sku ? (
                    <bdi className="truncate text-xs text-muted-foreground">
                      {line.sku}
                    </bdi>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    <bdi dir="ltr">
                      {displayQuantity(
                        line.transaction_quantity ?? line.quantity
                      )}
                      {unit ? ` ${unit}` : ""}
                    </bdi>{" "}
                    × <MoneyText value={line.unit_price} />
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  <MoneyText value={line.line_amount} />
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No item lines.</p>
      )}
    </div>
  )
}

function PanelFooter({
  workId,
  row,
  work,
}: {
  workId: string
  row: SalesWorkSummary | undefined
  work: SalesWorkItem | undefined
}) {
  const duplicate = useDuplicateQuote()
  const reasonId = useId()
  const kind = row?.kind ?? work?.kind
  // Why Duplicate is unavailable, shown beside it (DESIGN rule 10).
  const duplicateReason = quoteSubjectDuplicateReason(
    work ?? { line_count: row?.line_count }
  )
  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      {duplicateReason ? (
        <p id={reasonId} className="me-auto text-sm text-muted-foreground">
          Duplicate: {duplicateReason}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={!work || Boolean(duplicateReason) || duplicate.pending}
        aria-describedby={duplicateReason ? reasonId : undefined}
        onClick={() => {
          if (work) duplicate.duplicate(work)
        }}
      >
        Duplicate
      </Button>
      <Link
        to="/quotes/$workId"
        params={{ workId }}
        className={buttonVariants({ variant: "default" })}
      >
        {kind ? `Open ${kindLabel(kind).toLocaleLowerCase()}` : "Open"}
      </Link>
    </div>
  )
}
