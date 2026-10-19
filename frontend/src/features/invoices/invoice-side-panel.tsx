import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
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
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { DatePickerField } from "@/components/date-picker-field"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordProfileColumns,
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
  useSheetLayout,
  type SheetLayout,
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
import { DeliveryHistory } from "@/features/documents/delivery-history"
import {
  creditNotesQueryKey,
  documentBalancesQueryKey,
} from "@/features/documents/document-query-keys"
import { EmailDocumentDialog } from "@/features/documents/email-document-dialog"
import { invoiceRecordedAccount } from "@/features/documents/invoice-labels"
import { InvoicePrint } from "@/features/documents/invoice-print"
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
  fetchSettings,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { listCreditNotes } from "@/lib/credit-notes"
import type { DocumentActionGroup } from "@/lib/document-actions"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { moneyEqual } from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import type {
  DocumentPaymentState,
  DocumentSummary,
  DocumentView,
} from "@/lib/types"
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
  draftFromDocument,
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
import type { PayableInvoice } from "./invoice-payment"
import { InvoicePaymentSheet } from "./invoice-payment-sheet"
import { formatBusinessDate } from "./invoice-register"
import { copySupportReference } from "./invoice-support-reference"
import {
  deriveInvoicePaymentState,
  invoiceReceivable,
  qatarToday,
} from "./invoice-terms"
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

const LAYOUT_STORAGE_KEY = "kawave.invoices.sheet-layout"

type InvoiceSection = "details" | "items" | "activity"

/** A dialog or sheet opened over the panel from a chip or the More menu. */
type PanelDialog = "email" | "remind" | "share" | "payment" | "reverse"

/** What the panel shows for one visit: tab, open dialog, open Activity forms. */
type PanelUi = {
  section: InvoiceSection
  dialog: PanelDialog | null
  /** A new delivery or pickup record is open under Activity. */
  recording: boolean
  /** A new credit note is open under Activity. */
  crediting: boolean
}

type PanelUiControl = {
  ui: PanelUi
  update: (change: Partial<PanelUi>) => void
}

const PANEL_UI_START: PanelUi = {
  section: "details",
  dialog: null,
  recording: false,
  crediting: false,
}

/**
 * One invoice or return as a record sheet over the register
 * (`invoice=<id>`), like a customer's profile: a side sheet on tablets and
 * desktops (or the full width, from Layout), a tall drawer on phones. The
 * header carries the follow-up actions as chips (Payment, Email, Remind,
 * Share link) and a More menu with the invoice page's actions; Details,
 * Items and Activity are tabs, and Print / PDF sits in the footer. Take
 * payment and Cancel invoice open their own sheet over the panel. The owner
 * edits the customer, dates, reference and notes of an untouched posted
 * invoice by clicking them; the footer then saves or cancels the edit.
 */
