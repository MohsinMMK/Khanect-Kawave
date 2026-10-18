import { useState, type ComponentProps, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Building03Icon,
  Calendar03Icon,
  Call02Icon,
  Clock01Icon,
  Contact01Icon,
  Copy01Icon,
  LinkSquare02Icon,
  Location01Icon,
  Mail01Icon,
  Money01Icon,
  Tag01Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { DocumentActionsMenu } from "@/components/document-actions-menu"
import {
  DocumentStatusBadge,
  PaymentStatusBadge,
} from "@/components/document-status-badges"
import { FormSheet } from "@/components/form-sheet"
import { DatePickerField } from "@/components/date-picker-field"
import { AmountFigure, MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { documentBalancesQueryKey } from "@/features/documents/document-query-keys"
import { InvoicePrint } from "@/features/documents/invoice-print"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import {
  customerContactFacts,
  type CustomerContactFactKey,
} from "@/features/sales-documents/customer-contact"
import {
  fetchDocument,
  fetchInvoiceDateWindow,
  fetchParties,
  fetchSettings,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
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
import {
  CUSTOMER_NOTES_MAX_LENGTH,
  CUSTOMER_REFERENCE_MAX_LENGTH,
  singleLine,
} from "./invoice-editor-model"
import { formatBusinessDate } from "./invoice-register"
import { recordPaymentLink } from "./invoice-links"
import {
  deriveInvoicePaymentState,
  invoiceReceivable,
  qatarToday,
} from "./invoice-terms"
import { SendReminderDialog } from "./send-reminder-dialog"

/**
 * Quick look at one invoice or return beside the register (`invoice=<id>`):
 * a side sheet on tablets and desktops, a bottom drawer on phones. It shows
 * the customer, amount, payment state, dates and items, with the follow-up
 * actions; the full invoice page stays one click away. The owner edits the
 * customer, due date, reference and notes of an untouched posted invoice by
 * clicking them; the footer then saves or cancels the edit.
 */
/** The facts the Actions menu reads, from the register row or the document. */
export type PanelActionSubject = Pick<
  DocumentSummary,
  "id" | "doc_type" | "status" | "party_id" | "originating_document_id"
> & { reversed: boolean }

export function InvoiceSidePanel({
  documentId,
  row,
  actionsFor,
  onClose,
}: {
  documentId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DocumentSummary | undefined
  /** The Actions menu groups, as in the table. */
  actionsFor: (subject: PanelActionSubject) => DocumentActionGroup[]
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
  // An opened link shows the number once the document loads.
  const document = useQuery({
    queryKey: keys.document(shownId ?? ""),
    queryFn: () => fetchDocument(shownId ?? ""),
    enabled: open && !row,
  })
  const number = shownRow?.doc_number ?? document.data?.doc_number
  const correction = useCorrection(shownId, last.visit)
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
      title={number ?? "Invoice"}
      description={customerName}
      size="lg"
      contentSizing="content"
      desktopContentSizing="fill"
      footerDensity="compact"
      footer={
        shownId ? (
          <PanelFooter
            documentId={shownId}
            row={shownRow}
            correction={correction}
          />
        ) : null
      }
    >
      {shownId ? (
        <PanelBody
          documentId={shownId}
          row={shownRow}
          actionsFor={actionsFor}
          correction={correction}
        />
      ) : null}
    </FormSheet>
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

function PanelBody({
  documentId,
  row,
  actionsFor,
  correction,
}: {
  documentId: string
  row: DocumentSummary | undefined
  actionsFor: (subject: PanelActionSubject) => DocumentActionGroup[]
  correction: Correction
}) {
  const { user } = useAuth()
  const document = usePanelDocument(documentId)
  const payment = usePanelPayment(documentId, row, document.data)
  const view = document.data
  const render = view?.render_document
  const number = row?.doc_number ?? view?.doc_number ?? ""
  const sale = (row?.doc_type ?? view?.doc_type) === "sale"
  const reversed = row?.reversed || (row?.status ?? view?.status) === "reversed"
  const total = row?.total ?? render?.amounts.total
  // A saved correction can change these, so the loaded document wins over
  // the register row, which stands in until it loads.
  const customer =
    render?.customer?.name ?? row?.party_name ?? "Walk-in customer"
  const date = render?.transaction_date ?? row?.transaction_date ?? undefined
  const href = `/documents/${documentId}`
  // A link opened straight to the panel has no row, so the document stands in.
  const subject: PanelActionSubject | undefined =
    row ??
    (view
      ? {
          id: view.id,
          doc_type: view.doc_type,
          status: view.status,
          party_id: view.party_id,
          originating_document_id: view.originating_document_id,
          reversed,
        }
      : undefined)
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
  function edit(field: CorrectionField) {
    if (view) correction.start(field, view)
  }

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
          <span className="flex flex-wrap items-center gap-2">
            {sale && payment.state && payment.state !== "not_applicable" ? (
              <PaymentStatusBadge state={payment.state} />
            ) : null}
            <DocumentStatusBadge state={reversed ? "reversed" : "posted"} />
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <IconAction label="Copy link" onClick={() => void copyLink()}>
            <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
          </IconAction>
          <Tooltip>
            <TooltipTrigger
              render={
                <FullPageLink
                  documentId={documentId}
                  label={`Open ${number || "invoice"} full page`}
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

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 text-sm">
        <Fact icon={UserIcon} label="Customer">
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
            <span className="flex flex-col items-end gap-1">
              <bdi dir="auto">{customer}</bdi>
              <span className="text-xs text-muted-foreground">
                {access.customerLocked}
              </span>
            </span>
          ) : (
            <bdi dir="auto">{customer}</bdi>
          )}
        </Fact>
        {editing.has("customer")
          ? null
          : customerContactFacts(render?.customer).map((fact) => (
              <Fact
                key={fact.key}
                icon={contactIcons[fact.key]}
                label={fact.label}
              >
                <span
                  className="whitespace-pre-line"
                  dir={fact.ltr ? "ltr" : "auto"}
                >
                  {fact.value}
                </span>
              </Fact>
            ))}
        <Fact icon={Calendar03Icon} label="Date">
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
        </Fact>
        {sale ? (
          <Fact icon={Clock01Icon} label="Due">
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
          </Fact>
        ) : null}
        {sale ? (
          <Fact icon={Money01Icon} label="Still owed">
            {payment.outstanding === null ? (
              "—"
            ) : (
              <MoneyText value={payment.outstanding} />
            )}
          </Fact>
        ) : null}
        {reference || access.any ? (
          <Fact icon={Tag01Icon} label="Reference">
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
          </Fact>
        ) : null}
      </dl>

      <QueryGate
        isPending={document.isPending}
        error={document.error}
        onRetry={() => void document.refetch()}
      >
        {view ? <PanelLines document={view} /> : null}
      </QueryGate>

      {view ? (
        <PanelNotes
          notes={render?.presentation?.customer_notes ?? null}
          access={access}
          draft={draft}
          editing={editing.has("notes")}
          onEdit={() => edit("notes")}
          onChange={(customer_notes) => correction.patch({ customer_notes })}
        />
      ) : null}
    </div>
  )
}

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
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-medium" id="invoice-panel-notes">
        Notes
      </h3>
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
        <Button
          type="button"
          variant="inline-edit"
          size="inline-edit"
          aria-label="Edit notes"
          className="-ms-2 me-0 justify-start text-start"
          onClick={onEdit}
        >
          <span className="min-w-0 whitespace-pre-line text-muted-foreground">
            {notes || "Add notes shown to the customer"}
          </span>
        </Button>
      ) : (
        <p className="text-sm whitespace-pre-line text-muted-foreground">
          {notes}
        </p>
      )}
    </div>
  )
}

