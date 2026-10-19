import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  ArrowTurnBackwardIcon,
  Building03Icon,
  Calendar03Icon,
  Call02Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Contact01Icon,
  Invoice01Icon,
  Link01Icon,
  Location01Icon,
  Mail01Icon,
  Money01Icon,
  MoneyReceive01Icon,
  Note01Icon,
  Notification01Icon,
  PackageIcon,
  Tag01Icon,
  UserIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { useLeaveGuard } from "@/hooks/use-leave-guard"
import { DatePickerField } from "@/components/date-picker-field"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { LoadingBlock, QueryGate } from "@/components/query-state"
import { RecordPageTabs } from "@/components/record-page"
import { useOpenRecordPage } from "@/components/record-page-model"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { AfterSalesPanel } from "@/features/documents/after-sales-panel"
import { CreditNotesPanel } from "@/features/documents/credit-notes-panel"
import { CustomerInvoice } from "@/features/documents/customer-invoice"
import { DeliveryHistory } from "@/features/documents/delivery-history"
import {
  creditNotesQueryKey,
  documentBalancesQueryKey,
} from "@/features/documents/document-query-keys"
import { EmailDocumentDialog } from "@/features/documents/email-document-dialog"
import { invoiceRecordedAccount } from "@/features/documents/invoice-labels"
import { InvoicePrint } from "@/features/documents/invoice-print"
import { initialPrintChoice } from "@/features/documents/print-choice"
import { ReverseDocumentSheet } from "@/features/documents/reverse-document-sheet"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { ActivityTimeline } from "@/features/sales-documents/activity-timeline"
import {
  customerContactFacts,
  type CustomerContactFactKey,
} from "@/features/sales-documents/customer-contact"
import {
  DocumentStatusDot,
  PaymentStatusDot,
} from "@/features/sales-documents/document-status-dots"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { DocumentActionMenuGroups } from "@/features/sales-documents/record-sheet-menu"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { useNewSale } from "@/features/sell/use-new-sale"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  fetchDocument,
  fetchFulfillments,
  fetchInvoiceActivity,
  fetchInvoiceDateWindow,
  fetchParties,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { listCreditNotes } from "@/lib/credit-notes"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { moneyEqual } from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type { DocumentSummary, DocumentView } from "@/lib/types"
import {
  canIssueAllowanceCredits,
  invoiceActions,
  invoiceIsReversed,
  reminderReason,
  shareLinkReason,
  type InvoiceFulfillmentState,
} from "./invoice-actions"
import { ConfirmCorrectionDialog, EditableValue } from "./invoice-correction"
import {
  correctionAccess,
  draftChanged,
  type CorrectionAccess,
  type CorrectionDraft,
  type CorrectionField,
  moveInvoiceDate,
} from "./invoice-correction-model"
import { duplicateInvoiceFromDocument } from "./invoice-duplicate"
import {
  CUSTOMER_NOTES_MAX_LENGTH,
  CUSTOMER_REFERENCE_MAX_LENGTH,
  singleLine,
} from "./invoice-editor-model"
import { invoiceActivityQueryKey } from "./invoice-followup-keys"
import { viewCustomerLink } from "./invoice-links"
import {
  correctionChanged,
  registerPartyName,
  useCorrection,
  usePanelDocument,
  usePanelPayment,
  usePanelUi,
  usePrintSetup,
  type Correction,
  type InvoiceSection,
  type PanelDialog,
  type PanelUiControl,
} from "./invoice-panel-model"
import type { PayableInvoice } from "./invoice-payment"
import { InvoicePaymentSheet } from "./invoice-payment-sheet"
import { formatBusinessDate, qatarToday } from "@/lib/qatar"
import { copySupportReference } from "./invoice-support-reference"
import { deriveInvoicePaymentState } from "./invoice-terms"
import { SendReminderDialog } from "./send-reminder-dialog"
import { ShareLinkDialog } from "./share-link-dialog"
import { useDuplicateInvoiceDraft } from "./use-duplicate-invoice"

/** The facts the return's More menu reads, from the register row or the document. */
type PanelActionSubject = Pick<
  DocumentSummary,
  "id" | "doc_type" | "status" | "party_id" | "originating_document_id"
> & { reversed: boolean }

type InvoiceAction = "payment" | "email" | "remind" | "share"

const INVOICE_ACTIONS: readonly RegisterViewDefinition<InvoiceAction>[] = [
  {
    value: "payment",
    label: "Payment",
    description: "Take a payment against what is owed",
    icon: MoneyReceive01Icon,
  },
  {
    value: "email",
    label: "Email",
    description: "Email the invoice PDF to the customer",
    icon: Mail01Icon,
  },
  {
    value: "remind",
    label: "Remind",
    description: "Send a payment reminder",
    icon: Notification01Icon,
  },
  {
    value: "share",
    label: "Share link",
    description: "A link the customer opens to see the invoice",
    icon: Link01Icon,
  },
]

const DEFAULT_INVOICE_ACTIONS: readonly InvoiceAction[] = INVOICE_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.invoices.sheet-actions"

