import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Activity01Icon,
  ArrowTurnBackwardIcon,
  FullScreenIcon,
  Invoice01Icon,
  Link01Icon,
  Mail01Icon,
  MoneyReceive01Icon,
  Note01Icon,
  Notification01Icon,
  PackageIcon,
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
  RecordOpenRow,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
  ShowOnCalendarItem,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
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
import { documentDeliveryOn } from "@/features/documents/document-delivery-on"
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
import { customerContactFacts } from "@/features/sales-documents/customer-contact"
import {
  DocumentStatusDot,
  PaymentStatusDot,
} from "@/features/sales-documents/document-status-dots"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { DocumentActionMenuGroups } from "@/features/sales-documents/record-sheet-menu"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { useNewSale } from "@/features/sell/use-new-sale"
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
import { ConfirmCorrectionDialog } from "./invoice-correction"
import {
  correctionAccess,
  draftChanged,
  draftFromDocument,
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
import { registerBusinessDay } from "./invoice-register"
import { formatBusinessDate, shopToday } from "@/lib/qatar"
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

/** The chips while the server cannot email documents: no Email or Remind. */
const SHARE_ONLY_INVOICE_ACTIONS = INVOICE_ACTIONS.filter(
  (action) => action.value !== "email" && action.value !== "remind"
)

const SHARE_ONLY_DEFAULT_ACTIONS: readonly InvoiceAction[] =
  SHARE_ONLY_INVOICE_ACTIONS.map((action) => action.value)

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
 * date cannot move, the read value stays with the server's reason under it.
 */
function InvoiceDateEdit({
  documentId,
  value,
  moved,
  onChange,
}: {
  documentId: string
  value: string | null
  /** The owner changed the date, so the due date's move is worth saying. */
  moved: boolean
  onChange: (value: string) => void
}) {
  const bounds = useQuery({
    queryKey: [...keys.document(documentId), "date-window"],
    queryFn: ({ signal }) => fetchInvoiceDateWindow(documentId, signal),
  })
  if (bounds.isError || bounds.data?.refusal || bounds.data?.earliest === null)
    return (
      <>
        <span className="flex min-h-9 items-center">
          {formatBusinessDate(value)}
        </span>
        <span className="text-xs text-muted-foreground">
          {bounds.data?.refusal ??
            "The allowed dates could not be loaded. Try again in a moment."}
        </span>
      </>
    )
  return (
    <>
      <DatePickerField
        id={`${documentId}-date`}
        label="Invoice date"
        labelHidden
        value={value ?? ""}
        clearable={false}
        // The window loads with the invoice; the field waits for it.
        disabled={bounds.isPending}
        minDate={bounds.data?.earliest ?? undefined}
        maxDate={bounds.data?.latest ?? undefined}
        onChange={(next) => {
          if (next) onChange(next)
        }}
      />
      {moved && bounds.data?.earliest ? (
        <span className="text-xs text-muted-foreground">
          {bounds.data.earliest === bounds.data.latest
            ? `Records on either side keep this invoice on ${formatBusinessDate(bounds.data.earliest)}.`
            : `From ${formatBusinessDate(bounds.data.earliest)} to ${formatBusinessDate(bounds.data.latest)}. The due date moves with it.`}
        </span>
      ) : null}
    </>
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
    reversed: invoiceIsReversed(view),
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
                icon: Invoice01Icon,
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
          icon: UserIcon,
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
  const dated = row ?? view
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
              <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
              {sale ? "Open invoice page" : "Open return page"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => void copyRecordLink(`/documents/${documentId}`)}
          >
            <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
            Copy link
          </DropdownMenuItem>
          <ShowOnCalendarItem day={dated ? registerBusinessDay(dated) : null} />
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
    deliveryOn: documentDeliveryOn(user),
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
          today: shopToday(),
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
  const document = usePanelDocument(documentId)
  const view = document.data
  const payment = usePanelPayment(documentId, row, view)
  const print = usePrintSetup()
  const sale = (row?.doc_type ?? view?.doc_type) === "sale"
  const reversed = invoiceIsReversed(view, null, row)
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
  const deliveryOn = documentDeliveryOn(user)
  const canEmail =
    sale &&
    deliveryOn &&
    can(user, "delivery_request") &&
    Boolean(view?.render_document && view.render_document_sha256) &&
    !print.settings.isPending
  const canRemind =
    sale && deliveryOn && view ? !reminderReason(view, context) : false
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
      actions={deliveryOn ? INVOICE_ACTIONS : SHARE_ONLY_INVOICE_ACTIONS}
      defaults={
        deliveryOn ? DEFAULT_INVOICE_ACTIONS : SHARE_ONLY_DEFAULT_ACTIONS
      }
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
      rows={rows}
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
  const canEmail = canSend && documentDeliveryOn(user)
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
      {canEmail &&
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
      {canEmail ? (
        <SendReminderDialog
          key={`reminder:${view.id}`}
          document={view}
          open={dialog === "remind"}
          onOpenChange={closeWith}
          outstanding={payment.outstanding}
        />
      ) : null}
      {canSend ? (
        <ShareLinkDialog
          key={`share:${view.id}`}
          document={view}
          open={dialog === "share"}
          onOpenChange={closeWith}
        />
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
 * fill the left column. The owner's fields are open: a change brings Save
 * changes, which records the whole edit as one correction.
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
  const reversed = invoiceIsReversed(view, null, row)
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
    reversed,
  })
  const { draft, touched } = correction
  // The owner's fields read the draft once a change starts, the invoice
  // before it; null when nothing here is the owner's to change.
  const fields = access.any && view ? (draft ?? draftFromDocument(view)) : null
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: access.customer,
  })
  const reference = render?.presentation?.customer_reference ?? null
  const notes = render?.presentation?.customer_notes ?? null
  const customerMoved = Boolean(draft && draft.party_id !== render?.party_id)
  function change(
    field: CorrectionField,
    patch: Parameters<Correction["change"]>[2]
  ) {
    if (view) correction.change(view, field, patch)
  }

  return (
    <RecordSections>
      <RecordSection title={sale ? "Invoice" : "Return"}>
        <RecordRow label="Total">
          {total ? <MoneyText value={total} /> : <NotAdded>—</NotAdded>}
        </RecordRow>
        <RecordRow label="Status">
          <span className="flex flex-wrap items-center gap-3">
            <DocumentStatusDot state={reversed ? "reversed" : "posted"} />
            {sale ? <PaymentStatusDot state={payment.state} /> : null}
          </span>
        </RecordRow>
        {sale ? (
          <RecordRow label="Still owed">
            {payment.outstanding === null ? (
              "—"
            ) : (
              <MoneyText value={payment.outstanding} />
            )}
          </RecordRow>
        ) : null}
        {fields && access.date ? (
          <RecordOpenRow label="Date" half={sale && access.due}>
            <InvoiceDateEdit
              documentId={documentId}
              value={fields.invoice_date}
              moved={touched.has("date")}
              onChange={(value) =>
                change("date", (current, edited) =>
                  moveInvoiceDate(current, value, edited.has("due"))
                )
              }
            />
          </RecordOpenRow>
        ) : (
          <RecordRow label="Date">{formatBusinessDate(date ?? null)}</RecordRow>
        )}
        {sale && fields && access.due ? (
          <RecordOpenRow label="Due" half>
            <DatePickerField
              id={`${documentId}-due`}
              label="Due date"
              labelHidden
              value={fields.due_on ?? ""}
              clearable={false}
              minDate={fields.invoice_date ?? date ?? undefined}
              onChange={(value) => {
                if (value) change("due", () => ({ due_on: value }))
              }}
            />
          </RecordOpenRow>
        ) : sale ? (
          <RecordRow label="Due">{formatBusinessDate(payment.dueOn)}</RecordRow>
        ) : null}
        {fields ? (
          <RecordOpenRow label="Reference" htmlFor={`${documentId}-reference`}>
            <Input
              id={`${documentId}-reference`}
              value={fields.customer_reference}
              maxLength={CUSTOMER_REFERENCE_MAX_LENGTH}
              autoComplete="off"
              dir="auto"
              onChange={(event) =>
                change("reference", () => ({
                  customer_reference: singleLine(event.target.value),
                }))
              }
            />
          </RecordOpenRow>
        ) : reference ? (
          <RecordRow label="Reference">
            <bdi dir="auto">{reference}</bdi>
          </RecordRow>
        ) : null}
        {fields ? (
          <RecordOpenRow label="Notes" htmlFor={`${documentId}-notes`}>
            <Textarea
              id={`${documentId}-notes`}
              value={fields.customer_notes}
              maxLength={CUSTOMER_NOTES_MAX_LENGTH}
              dir="auto"
              onChange={(event) =>
                change("notes", () => ({ customer_notes: event.target.value }))
              }
            />
          </RecordOpenRow>
        ) : notes ? (
          <RecordRow label="Notes">{notes}</RecordRow>
        ) : null}
      </RecordSection>

      <RecordSection title="Customer">
        {fields && access.customer ? (
          <RecordOpenRow label="Customer">
            <CustomerCombobox
              labelHidden
              clearable={false}
              value={fields.party_id}
              onChange={(partyId) => {
                // An invoice with a customer keeps one; walk-in is not offered.
                if (partyId) change("customer", () => ({ party_id: partyId }))
              }}
              parties={parties.data ?? []}
              disabled={parties.isPending}
              canAdd={can(user, "party_write")}
            />
          </RecordOpenRow>
        ) : (
          <RecordRow label="Customer">
            {access.customerLocked ? (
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
        )}
        {/* The printed contact belongs to the saved customer, not a new pick. */}
        {customerMoved
          ? null
          : customerContactFacts(render?.customer).map((fact) => (
              <RecordRow key={fact.key} label={fact.label}>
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
  const reversed = invoiceIsReversed(view, null, row)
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
                reversed={reversed}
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
    <Empty variant="compact" kind="nothing-yet">
      <EmptyHeader>
        <EmptyDescription>No item lines.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

/**
 * The footer band: Save changes and Cancel once the owner changed a field,
 * otherwise Print / PDF for a sale (a return prints from its own page, titled
 * as a return).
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
  // The owner's open fields bring Save changes only once they differ from
  // the invoice; the dialog stays mounted while it saves.
  if (
    correction.draft &&
    document.data &&
    (confirmOpen || draftChanged(document.data, correction.draft))
  ) {
    return (
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" onClick={correction.cancel}>
          Cancel
        </Button>
        <Button type="button" onClick={() => setConfirmOpen(true)}>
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
