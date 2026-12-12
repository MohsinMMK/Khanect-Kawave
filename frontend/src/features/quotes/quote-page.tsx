import { useEffect, useState } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"

import { RecordPage, StaleRecordAlert } from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { DatabasePageBody } from "@/components/ui/database"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { SalesWorkItem } from "@/lib/types"

import { QuoteCanvasPage } from "./quote-canvas-page"
import { quoteRowOf } from "./quote-database"
import { kindLabel } from "./quote-lines"
import { QuoteActionsMenu, QuoteRecordBody } from "./quote-peek"
import { QuoteRecordDialogs } from "./quote-record-dialogs"
import { QuoteAlerts, QuoteDetails, QuoteSections } from "./quote-record-parts"
import { QUOTE_LAYOUT_STORAGE_KEY } from "./quote-views"
import { useQuoteRecordActions } from "./use-quote-record-actions"

/** Actions that move the record on, so the last one's banner is spent. */
const CLEARS_DONE = [
  "record-acceptance",
  "revise",
  "convert",
  "invoice-remaining",
  "cancel",
]

/**
 * A saved (non-draft) quotation, sales order or held sale on its full page
 * (`/quotes/<id>`), the Full page layout of its peek, laid out like the
 * customer's: the database page (number, one-tap actions, properties and
 * every detail) on the left; Preview, Items and Activity as tabs on the
 * right. Back returns to where the page was opened from, or to the
 * register when the page was opened directly; it waits while a change is
 * being saved. Choosing Drawer goes back to the register with the peek
 * open.
 */
export function QuotePage({
  work,
  query,
  done,
  onClearDone,
}: {
  work: SalesWorkItem
  /** The record's query, refreshed in place by its actions. */
  query: UseQueryResult<SalesWorkItem>
  done?: "issued" | "accepted"
  onClearDone?: () => void
}) {
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(QUOTE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const actions = useQuoteRecordActions(work.id, work, (id) => {
    if (CLEARS_DONE.includes(id)) clearSuccess()
  })
  const quote = actions.quote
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

  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/quotes" })
  })
  const row = quoteRowOf(work, quote, undefined)
  const noun = kindLabel(work.kind).toLocaleLowerCase()
  const onBack = () => {
    // The lock is also checked here: it closes before the next render.
    if (!actions.transition.isLocked()) goBack()
  }
  const moreMenu = (
    <QuoteActionsMenu
      place="page"
      workId={work.id}
      row={row}
      work={work}
      actions={actions}
      layout="page"
      showLayout={sheetLayout.showMenu}
      onLayoutChange={(layout) => {
        sheetLayout.setLayout(layout)
        if (layout === "drawer")
          void navigate({
            to: "/quotes",
            search: { quote: work.id },
            replace: true,
          })
      }}
    />
  )
  const doneBanner =
    done && doneMatchesStatus && done !== dismissedDone ? (
      <Alert>
        <AlertTitle>
          {done === "issued" ? "Quote sent" : "Order accepted"}
        </AlertTitle>
        <AlertDescription>
          {done === "issued" ? (
            <span>
              Sent to {work.party_name ?? "the customer"}. You'll see here when
              they open it.
            </span>
          ) : null}
          <span className="flex flex-wrap items-center gap-2">
            <Link
              to="/quotes/new"
              className={buttonVariants({
                variant: "outline",
                size: "sm",
              })}
            >
              New quote
            </Link>
          </span>
        </AlertDescription>
        {onClearDone ? (
          <AlertAction>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Dismiss"
                    onClick={clearSuccess}
                  />
                }
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>Dismiss</TooltipContent>
            </Tooltip>
          </AlertAction>
        ) : null}
      </Alert>
    ) : null

  // A sent quotation opens as a document canvas; orders keep the record page.
  if (work.kind === "quotation")
    return (
      <>
        <QuoteCanvasPage
          work={work}
          actions={actions}
          stale={<StaleRecordAlert query={query} noun={noun} />}
          doneBanner={doneBanner}
          onClose={onBack}
          moreMenu={moreMenu}
        />
        <QuoteRecordDialogs work={work} actions={actions} />
      </>
    )

  return (
    <>
      <RecordPage
        label={kindLabel(work.kind)}
        onBack={onBack}
        backDisabled={actions.transition.pending}
        headerActions={moreMenu}
        aside={
          <QuoteSections
            row={undefined}
            work={query}
            actions={actions}
            layout="page"
          />
        }
      >
        <DatabasePageBody>
          <h1 className="sr-only">{work.work_number}</h1>
          <QuoteRecordBody
            workId={work.id}
            row={row}
            work={work}
            actions={actions}
            stale={<StaleRecordAlert query={query} noun={noun} />}
            chipRows
          >
            {doneBanner}
            <QuoteAlerts work={work} actions={actions} />
            <QuoteDetails row={undefined} work={work} actions={actions} />
          </QuoteRecordBody>
        </DatabasePageBody>
      </RecordPage>
      <QuoteRecordDialogs work={work} actions={actions} />
    </>
  )
}