/**
 * One invoice or return as a record sheet over the register
 * (`invoice=<id>`), like a customer's: a side sheet on tablets and desktops,
 * a tall drawer on phones. Choosing Full page opens the invoice's own page
 * (`/documents/<id>`, `invoice-page.tsx`) instead. The header carries the
 * follow-up actions as chips (Payment, Email, Remind, Share link) and a
 * More menu with the invoice's other actions; Details, Preview, Items and
 * Activity are tabs, and Print / PDF sits in the footer. Take payment and
 * Cancel invoice open their own sheet over the panel. The owner edits the
 * customer, dates, reference and notes of an untouched posted invoice by
 * clicking them; the footer then saves or cancels the edit.
 */
export function InvoiceSidePanel({
  documentId,
  row,
  sheetLayout,
  onStartReturn,
  onClose,
}: {
  documentId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DocumentSummary | undefined
  /** The register's Drawer or Full page choice. */
  sheetLayout: SheetLayoutChoice
  /** Opens the return sheet for the invoice; null when returns are not allowed. */
  onStartReturn: ((documentId: string) => void) | null
  onClose: () => void
}) {
  const open = Boolean(documentId)
  // The closing sheet keeps the last invoice on screen, so it never flashes
  // empty. Each opening, and each other invoice, is a new visit, so an edit
  // left unsaved when the panel closed never comes back.
  const [last, setLast] = useState({ documentId, row, open, visit: 0 })
  if (
    open !== last.open ||
    (documentId && (documentId !== last.documentId || row !== last.row))
  ) {
    const newVisit =
      Boolean(documentId) && (!last.open || documentId !== last.documentId)
    setLast({
      documentId: documentId ?? last.documentId,
      row: documentId ? row : last.row,
      open,
      visit: newVisit ? last.visit + 1 : last.visit,
    })
  }
  const shownId = documentId ?? last.documentId
  const shownRow = documentId ? row : last.row
  const navigate = useNavigate()
  // The Full page choice opens the record's own page instead of the sheet.
  const openPage = sheetLayout.fullPage ? documentId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      void navigate({
        from: "/invoices/",
        to: "/invoices",
        search: (previous) => ({ ...previous, invoice: undefined }),
        replace: true,
      }),
    openPage: (id) =>
      void navigate({
        to: "/documents/$documentId",
        params: { documentId: id },
      }),
  })
  // An opened link shows the number once the document loads.
  const document = useQuery({
    queryKey: keys.document(shownId ?? ""),
    queryFn: () => fetchDocument(shownId ?? ""),
    enabled: Boolean(shownId) && !openPage,
  })
  const number = shownRow?.doc_number ?? document.data?.doc_number
  const docType = shownRow?.doc_type ?? document.data?.doc_type
  const correction = useCorrection(shownId, last.visit)
  const panel = usePanelUi(shownId, last.visit)
  // A saved correction can change the customer, so the loaded document's
  // name wins over the register row's.
  const customerName =
    document.data?.render_document?.customer?.name ??
    (shownRow ? registerPartyName(shownRow) : undefined)
  const shown = shownId && !openPage ? shownId : undefined
  // Leaving the page with the owner's edit unsaved asks first, as the full
  // page does; opening another row or closing stays with the sheet's prompt.
  const pathname = useLocation({ select: (location) => location.pathname })
  const leaveGuard = useLeaveGuard({
    when: Boolean(shown) && correctionChanged(correction, document.data),
    allows: (next) => next === pathname,
  })
  return (
    <>
      <FormSheet
        open={open && !openPage}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={number ?? (docType === "sale_return" ? "Return" : "Invoice")}
        headerLayout="record"
        descriptionFit="yield"
        titleLeading={
          <IconTile size="drawer">
            <HugeiconsIcon
              icon={
                docType === "sale_return"
                  ? ArrowTurnBackwardIcon
                  : Invoice01Icon
              }
              aria-hidden="true"
            />
          </IconTile>
        }
        description={customerName}
        headerRow={
          shown ? (
            <InvoiceActionChips
              documentId={shown}
              row={shownRow}
              onOpen={(dialog) => panel.update({ dialog })}
            />
          ) : undefined
        }
        headerActions={
          shown ? (
            <InvoiceHeaderActions
              documentId={shown}
              row={shownRow}
              panel={panel}
              onStartReturn={onStartReturn}
              layout={sheetLayout.layout}
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : null
        }
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footerDensity="band"
        dirty={correctionChanged(correction, document.data)}
        onDiscard={correction.cancel}
        footer={
          shown && (correction.draft || docType === "sale") ? (
            <InvoiceFooter
              documentId={shown}
              row={shownRow}
              correction={correction}
            />
          ) : null
        }
      >
        {shown ? (
          <>
            <InvoiceSections
              documentId={shown}
              row={shownRow}
              correction={correction}
              panel={panel}
              layout="sheet"
            />
            <InvoiceDialogs
              documentId={shown}
              row={shownRow}
              dialog={open ? panel.ui.dialog : null}
              onClose={() => panel.update({ dialog: null })}
            />
          </>
        ) : null}
      </FormSheet>
      <LeaveGuardDialog guard={leaveGuard} />
    </>
  )
}

