import { useEffect, useState } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { FileDollarIcon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  StaleRecordAlert,
} from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import type { SalesWorkItem } from "@/lib/types"
import { kindLabel } from "./quote-lines"
import { QuoteRecordDialogs } from "./quote-record-dialogs"
import { QuoteAlerts, QuoteDetails, QuoteSections } from "./quote-record-parts"
import { QUOTE_LAYOUT_STORAGE_KEY } from "./quote-sheet-model"
import { QuoteActionChips, QuoteHeaderActions } from "./quote-side-panel"
import { salesWorkPartyName } from "./quotes-filters"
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
 * (`/quotes/<id>`), the Full page layout of its sheet, laid out like the
 * customer's (`RecordPage`): the name, the one-tap actions and every detail
 * in the left column; Preview, Items and Activity as tabs on the right.
 * Back returns to where the page was opened from, or to the register when
 * the page was opened directly; it waits while a change is being saved.
 * Choosing Drawer goes back to the register with the sheet open.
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

  return (
    <>
      <RecordPage
        label={kindLabel(work.kind)}
        onBack={() => {
          // The lock is also checked here: it closes before the next render.
          if (!actions.transition.isLocked()) goBack()
        }}
        backDisabled={actions.transition.pending}
        headerActions={
          <QuoteHeaderActions
            workId={work.id}
            row={undefined}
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
        }
        aside={
          <QuoteSections
            row={undefined}
            work={query}
            actions={actions}
            layout="page"
          />
        }
      >
        <RecordPageIdentity
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={FileDollarIcon} aria-hidden="true" />
            </IconTile>
          }
          title={work.work_number}
          description={<bdi dir="auto">{salesWorkPartyName(work)}</bdi>}
        >
          <QuoteActionChips
            workId={work.id}
            row={undefined}
            work={work}
            actions={actions}
            rows
          />
        </RecordPageIdentity>
        <RecordPageDetails>
          {done && doneMatchesStatus && done !== dismissedDone ? (
            <Alert>
              <AlertTitle>
                {done === "issued" ? "Quote sent" : "Order accepted"}
              </AlertTitle>
              <AlertDescription>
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
          <StaleRecordAlert
            query={query}
            noun={kindLabel(work.kind).toLocaleLowerCase()}
          />
          <QuoteAlerts work={work} actions={actions} />
          <QuoteDetails row={undefined} work={work} actions={actions} />
        </RecordPageDetails>
      </RecordPage>
      <QuoteRecordDialogs work={work} actions={actions} />
    </>
  )
}
