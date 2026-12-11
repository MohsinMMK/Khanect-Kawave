import { useNavigate } from "@tanstack/react-router"

import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { RecordPage, StaleRecordAlert } from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { DatabasePageBody } from "@/components/ui/database"
import { useLeaveGuard } from "@/hooks/use-leave-guard"
import type { DocumentView } from "@/lib/types"
import { InvoiceCanvasPage } from "./invoice-canvas-page"
import { invoiceRowOf } from "./invoice-database"
import {
  correctionChanged,
  INVOICE_LAYOUT_STORAGE_KEY,
  useCorrection,
  usePanelDocument,
  usePanelPayment,
  usePanelUi,
  usePrintSetup,
} from "./invoice-panel-model"
import { InvoiceActionsMenu, InvoiceRecordBody } from "./invoice-peek"
import {
  InvoiceDetails,
  InvoiceDialogs,
  InvoiceFooter,
  InvoiceSections,
} from "./invoice-side-panel"
import { PrintSettingsNotice } from "./print-settings-notice"

/**
 * A posted sales invoice on its full page (`/documents/<id>`), the Full page
 * layout of its peek, laid out like the customer's (`RecordPage`): the
 * database page (number, one-tap actions, the register's columns as
 * properties and every detail, with Print / PDF or Save changes while the
 * owner edits under them) on the left; Preview, Items and Activity as tabs
 * on the right. Back returns to where the page
 * was opened from, or to the register when the page was opened directly.
 * Choosing Drawer goes back to the register with the sheet open. Leaving
 * with an unsaved edit asks first.
 */
export function InvoicePage({ document }: { document: DocumentView }) {
  // A sale opens as a document canvas; a return keeps the record page.
  if (document.doc_type === "sale")
    return <InvoiceCanvasPage key={document.id} document={document} />
  return <ReturnRecordPage document={document} />
}

function ReturnRecordPage({ document }: { document: DocumentView }) {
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
  const shown = query.data ?? document
  const payment = usePanelPayment(document.id, undefined, shown)
  const row = invoiceRowOf(shown, payment, undefined)

  return (
    <>
      <RecordPage
        label="Invoice"
        onBack={goBack}
        headerActions={
          <InvoiceActionsMenu
            place="page"
            documentId={document.id}
            row={undefined}
            view={shown}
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
        <DatabasePageBody>
          <h1 className="sr-only">{shown.doc_number}</h1>
          <InvoiceRecordBody
            documentId={document.id}
            row={row}
            chipRow={undefined}
            panel={panel}
            stale={<StaleRecordAlert query={query} noun="invoice" />}
            chipRows
            footer={
              <InvoiceFooter
                documentId={document.id}
                row={undefined}
                correction={correction}
              />
            }
          >
            <PrintSettingsNotice settings={print.settings} />
            <InvoiceDetails
              documentId={document.id}
              row={undefined}
              correction={correction}
            />
          </InvoiceRecordBody>
        </DatabasePageBody>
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