/**
 * The invoice date picker, bounded by the records around the sale. When the
 * date cannot move, the read value stays with the server's reason beside it.
 */
function InvoiceDateEdit({
  documentId,
  value,
  onChange,
}: {
  documentId: string
  value: string | null
  onChange: (value: string) => void
}) {
  const bounds = useQuery({
    queryKey: [...keys.document(documentId), "date-window"],
    queryFn: ({ signal }) => fetchInvoiceDateWindow(documentId, signal),
  })
  if (bounds.isPending)
    return <span className="text-muted-foreground">Checking dates…</span>
  if (bounds.isError || bounds.data.refusal || !bounds.data.earliest)
    return (
      <span className="flex flex-col gap-1">
        {formatBusinessDate(value)}
        <span className="text-xs text-muted-foreground">
          {bounds.data?.refusal ??
            "The allowed dates could not be loaded. Try again in a moment."}
        </span>
      </span>
    )
  return (
    <span className="flex flex-col gap-1">
      <DatePickerField
        id={`${documentId}-date`}
        label="Invoice date"
        labelHidden
        value={value ?? ""}
        clearable={false}
        minDate={bounds.data.earliest}
        maxDate={bounds.data.latest ?? undefined}
        onChange={(next) => {
          if (next) onChange(next)
        }}
      />
      <span className="text-xs text-muted-foreground">
        {bounds.data.earliest === bounds.data.latest
          ? `Records on either side keep this invoice on ${formatBusinessDate(bounds.data.earliest)}.`
          : `From ${formatBusinessDate(bounds.data.earliest)} to ${formatBusinessDate(bounds.data.latest)}. The due date moves with it.`}
      </span>
    </span>
  )
}

/** The return menu's subject: the register row, or the loaded document. */
function panelSubject(
  row: DocumentSummary | undefined,
  view: DocumentView | undefined
): PanelActionSubject | undefined {
  if (row) return row
  if (!view) return undefined
  return {
    id: view.id,
    doc_type: view.doc_type,
    status: view.status,
    party_id: view.party_id,
    originating_document_id: view.originating_document_id,
    reversed: view.status === "reversed",
  }
}

/** A return's More menu: its original invoice and its customer. */
function returnActions(subject: PanelActionSubject): DocumentActionGroup[] {
  return [
    {
      id: "record",
      actions: [
        ...(subject.originating_document_id
          ? [
              {
                id: "view-original",
                label: "View original invoice",
                link: (
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: subject.originating_document_id }}
                  />
                ),
              },
            ]
          : []),
        {
          id: "view-customer",
          label: "View customer",
          link: subject.party_id ? (
            <Link {...viewCustomerLink(subject.party_id)} />
          ) : undefined,
          disabledReason: subject.party_id
            ? undefined
            : "Walk-in sale has no customer profile",
        },
      ],
    },
  ]
}

/**
 * Header controls beside the close button (or, on the full page, Back): the
 * Drawer or Full page switch and More. An invoice's More menu holds its
 * other actions; a return's links its original invoice and customer. The
 * full page leaves out Open page, being that page.
 */