export function InvoiceSidePanel({
  documentId,
  row,
  onStartReturn,
  onClose,
}: {
  documentId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DocumentSummary | undefined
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
  const sheetLayout = useSheetLayout(LAYOUT_STORAGE_KEY)
  // An opened link shows the number once the document loads.
  const document = useQuery({
    queryKey: keys.document(shownId ?? ""),
    queryFn: () => fetchDocument(shownId ?? ""),
    enabled: Boolean(shownId),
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
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={number ?? (docType === "sale_return" ? "Return" : "Invoice")}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm">
          <HugeiconsIcon
            icon={
              docType === "sale_return" ? ArrowTurnBackwardIcon : Invoice01Icon
            }
            aria-hidden="true"
          />
        </IconTile>
      }
      description={customerName}
      headerRow={
        shownId ? (
          <InvoiceActionChips
            documentId={shownId}
            row={shownRow}
            onOpen={(dialog) => panel.update({ dialog })}
          />
        ) : undefined
      }
      headerActions={
        shownId ? (
          <PanelHeaderActions
            documentId={shownId}
            row={shownRow}
            panel={panel}
            onStartReturn={onStartReturn}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
      size={sheetLayout.fullPage ? "full" : "profile"}
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      footer={
        shownId && (correction.draft || docType === "sale") ? (
          <PanelFooter
            documentId={shownId}
            row={shownRow}
            correction={correction}
          />
        ) : null
      }
    >
      {shownId ? (
        <>
          <PanelBody
            documentId={shownId}
            row={shownRow}
            correction={correction}
            panel={panel}
            fullPage={sheetLayout.fullPage}
          />
          <PanelDialogs
            documentId={shownId}
            row={shownRow}
            dialog={open ? panel.ui.dialog : null}
            onClose={() => panel.update({ dialog: null })}
          />
        </>
      ) : null}
    </FormSheet>
  )
}

/**
 * The panel's tab, open dialog and open Activity forms for one visit:
 * another invoice, or the same one opened again, starts on Details.
 */
function usePanelUi(
  documentId: string | undefined,
  visit: number
): PanelUiControl {
  const [state, setState] = useState<{
    documentId: string | undefined
    visit: number
    ui: PanelUi
  } | null>(null)
  const current =
    state && state.documentId === documentId && state.visit === visit
      ? state.ui
      : PANEL_UI_START
  return {
    ui: current,
    update(change) {
      setState((previous) => ({
        documentId,
        visit,
        ui: {
          ...(previous &&
          previous.documentId === documentId &&
          previous.visit === visit
            ? previous.ui
            : PANEL_UI_START),
          ...change,
        },
      }))
    },
  }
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

type Correction = {
  draft: CorrectionDraft | null
  editing: ReadonlySet<CorrectionField>
  start: (field: CorrectionField, document: DocumentView) => void
  patch: (change: Partial<CorrectionDraft>) => void
  cancel: () => void
}

/**
 * The owner's unsaved edit of the open invoice. It belongs to one visit of
 * the panel: another invoice, or the same one opened again, starts clean.
 */
function useCorrection(
  documentId: string | undefined,
  visit: number
): Correction {
  const [state, setState] = useState<{
    documentId: string
    visit: number
    draft: CorrectionDraft
    editing: ReadonlySet<CorrectionField>
  } | null>(null)
  const current =
    state && state.documentId === documentId && state.visit === visit
      ? state
      : null
  return {
    draft: current?.draft ?? null,
    editing: current?.editing ?? NOTHING_EDITED,
    start(field, document) {
      setState((previous) => {
        const same =
          previous &&
          previous.documentId === document.id &&
          previous.visit === visit
        return {
          documentId: document.id,
          visit,
          draft: same ? previous.draft : draftFromDocument(document),
          editing: new Set([...(same ? previous.editing : []), field]),
        }
      })
    },
    patch(change) {
      setState((previous) =>
        previous
          ? { ...previous, draft: { ...previous.draft, ...change } }
          : previous
      )
    },
    cancel() {
      setState(null)
    },
  }
}

const NOTHING_EDITED: ReadonlySet<CorrectionField> = new Set()

function registerPartyName(row: DocumentSummary) {
  return row.party_name ?? "Walk-in customer"
}

function usePanelDocument(documentId: string) {
  return useQuery({
    queryKey: keys.document(documentId),
    queryFn: () => fetchDocument(documentId),
  })
}

/**
 * Payment facts: the register row's server values when loaded, otherwise
 * the document's balances (an opened link before the list loads).
 */
function usePanelPayment(
  documentId: string,
  row: DocumentSummary | undefined,
  document: DocumentView | undefined
) {
  const sale = (row?.doc_type ?? document?.doc_type) === "sale"
  const balances = useQuery({
    queryKey: documentBalancesQueryKey(documentId),
    queryFn: ({ signal }) => fetchDocumentBalances(documentId, signal),
    retry: false,
    enabled: sale && !row,
  })
  if (row)
    return {
      state: row.payment_state,
      outstanding:
        row.reversed || row.status === "reversed"
          ? null
          : row.outstanding_amount,
      // A saved correction can move the due date before the row refreshes.
      dueOn: document?.render_document?.terms.due_on ?? row.due_on,
    }
  if (!document || !sale)
    return { state: undefined, outstanding: null, dueOn: null }
  const dueOn = document.render_document?.terms.due_on ?? null
  const reversed = document.status === "reversed"
  const state = deriveInvoicePaymentState({
    reversed,
    total: document.render_document?.amounts.total ?? "0.00",
    originalOnAccount: document.original_on_account,
    balances: balances.data,
    dueOn,
    today: qatarToday(),
  })
  const receivable = balances.data ? invoiceReceivable(balances.data) : null
  return {
    state: (state ?? undefined) as DocumentPaymentState | undefined,
    outstanding: reversed ? null : (receivable?.outstanding ?? null),
    dueOn,
  }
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
 * Header controls beside the close button: the Drawer or Full page switch
 * (tablets and desktops) and More. An invoice's More menu holds the invoice
 * page's actions; a return's links its original invoice and customer.
 */
function PanelHeaderActions({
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
          <DropdownMenuItem
            render={
              <Link to="/documents/$documentId" params={{ documentId }} />
            }
          >
            {sale ? "Open invoice page" : "Open return page"}
          </DropdownMenuItem>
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
 * The shop's print style (business defaults) and this person's saved print
 * choice, as the invoice page reads them for Print / PDF and Email.
 */
function usePrintSetup() {
  const { user } = useAuth()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const defaults =
    settings.data?.document_template_default &&
    settings.data.document_paper_default
      ? {
          template: settings.data.document_template_default,
          paper: settings.data.document_paper_default,
        }
      : undefined
  const preferenceScope = user
    ? `${user.current_business?.business_id ?? "legacy-public"}:${user.id}`
    : undefined
  return { settings, defaults, preferenceScope }
}

/**
 * The header's second row: the invoice's follow-up actions as chips, with
 * + Action to choose which show. Each opens the same dialog or sheet as the
 * More menu; an action the invoice cannot take leaves its chip out.
 */
function InvoiceActionChips({
  documentId,
  row,
  onOpen,
}: {
  documentId: string
  row: DocumentSummary | undefined
  onOpen: (dialog: PanelDialog) => void
}) {
  const { user } = useAuth()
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
    />
  )
}

/**
 * The dialogs and sheets the chips and the More menu open over the panel.
 * Each reviews before anything is sent or saved; nothing goes out from a
 * chip or menu item itself.
 */
function PanelDialogs({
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

function PanelBody({
  documentId,
  row,
  correction,
  panel,
  fullPage,
}: {
  documentId: string
  row: DocumentSummary | undefined
  correction: Correction
  panel: PanelUiControl
  fullPage: boolean
}) {
  const { user } = useAuth()
  const document = usePanelDocument(documentId)
  const payment = usePanelPayment(documentId, row, document.data)
  const section = panel.ui.section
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
  const itemCount = view?.lines.length ?? row?.item_count
  function edit(field: CorrectionField) {
    if (view) correction.start(field, view)
  }
  // Details sit in the left column on the full page, so its tabs start at
  // Items.
  const shownSection: InvoiceSection =
    fullPage && section === "details" ? "items" : section

  const details = (
    <RecordSections>
      <RecordSection title={sale ? "Invoice" : "Return"}>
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

      <RecordSection title="Customer">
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

  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) =>
        panel.update({ section: value as InvoiceSection })
      }
      className="min-w-0"
    >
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
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          {details}
        </TabsContent>
      )}
      <TabsContent value="items" className="mt-2">
        <QueryGate
          isPending={document.isPending}
          error={document.error}
          onRetry={() => void document.refetch()}
          isRetrying={document.isFetching}
          recovery="The items could not be loaded. Check the connection and try again."
        >
          {view ? <PanelLines document={view} /> : null}
        </QueryGate>
      </TabsContent>
      {sale ? (
        <TabsContent value="activity" className="mt-2">
          <QueryGate
            isPending={document.isPending}
            error={document.error}
            onRetry={() => void document.refetch()}
            isRetrying={document.isFetching}
          >
            {view ? (
              <PanelActivity
                document={view}
                reversed={Boolean(reversed)}
                panel={panel}
              />
            ) : null}
          </QueryGate>
        </TabsContent>
      ) : null}
    </Tabs>
  )

  return fullPage ? (
    <RecordProfileColumns details={details}>{tabs}</RecordProfileColumns>
  ) : (
    tabs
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
function PanelFooter({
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
