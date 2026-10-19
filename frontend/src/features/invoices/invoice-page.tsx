import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  StaleRecordAlert,
} from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useLeaveGuard } from "@/hooks/use-leave-guard"
import type { DocumentView } from "@/lib/types"
import {
  correctionChanged,
  INVOICE_LAYOUT_STORAGE_KEY,
  useCorrection,
  usePanelDocument,
  usePanelUi,
  usePrintSetup,
} from "./invoice-panel-model"
import {
  InvoiceActionChips,
  InvoiceDetails,
  InvoiceDialogs,
  InvoiceFooter,
  InvoiceHeaderActions,
  InvoiceSections,
} from "./invoice-side-panel"

/**
 * A posted sales invoice on its full page (`/documents/<id>`), the Full page
 * layout of its sheet, laid out like the customer's (`RecordPage`): the
 * number, the one-tap actions and every detail in the left column, with
 * Print / PDF (or Save changes while the owner edits) under them; Preview,
 * Items and Activity as tabs on the right. Back returns to where the page
 * was opened from, or to the register when the page was opened directly.
 * Choosing Drawer goes back to the register with the sheet open. Leaving
 * with an unsaved edit asks first.
 */
export function InvoicePage({ document }: { document: DocumentView }) {
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(INVOICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const query = usePanelDocument(document.id)
  const panel = usePanelUi(document.id, 0)
  const correction = useCorrection(document.id, 0)
  // Leaving with the owner's edit unsaved asks first, as the drawer does.
  const leaveGuard = useLeaveGuard({
    when: correctionChanged(correction, query.data ?? document),
  })
  const print = usePrintSetup()
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/invoices" })
  })
  const customer = document.render_document?.customer?.name

  return (
    <>
      <RecordPage
        label="Invoice"
        onBack={goBack}
        headerActions={
          <InvoiceHeaderActions
            documentId={document.id}
            row={undefined}
            panel={panel}
            onStartReturn={null}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout === "drawer")
                void navigate({
                  to: "/invoices",
                  search: { invoice: document.id },
                  replace: true,
                })
            }}
          />
        }
        aside={
          <InvoiceSections
            documentId={document.id}
            row={undefined}
            correction={correction}
            panel={panel}
            layout="page"
          />
        }
      >
        <RecordPageIdentity
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
            </IconTile>
          }
          title={document.doc_number}
          description={<bdi dir="auto">{customer ?? "Walk-in customer"}</bdi>}
        >
          <InvoiceActionChips
            documentId={document.id}
            row={undefined}
            rows
            onOpen={(dialog) => panel.update({ dialog })}
          />
        </RecordPageIdentity>
        <RecordPageDetails>
          {print.settings.isError ? (
            // Print stays available on the default style; the notice says
            // so and offers another try.
            <Alert variant="warning">
              <AlertTitle>Print settings unavailable</AlertTitle>
              <AlertDescription layout="inline-action">
                <span>
                  The shop&apos;s print settings could not load, so the default
                  style is used.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={print.settings.isFetching}
                  onClick={() => void print.settings.refetch()}
                >
                  {print.settings.isFetching ? "Working" : "Try again"}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          <StaleRecordAlert query={query} noun="invoice" />
          <InvoiceDetails
            documentId={document.id}
            row={undefined}
            correction={correction}
          />
          <InvoiceFooter
            documentId={document.id}
            row={undefined}
            correction={correction}
          />
        </RecordPageDetails>
      </RecordPage>
      <InvoiceDialogs
        documentId={document.id}
        row={undefined}
        dialog={panel.ui.dialog}
        onClose={() => panel.update({ dialog: null })}
      />
      <LeaveGuardDialog guard={leaveGuard} />
    </>
  )
}