export function InvoiceHeaderActions({
  documentId,
  row,
  panel,
  onStartReturn,
  layout,
  showLayout,
  onLayoutChange,
}: {
  documentId: string
  row: DocumentSummary | undefined
  panel: PanelUiControl
  onStartReturn: ((documentId: string) => void) | null
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const document = usePanelDocument(documentId)
  const view = document.data
  // A link opened straight to the sheet has no row, so the document stands in.
  const subject = panelSubject(row, view)
  const sale = (row?.doc_type ?? view?.doc_type) !== "sale_return"
  // Kept outside the menu, so a duplicate still opens its draft once the
  // menu has closed.
  const duplicate = useDuplicateInvoiceDraft()
  return (
    <>
      {showLayout ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu
        label={sale ? "More invoice actions" : "More return actions"}
      >
        <DropdownMenuGroup>
          {layout === "page" ? null : (
            <DropdownMenuItem
              render={
                <Link to="/documents/$documentId" params={{ documentId }} />
              }
            >
              {sale ? "Open invoice page" : "Open return page"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => void copyRecordLink(`/documents/${documentId}`)}
          >
            Copy link
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {view?.doc_type === "sale" ? (
          <SaleMenuGroups
            view={view}
            panel={panel}
            duplicate={duplicate}
            onStartReturn={onStartReturn}
          />
        ) : subject && !sale ? (
          <DocumentActionMenuGroups groups={returnActions(subject)} />
        ) : null}
      </SheetMoreMenu>
    </>
  )
}

/**
 * The invoice page's actions in the panel's More menu, with the same
 * reasons. It mounts only while the menu is open, so its after-sales,
 * balance and credit note checks load then.
 */
function SaleMenuGroups({
  view,
  panel,
  duplicate,
  onStartReturn,
}: {
  view: DocumentView
  panel: PanelUiControl
  duplicate: ReturnType<typeof useDuplicateInvoiceDraft>
  onStartReturn: ((documentId: string) => void) | null
}) {
  const { user } = useAuth()
  const { openSale } = useNewSale()
  const print = usePrintSetup()
  const facts = useSaleFacts(view)
  const groups = invoiceActions(view, {
    role: user?.role ?? null,
    capabilities: user?.capabilities,
    ...facts,
    duplicating: duplicate.pending,
    settingsSettled: !print.settings.isPending,
    handlers: {
      takePayment: () => panel.update({ dialog: "payment" }),
      startReturn: onStartReturn ? () => onStartReturn(view.id) : undefined,
      startReplacementSale: () => openSale(view.id),
      addFulfillmentRecord: () =>
        panel.update({ section: "activity", recording: true }),
      issueAllowanceCredit: () =>
        panel.update({ section: "activity", crediting: true }),
      emailInvoice: () => panel.update({ dialog: "email" }),
      sendReminder: () => panel.update({ dialog: "remind" }),
      shareLink: () => panel.update({ dialog: "share" }),
      duplicateInvoice: () =>
        duplicate.duplicate(duplicateInvoiceFromDocument(view), {
          source: view.id,
          label: view.doc_number,
        }),
      copyDocumentId: () => void copySupportReference(view.id),
      reverseInvoice: () => panel.update({ dialog: "reverse" }),
    },
  })
  return <DocumentActionMenuGroups groups={groups} />
}

/**
 * What the invoice's actions check, read as the invoice page reads it:
 * after-sales records, live balances and credit notes.
 */
function useSaleFacts(view: DocumentView) {
  const { user } = useAuth()
  const records = useQuery({
    queryKey: keys.fulfillments(view.id),
    queryFn: () => fetchFulfillments(view.id),
  })
  const balances = useQuery({
    queryKey: documentBalancesQueryKey(view.id),
    queryFn: ({ signal }) => fetchDocumentBalances(view.id, signal),
    retry: false,
  })
  const credits = useQuery({
    queryKey: creditNotesQueryKey(view.id),
    queryFn: ({ signal }) => listCreditNotes(view.id, signal),
    retry: false,
    enabled: canIssueAllowanceCredits(user?.role ?? null, user?.capabilities),
  })
  const fulfillment: InvoiceFulfillmentState = records.isSuccess
    ? { state: "ready", workspace: records.data }
    : records.isError
      ? { state: "error" }
      : { state: "pending" }
  const reversed = invoiceIsReversed(
    view,
    records.isSuccess ? records.data : null
  )
  const paymentState = balances.isPending
    ? ("pending" as const)
    : balances.isError
      ? null
      : deriveInvoicePaymentState({
          reversed,
          total: invoiceTotals(view).total,
          originalOnAccount: invoiceRecordedAccount(view),
          balances: balances.data,
          dueOn: view.render_document?.terms.due_on,
          today: qatarToday(),
        })
  // Mirrors the server's cancel guard: payment taken with the sale is
  // cancelled with it, but a later payment or credit must be undone first.
  const appliedToBalance =
    balances.data?.balances.some(
      (balance) =>
        balance.allocations.length > 0 ||
        !moneyEqual(balance.open_amount, balance.original_amount)
    ) ?? false
  const allowanceCredits = credits.isPending
    ? ("pending" as const)
    : credits.isError
      ? ("error" as const)
      : ("ready" as const)
  return {
    fulfillment,
    reversed,
    paymentState,
    appliedToBalance,
    allowanceCredits,
  }
}

/**
 * The header's second row: the invoice's follow-up actions as chips, with
 * + Action to choose which show. Each opens the same dialog or sheet as the
 * More menu; an action the invoice cannot take leaves its chip out.
 */
export function InvoiceActionChips({
  documentId,
  row,
  rows,
  onOpen,
}: {
  documentId: string
  row: DocumentSummary | undefined
  /** Lay the chips out in rows, as the full page does. */
  rows?: boolean
  onOpen: (dialog: PanelDialog) => void
}) {
  const { user } = useAuth()
  const isMobile = useIsMobile()
  const document = usePanelDocument(documentId)
  const view = document.data
  const payment = usePanelPayment(documentId, row, view)
  const print = usePrintSetup()
  const sale = (row?.doc_type ?? view?.doc_type) === "sale"
  const reversed = Boolean(
    row?.reversed || (row?.status ?? view?.status) === "reversed"
  )
  const partyId = row?.party_id ?? view?.party_id ?? null
  const number = row?.doc_number ?? view?.doc_number ?? "invoice"
  const owed =
    sale &&
    payment.outstanding !== null &&
    !moneyEqual(payment.outstanding, "0.00")
  const context = {
    role: user?.role ?? null,
    capabilities: user?.capabilities,
    reversed,
    paymentState: payment.state ?? null,
  }
  const canPay =
    owed && Boolean(partyId) && can(user, "customer_payment_record")
  const canEmail =
    sale &&
    can(user, "delivery_request") &&
    Boolean(view?.render_document && view.render_document_sha256) &&
    !print.settings.isPending
  const canRemind = sale && view ? !reminderReason(view, context) : false
  const canShare = sale && view ? !shareLinkReason(view, context) : false

  function chip(action: InvoiceAction): ReactNode {
    switch (action) {
      case "payment":
        return canPay ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Take payment for ${number}`}
            aria-haspopup="dialog"
            onClick={() => onOpen("payment")}
          >
            <ActionChipLabel icon={MoneyReceive01Icon} label="Payment" />
          </Button>
        ) : null
      case "email":
        return canEmail ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Email invoice"
            aria-haspopup="dialog"
            onClick={() => onOpen("email")}
          >
            <ActionChipLabel icon={Mail01Icon} label="Email" />
          </Button>
        ) : null
      case "remind":
        return canRemind ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Send reminder"
            aria-haspopup="dialog"
            onClick={() => onOpen("remind")}
          >
            <ActionChipLabel icon={Notification01Icon} label="Remind" />
          </Button>
        ) : null
      case "share":
        return canShare ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Share link"
            aria-haspopup="dialog"
            onClick={() => onOpen("share")}
          >
            <ActionChipLabel icon={Link01Icon} label="Share link" />
          </Button>
        ) : null
    }
  }

  return (
    <RecordActionChips
      label={sale ? "Invoice actions" : "Return actions"}
      actions={INVOICE_ACTIONS}
      defaults={DEFAULT_INVOICE_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
      rows={rows || !isMobile}
      keepLabels={!isMobile}
    />
  )
}

/**
 * The dialogs and sheets the chips and the More menu open over the panel.
 * Each reviews before anything is sent or saved; nothing goes out from a
 * chip or menu item itself.
 */
export function InvoiceDialogs({
  documentId,
  row,
  dialog,
  onClose,
}: {
  documentId: string
  row: DocumentSummary | undefined
  dialog: PanelDialog | null
  onClose: () => void
}) {
  const { user } = useAuth()
  const document = usePanelDocument(documentId)
  const view = document.data
  const payment = usePanelPayment(documentId, row, view)
  const print = usePrintSetup()
  if (!view || view.doc_type !== "sale") return null
  const canSend = can(user, "delivery_request")
  const partyId = row?.party_id ?? view.party_id
  const payable: PayableInvoice | null =
    partyId && payment.outstanding !== null && Number(payment.outstanding) > 0
      ? {
          id: view.id,
          docNumber: view.doc_number,
          partyId,
          customer:
            view.render_document?.customer?.name ??
            row?.party_name ??
            "Customer",
          owed: payment.outstanding,
        }
      : null
  const closeWith = (next: boolean) => {
    if (!next) onClose()
  }
  return (
    <>
      {canSend &&
      view.render_document &&
      view.render_document_sha256 &&
      !print.settings.isPending ? (
        <EmailDocumentDialog
          key={`${view.id}:${view.render_document_sha256}`}
          document={view}
          open={dialog === "email"}
          onOpenChange={closeWith}
          defaults={print.defaults}
          onReload={() => document.refetch({ throwOnError: true })}
        />
      ) : null}
      {canSend ? (
        <>
          <SendReminderDialog
            key={`reminder:${view.id}`}
            document={view}
            open={dialog === "remind"}
            onOpenChange={closeWith}
            outstanding={payment.outstanding}
          />
          <ShareLinkDialog
            key={`share:${view.id}`}
            document={view}
            open={dialog === "share"}
            onOpenChange={closeWith}
          />
        </>
      ) : null}
      <InvoicePaymentSheet
        invoice={dialog === "payment" ? payable : null}
        onOpenChange={closeWith}
      />
      {can(user, "document_reverse") ? (
        <ReverseDocumentSheet
          key={`reverse:${view.id}`}
          document={view}
          open={dialog === "reverse"}
          onOpenChange={closeWith}
        />
      ) : null}
    </>
  )
}

/** Activity under an invoice: history, after-sales, credit notes, sending. */
function PanelActivity({
  document,
  reversed,
  panel,
}: {
  document: DocumentView
  reversed: boolean
  panel: PanelUiControl
}) {
  const { user } = useAuth()
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ActivityTimeline
        queryKey={invoiceActivityQueryKey(document.id)}
        queryFn={(signal) => fetchInvoiceActivity(document.id, signal)}
      />
      <AfterSalesPanel
        documentId={document.id}
        creating={panel.ui.recording}
        onCreatingChange={(recording) => panel.update({ recording })}
      />
      {canIssueAllowanceCredits(user?.role ?? null, user?.capabilities) ? (
        <CreditNotesPanel
          document={document}
          reversed={reversed}
          proposing={panel.ui.crediting}
          onProposingChange={(crediting) => panel.update({ crediting })}
        />
      ) : null}
      {can(user, "delivery_request") ? (
        <DeliveryHistory documentId={document.id} />
      ) : null}
    </div>
  )
}

/**
 * The invoice's details: its total, state, dates, reference and notes, then
 * the customer. In the sheet they are the Details tab; on the full page they
 * fill the left column. The owner edits a field by clicking it.
 */
export function InvoiceDetails({
  documentId,
  row,
  correction,
}: {
  documentId: string
  row: DocumentSummary | undefined
  correction: Correction
}) {
  const { user } = useAuth()
  const document = usePanelDocument(documentId)
  const payment = usePanelPayment(documentId, row, document.data)
  const view = document.data
  const render = view?.render_document
  const sale = (row?.doc_type ?? view?.doc_type) === "sale"
  const reversed = row?.reversed || (row?.status ?? view?.status) === "reversed"
  const total = row?.total ?? render?.amounts.total
  // A saved correction can change these, so the loaded document wins over
  // the register row, which stands in until it loads.
  const customer =
    render?.customer?.name ?? row?.party_name ?? "Walk-in customer"
  const date = render?.transaction_date ?? row?.transaction_date ?? undefined
  const access = correctionAccess({
    user,
    document: view,
    outstanding: payment.outstanding,
    reversed: Boolean(reversed),
  })
  const { draft, editing } = correction
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: editing.has("customer"),
  })
  const reference = render?.presentation?.customer_reference ?? null
  const notes = render?.presentation?.customer_notes ?? null
  function edit(field: CorrectionField) {
    if (view) correction.start(field, view)
  }

  return (
    <RecordSections>
      <RecordSection title={sale ? "Invoice" : "Return"} oneLine>
        <RecordRow icon={Money01Icon} label="Total">
          {total ? <MoneyText value={total} /> : <NotAdded>—</NotAdded>}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <span className="flex flex-wrap items-center gap-3">
            <DocumentStatusDot state={reversed ? "reversed" : "posted"} />
            {sale ? <PaymentStatusDot state={payment.state} /> : null}
          </span>
        </RecordRow>
        {sale ? (
          <RecordRow icon={Money01Icon} label="Still owed">
            {payment.outstanding === null ? (
              "—"
            ) : (
              <MoneyText value={payment.outstanding} />
            )}
          </RecordRow>
        ) : null}
        <RecordRow icon={Calendar03Icon} label="Date">
          {draft && editing.has("date") ? (
            <InvoiceDateEdit
              documentId={documentId}
              value={draft.invoice_date}
              onChange={(value) =>
                correction.patch(
                  moveInvoiceDate(draft, value, editing.has("due"))
                )
              }
            />
          ) : access.date ? (
            <EditableValue
              label="Edit invoice date"
              onEdit={() => edit("date")}
            >
              {formatBusinessDate(draft?.invoice_date ?? date ?? null)}
            </EditableValue>
          ) : (
            formatBusinessDate(date ?? null)
          )}
        </RecordRow>
        {sale ? (
          <RecordRow icon={Clock01Icon} label="Due">
            {draft && editing.has("due") ? (
              <DatePickerField
                id={`${documentId}-due`}
                label="Due date"
                labelHidden
                value={draft.due_on ?? ""}
                clearable={false}
                minDate={draft.invoice_date ?? date ?? undefined}
                onChange={(value) => {
                  if (value) correction.patch({ due_on: value })
                }}
              />
            ) : access.due ? (
              <EditableValue label="Edit due date" onEdit={() => edit("due")}>
                {formatBusinessDate(draft?.due_on ?? payment.dueOn)}
              </EditableValue>
            ) : (
              formatBusinessDate(payment.dueOn)
            )}
          </RecordRow>
        ) : null}
        {reference || access.any ? (
          <RecordRow icon={Tag01Icon} label="Reference">
            {draft && editing.has("reference") ? (
              <Input
                aria-label="Customer reference"
                value={draft.customer_reference}
                maxLength={CUSTOMER_REFERENCE_MAX_LENGTH}
                autoComplete="off"
                dir="auto"
                autoFocus
                onChange={(event) =>
                  correction.patch({
                    customer_reference: singleLine(event.target.value),
                  })
                }
              />
            ) : access.any ? (
              <EditableValue
                label="Edit customer reference"
                onEdit={() => edit("reference")}
              >
                {reference ? (
                  <bdi dir="auto">{reference}</bdi>
                ) : (
                  <span className="text-muted-foreground">Add</span>
                )}
              </EditableValue>
            ) : (
              <bdi dir="auto">{reference}</bdi>
            )}
          </RecordRow>
        ) : null}
        {view ? (
          <PanelNotes
            notes={notes}
            access={access}
            draft={draft}
            editing={editing.has("notes")}
            onEdit={() => edit("notes")}
            onChange={(customer_notes) => correction.patch({ customer_notes })}
          />
        ) : null}
      </RecordSection>

      <RecordSection title="Customer" oneLine>
        <RecordRow icon={UserIcon} label="Customer">
          {draft && editing.has("customer") ? (
            <CustomerCombobox
              labelHidden
              clearable={false}
              value={draft.party_id}
              onChange={(partyId) => {
                // An invoice with a customer keeps one; walk-in is not offered.
                if (partyId) correction.patch({ party_id: partyId })
              }}
              parties={parties.data ?? []}
              disabled={parties.isPending}
              canAdd={can(user, "party_write")}
            />
          ) : access.customer ? (
            <EditableValue
              label="Edit customer"
              onEdit={() => edit("customer")}
            >
              <bdi dir="auto">{customer}</bdi>
            </EditableValue>
          ) : access.customerLocked ? (
            <span className="flex flex-col gap-1">
              <bdi dir="auto">{customer}</bdi>
              <span className="text-xs text-muted-foreground">
                {access.customerLocked}
              </span>
            </span>
          ) : (
            <bdi dir="auto">{customer}</bdi>
          )}
        </RecordRow>
        {editing.has("customer")
          ? null
          : customerContactFacts(render?.customer).map((fact) => (
              <RecordRow
                key={fact.key}
                icon={contactIcons[fact.key]}
                label={fact.label}
              >
                <span dir={fact.ltr ? "ltr" : "auto"}>{fact.value}</span>
              </RecordRow>
            ))}
      </RecordSection>
    </RecordSections>
  )
}

/**
 * The invoice's section tabs in either layout: Details (the sheet only; the
 * full page shows them in its left column), Preview, Items and Activity. The
 * full page opens on Preview.
 */
export function InvoiceSections({
  documentId,
  row,
  correction,
  panel,
  layout,
}: {
  documentId: string
  row: DocumentSummary | undefined
  correction: Correction
  panel: PanelUiControl
  layout: "sheet" | "page"
}) {
  const fullPage = layout === "page"
  const document = usePanelDocument(documentId)
  const view = document.data
  const sale = (row?.doc_type ?? view?.doc_type) === "sale"
  const reversed = row?.reversed || (row?.status ?? view?.status) === "reversed"
  const itemCount = view?.lines.length ?? row?.item_count
  const section = panel.ui.section
  const shownSection: InvoiceSection =
    fullPage && section === "details" ? (sale ? "preview" : "items") : section
  const content = fullPage ? "mt-0" : "mt-2"
  const gate = (
    children: (view: DocumentView) => ReactNode,
    recovery?: string
  ) => (
    <QueryGate
      isPending={document.isPending}
      error={document.error}
      onRetry={() => void document.refetch()}
      isRetrying={document.isFetching}
      recovery={recovery}
    >
      {view ? children(view) : null}
    </QueryGate>
  )

  const list = (
    <TabsList
      variant="bar"
      aria-label={sale ? "Invoice sections" : "Return sections"}
    >
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      {sale ? (
        <TabsTrigger value="preview">
          <HugeiconsIcon icon={ViewIcon} aria-hidden="true" />
          Preview
        </TabsTrigger>
      ) : null}
      <TabsTrigger value="items">
        <HugeiconsIcon icon={PackageIcon} aria-hidden="true" />
        Items
        {itemCount !== undefined ? (
          <span className="text-muted-foreground tabular-nums">
            {itemCount}
          </span>
        ) : null}
      </TabsTrigger>
      {sale ? (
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
      onValueChange={(value) =>
        panel.update({ section: value as InvoiceSection })
      }
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <InvoiceDetails
              documentId={documentId}
              row={row}
              correction={correction}
            />
          </TabsContent>
        )}
        {sale ? (
          <TabsContent value="preview" className={content}>
            {gate((loaded) => (
              <InvoicePreview document={loaded} row={row} />
            ))}
          </TabsContent>
        ) : null}
        <TabsContent value="items" className={content}>
          {gate(
            (loaded) => (
              <PanelLines document={loaded} />
            ),
            "The items could not be loaded. Check the connection and try again."
          )}
        </TabsContent>
        {sale ? (
          <TabsContent value="activity" className={content}>
            {gate((loaded) => (
              <PanelActivity
                document={loaded}
                reversed={Boolean(reversed)}
                panel={panel}
              />
            ))}
          </TabsContent>
        ) : null}
      </RecordPageTabs>
    </Tabs>
  )
}

/**
 * The customer's paper in the style Print / PDF opens on: the shop's default
 * and this person's saved choice, read once settings answer.
 */
function InvoicePreview({
  document,
  row,
}: {
  document: DocumentView
  row: DocumentSummary | undefined
}) {
  const print = usePrintSetup()
  if (print.settings.isPending)
    return <LoadingBlock label="Loading invoice preview" />
  const partyName =
    row?.party_name ?? document.render_document?.customer?.name ?? undefined
  return (
    <PaperPreview label="Customer invoice preview">
      <InlinePaper
        // A saved correction re-renders the paper under a new hash.
        key={`${document.id}:${document.render_document_sha256 ?? ""}`}
        document={document}
        partyName={partyName}
        shopName={print.settings.data?.shop_name || undefined}
        defaults={print.defaults}
        preferenceScope={print.preferenceScope}
      />
    </PaperPreview>
  )
}

/** The paper itself; the style is read once, as Print / PDF reads it. */
function InlinePaper({
  document,
  partyName,
  shopName,
  defaults,
  preferenceScope,
}: {
  document: DocumentView
  partyName: string | undefined
  shopName: string | undefined
  defaults: ReturnType<typeof usePrintSetup>["defaults"]
  preferenceScope: string | undefined
}) {
  const [template] = useState(
    () =>
      initialPrintChoice({ document, defaults, preferenceScope, partyName })
        .template
  )
  return (
    <CustomerInvoice
      document={document}
      partyName={partyName}
      shopName={shopName}
      template={template}
      headingLevel={2}
    />
  )
}

/** The customer notes row: read, or edited in place by the owner. */
function PanelNotes({
  notes,
  access,
  draft,
  editing,
  onEdit,
  onChange,
}: {
  notes: string | null
  access: CorrectionAccess
  draft: CorrectionDraft | null
  editing: boolean
  onEdit: () => void
  onChange: (notes: string) => void
}) {
  if (!notes && !access.any) return null
  return (
    <RecordRow icon={Note01Icon} label="Notes" labelId="invoice-panel-notes">
      {draft && editing ? (
        <Textarea
          aria-labelledby="invoice-panel-notes"
          value={draft.customer_notes}
          maxLength={CUSTOMER_NOTES_MAX_LENGTH}
          dir="auto"
          autoFocus
          onChange={(event) => onChange(event.target.value)}
        />
      ) : access.any ? (
        <EditableValue label="Edit notes" onEdit={onEdit}>
          {notes ? (
            <span className="whitespace-pre-line">{notes}</span>
          ) : (
            <span className="text-muted-foreground">
              Add notes shown to the customer
            </span>
          )}
        </EditableValue>
      ) : (
        notes
      )}
    </RecordRow>
  )
}

/** The frozen customer contact printed on the invoice, under Customer. */
const contactIcons: Record<CustomerContactFactKey, typeof UserIcon> = {
  legal_name: Building03Icon,
  contact: Contact01Icon,
  address: Location01Icon,
  phone: Call02Icon,
  email: Mail01Icon,
}

function PanelLines({ document }: { document: DocumentView }) {
  return document.lines.length ? (
    <ul className="flex min-w-0 flex-col divide-y divide-border">
      {document.lines.map((line) => {
        const [title, ...details] = lineIdentityLines(line)
        return (
          <li
            key={line.line_no}
            className="flex min-w-0 items-start justify-between gap-3 py-3 text-sm"
          >
            <span className="flex min-w-0 flex-col gap-1">
              <bdi className="font-medium break-words">
                {title ?? line.memo ?? "Item"}
              </bdi>
              {details[0] ? (
                <bdi className="truncate text-xs text-muted-foreground">
                  {details[0]}
                </bdi>
              ) : null}
              <span className="text-xs text-muted-foreground">
                <bdi dir="ltr">{lineQuantityLabel(line)}</bdi> ×{" "}
                <MoneyText value={line.unit_price} />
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
    <p className="py-3 text-sm text-muted-foreground">No item lines.</p>
  )
}

/**
 * The footer band: Save changes and Cancel while the owner edits, otherwise
 * Print / PDF for a sale (a return prints from its own page, titled as a
 * return).
 */
export function InvoiceFooter({
  documentId,
  row,
  correction,
}: {
  documentId: string
  row: DocumentSummary | undefined
  correction: Correction
}) {
  const { user } = useAuth()
  const document = usePanelDocument(documentId)
  const print = usePrintSetup()
  const [confirmOpen, setConfirmOpen] = useState(false)
  if (correction.draft && document.data) {
    const changed = draftChanged(document.data, correction.draft)
    return (
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" onClick={correction.cancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!changed}
          onClick={() => setConfirmOpen(true)}
        >
          Save changes
        </Button>
        <ConfirmCorrectionDialog
          document={document.data}
          draft={correction.draft}
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          onSaved={correction.cancel}
        />
      </div>
    )
  }
  const view = document.data
  // As on the invoice page: business defaults and the staff member's saved
  // print choice, offered once settings answer so a late answer never
  // replaces a choice already made.
  const printable =
    view &&
    view.doc_type === "sale" &&
    Array.isArray(view.lines) &&
    Array.isArray(view.settlements)
      ? view
      : null
  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      {printable && !print.settings.isPending ? (
        <InvoicePrint
          // A saved correction re-renders the paper under a new hash.
          key={`${printable.id}:${printable.render_document_sha256 ?? ""}`}
          trigger="footer"
          document={printable}
          partyName={
            row?.party_name ??
            view?.render_document?.customer?.name ??
            undefined
          }
          shopName={print.settings.data?.shop_name || undefined}
          defaults={print.defaults}
          preferenceScope={print.preferenceScope}
          pdf={{
            canExport: user?.capabilities?.includes("document_export") ?? false,
            onReload: () => document.refetch({ throwOnError: true }),
          }}
        />
      ) : null}
    </div>
  )
}