/** A link styled as an icon button; keeps the link role for the tooltip. */
function FullPageLink({
  documentId,
  label,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { documentId: string; label: string }) {
  return (
    <Link
      {...props}
      to="/documents/$documentId"
      params={{ documentId }}
      aria-label={label}
      className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
    />
  )
}

function IconAction({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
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

function Fact({
  icon,
  label,
  children,
}: {
  icon: typeof UserIcon
  label: string
  children: ReactNode
}) {
  return (
    <>
      <dt className="flex items-center gap-2 text-muted-foreground">
        <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" />
        {label}
      </dt>
      <dd className="min-w-0 text-end break-words">{children}</dd>
    </>
  )
}

function PanelLines({ document }: { document: DocumentView }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="text-sm font-medium">
        Items{" "}
        <span className="font-normal text-muted-foreground tabular-nums">
          {document.lines.length}
        </span>
      </h3>
      {document.lines.length ? (
        <ul className="flex flex-col divide-y divide-border">
          {document.lines.map((line) => {
            const [title, ...details] = lineIdentityLines(line)
            return (
              <li
                key={line.line_no}
                className="flex min-w-0 items-start justify-between gap-3 py-3"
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
        <p className="text-sm text-muted-foreground">No item lines.</p>
      )}
    </div>
  )
}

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
  const payment = usePanelPayment(documentId, row, document.data)
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const [reminderOpen, setReminderOpen] = useState(false)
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
  const sale = (row?.doc_type ?? document.data?.doc_type) === "sale"
  const partyId = row?.party_id ?? document.data?.party_id ?? null
  const owed =
    sale &&
    payment.outstanding !== null &&
    !moneyEqual(payment.outstanding, "0.00")
  const canTakePayment =
    owed && Boolean(partyId) && can(user, "customer_payment_record")
  const canRemind =
    owed &&
    can(user, "delivery_request") &&
    Boolean(document.data?.render_document)
  const view = document.data
  // As on the invoice page: business defaults and the staff member's saved
  // print choice, offered once settings answer so a late answer never
  // replaces a choice already made. Only a sale prints as the customer
  // invoice; a return prints from its own page, titled as a return.
  const printable =
    view &&
    view.doc_type === "sale" &&
    Array.isArray(view.lines) &&
    Array.isArray(view.settlements)
      ? view
      : null
  const printDefaults =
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
  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      {printable && !settings.isPending ? (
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
          shopName={settings.data?.shop_name || undefined}
          defaults={printDefaults}
          preferenceScope={preferenceScope}
          pdf={{
            canExport: user?.capabilities?.includes("document_export") ?? false,
            onReload: () => document.refetch({ throwOnError: true }),
          }}
        />
      ) : null}
      {canRemind && document.data ? (
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => setReminderOpen(true)}
          >
            Send reminder
          </Button>
          <SendReminderDialog
            key={`reminder:${documentId}`}
            document={document.data}
            open={reminderOpen}
            onOpenChange={setReminderOpen}
            outstanding={payment.outstanding}
          />
        </>
      ) : null}
      {canTakePayment && partyId ? (
        <Link
          {...recordPaymentLink(partyId)}
          className={buttonVariants({ variant: "outline" })}
        >
          Take payment
        </Link>
      ) : null}
      <Link
        to="/documents/$documentId"
        params={{ documentId }}
        className={buttonVariants({ variant: "default" })}
      >
        {sale ? "Open invoice" : "Open return"}
      </Link>
    </div>
  )
}
