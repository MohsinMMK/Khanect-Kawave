import type { ReactNode } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Link01Icon,
  MoneyReceive01Icon,
  Notification01Icon,
} from "@hugeicons/core-free-icons"

import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { AmountFigure } from "@/components/money-text"
import { StaleRecordAlert } from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { Button, buttonVariants } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SectionTitle } from "@/components/workspace-heading"
import { InvoicePrint } from "@/features/documents/invoice-print"
import { DocumentCanvasPage } from "@/components/document-canvas-page"
import { frozenDocumentTitle } from "@/features/sales-documents/document-look"
import {
  PaymentStatusDot,
  StatusDot,
} from "@/features/sales-documents/document-status-dots"
import { useLeaveGuard } from "@/hooks/use-leave-guard"
import { useAuth } from "@/lib/auth"
import { isCancelledDocument } from "@/lib/document-status"
import { formatMoney } from "@/lib/money"
import { formatBusinessDate, formatShopDay, shopToday } from "@/lib/shop-time"
import type { DocumentView } from "@/lib/types"
import { useInvoiceActionGates } from "./invoice-action-gates"
import {
  correctionChanged,
  INVOICE_LAYOUT_STORAGE_KEY,
  useCorrection,
  usePanelDocument,
  usePanelUi,
  usePrintSetup,
  type Correction,
  type PanelUiControl,
} from "./invoice-panel-model"
import { InvoiceActionsMenu } from "./invoice-peek"
import {
  InvoiceDetails,
  InvoiceDialogs,
  InvoiceFooter,
  InvoicePreview,
  PanelActivity,
} from "./invoice-side-panel"
import { correctionAccess } from "./invoice-correction-model"
import { useInvoiceStep } from "./invoice-register-step"
import { calendarDaysBetween } from "./invoice-terms"

/** "Due in 30 days", "Due today" or "Overdue by 4 days"; null when paid. */
function dueWords(dueOn: string | null, owed: boolean): string | null {
  if (!dueOn || !owed) return null
  const days = calendarDaysBetween(shopToday(), dueOn)
  if (days === null) return null
  if (days === 0) return "Due today"
  if (days > 0) return `Due in ${days} ${days === 1 ? "day" : "days"}`
  const late = -days
  return `Overdue by ${late} ${late === 1 ? "day" : "days"}`
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  )
}

/**
 * A posted sale on its full page (`/documents/<id>`), as a document canvas:
 * the customer's paper in the middle, and beside it what is owed with
 * Take payment and Remind, the invoice's facts, the owner's open fields
 * (date, due date, reference, notes, customer) and the activity. Returns
 * keep the record page (`InvoicePage`).
 */
export function InvoiceCanvasPage({ document }: { document: DocumentView }) {
  const navigate = useNavigate()
  const sheetLayout = useSheetLayout(INVOICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const query = usePanelDocument(document.id)
  const panel = usePanelUi(document.id, 0)
  const correction = useCorrection(document.id, 0)
  const shown = query.data ?? document
  const leaveGuard = useLeaveGuard({
    when: correctionChanged(correction, shown),
  })
  const print = usePrintSetup()
  const { user } = useAuth()
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/invoices" })
  })
  const gates = useInvoiceActionGates(document.id, undefined)
  const step = useInvoiceStep(document.id)
  const { payment } = gates
  const cancelled = isCancelledDocument(shown)
  const total = shown.render_document?.amounts.total ?? null
  const owedAmount = payment.outstanding ?? total
  const owed = Boolean(
    payment.outstanding && Number(payment.outstanding) > 0 && !cancelled
  )
  const status = cancelled ? (
    <StatusDot tone="destructive" label="Cancelled" />
  ) : (
    <PaymentStatusDot state={payment.state} />
  )
  const due = dueWords(payment.dueOn, owed)
  // The owner's open Date and Due fields sit below; the facts only show
  // what those do not.
  const access = correctionAccess({
    user,
    document: shown,
    outstanding: payment.outstanding,
    reversed: cancelled,
  })
  const termsDays = shown.render_document?.terms.payment_terms_days
  const customer =
    shown.render_document?.customer?.name ??
    (shown.party_id ? null : "Walk-in customer")
  const issued = shown.render_document?.transaction_date
    ? formatBusinessDate(shown.render_document.transaction_date)
    : formatShopDay(shown.posted_at)

  const moreMenu = (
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
  )
  const printable =
    Array.isArray(shown.lines) && Array.isArray(shown.settlements)
      ? shown
      : null

  // One amount for the panel and the phone summary. The status is in the
  // title band on desktop, so only phones repeat it here.
  const amountSummary = (withStatus: boolean) => (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">
        {owed ? "Amount due" : "Total"}
      </p>
      <AmountFigure>
        {owedAmount
          ? formatMoney(owed ? owedAmount : (total ?? owedAmount))
          : "—"}
      </AmountFigure>
      {withStatus || due ? (
        <div className="flex flex-wrap items-center gap-2">
          {withStatus ? status : null}
          {due ? (
            <span className="text-sm text-muted-foreground">{due}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  const amountBlock = (
    <div className="flex flex-col gap-3">
      {amountSummary(false)}
      {gates.canPay || gates.canRemind ? (
        <div className="flex gap-2">
          {gates.canPay ? (
            <Button
              type="button"
              className="flex-1"
              aria-haspopup="dialog"
              onClick={() => panel.update({ dialog: "payment" })}
            >
              <HugeiconsIcon
                icon={MoneyReceive01Icon}
                aria-hidden="true"
                data-icon="inline-start"
              />
              Take payment
            </Button>
          ) : null}
          {gates.canRemind ? (
            <Button
              type="button"
              variant="outline"
              aria-haspopup="dialog"
              onClick={() => panel.update({ dialog: "remind" })}
            >
              <HugeiconsIcon
                icon={Notification01Icon}
                aria-hidden="true"
                data-icon="inline-start"
              />
              Remind
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  const facts = (
    <section
      aria-labelledby="invoice-details-title"
      className="flex flex-col gap-3"
    >
      <SectionTitle id="invoice-details-title" size="sm">
        Details
      </SectionTitle>
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-3">
        {frozenDocumentTitle(shown) ? (
          <Fact label="Title">
            <bdi>{frozenDocumentTitle(shown)}</bdi>
          </Fact>
        ) : null}
        {customer && !(access.any && access.customer) ? (
          <Fact label="Customer">
            <bdi>{customer}</bdi>
          </Fact>
        ) : null}
        {access.any && access.date ? null : <Fact label="Date">{issued}</Fact>}
        {payment.dueOn && !(access.any && access.due) ? (
          <Fact label="Due">
            {formatBusinessDate(payment.dueOn)}
            {termsDays !== null && termsDays !== undefined && termsDays > 0
              ? ` · ${termsDays} ${termsDays === 1 ? "day" : "days"}`
              : null}
          </Fact>
        ) : null}
        {shown.made_by_name ? (
          <Fact label="By">
            <bdi>{shown.made_by_name}</bdi>
          </Fact>
        ) : null}
        {shown.sales_work_item_id ? (
          <Fact label="From">
            <Link
              to="/quotes/$workId"
              params={{ workId: shown.sales_work_item_id }}
              className={buttonVariants({
                variant: "link",
                size: "text-link",
                className: "justify-start",
              })}
            >
              Approved quote
            </Link>
          </Fact>
        ) : null}
      </dl>
    </section>
  )

  const details = (
    <div className="flex flex-col gap-6">
      {facts}
      <InvoiceDetails
        documentId={document.id}
        row={undefined}
        correction={correction}
        hideEmpty
      />
      <SaveBar documentId={document.id} correction={correction} shown={shown} />
    </div>
  )
  const activity = (
    <PanelActivity
      document={shown}
      reversed={cancelled}
      panel={panel}
      timeline="dots"
    />
  )
  const canvas = <InvoicePreview document={shown} row={undefined} canvas />

  return (
    <>
      <DocumentCanvasPage
        section="Invoices"
        sectionHref="/invoices"
        number={shown.doc_number}
        status={status}
        amount={total ? formatMoney(total) : null}
        onClose={goBack}
        step={step}
        notice={<StaleRecordAlert query={query} noun="invoice" />}
        actions={
          <>
            {gates.canShare ? (
              <Button
                type="button"
                variant="outline"
                size="header-action"
                aria-haspopup="dialog"
                onClick={() => panel.update({ dialog: "share" })}
              >
                <HugeiconsIcon
                  icon={Link01Icon}
                  aria-hidden="true"
                  data-icon="inline-start"
                />
                Share link
              </Button>
            ) : null}
            {printable && !print.settings.isPending ? (
              <InvoicePrint
                key={`${printable.id}:${printable.render_document_sha256 ?? ""}`}
                trigger="header"
                document={printable}
                partyName={
                  printable.render_document?.customer?.name ?? undefined
                }
                shopName={print.settings.data?.shop_name || undefined}
                defaults={print.defaults}
                preferenceScope={print.preferenceScope}
                pdf={{
                  canExport:
                    user?.capabilities?.includes("document_export") ?? false,
                  onReload: () => query.refetch({ throwOnError: true }),
                }}
              />
            ) : null}
            {moreMenu}
          </>
        }
        phoneActions={moreMenu}
        canvas={canvas}
        panelLabel="Invoice details"
        panel={
          <div className="flex flex-col gap-6 p-4">
            {amountBlock}
            <Separator />
            {details}
            <Separator />
            {activity}
          </div>
        }
        phoneSummary={
          <PhoneSummary
            amount={amountSummary(true)}
            line={[customer, issued].filter(Boolean).join(" · ")}
            panel={panel}
            canPay={gates.canPay}
            canRemind={gates.canRemind}
            canShare={gates.canShare}
          />
        }
        phoneTabs={[
          { value: "details", label: "Details", content: details },
          { value: "activity", label: "Activity", content: activity },
        ]}
      />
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

/** Save changes and Cancel, once the owner has changed one of the open fields. */
function SaveBar({
  documentId,
  correction,
  shown,
}: {
  documentId: string
  correction: Correction
  shown: DocumentView
}) {
  if (!correctionChanged(correction, shown)) return null
  return (
    <InvoiceFooter
      documentId={documentId}
      row={undefined}
      correction={correction}
    />
  )
}

/** Phones: status, the amount, who and when, then the one-tap actions. */
function PhoneSummary({
  amount,
  line,
  panel,
  canPay,
  canRemind,
  canShare,
}: {
  amount: ReactNode
  line: string
  panel: PanelUiControl
  canPay: boolean
  canRemind: boolean
  canShare: boolean
}) {
  return (
    <>
      {amount}
      {line ? <p className="text-sm text-muted-foreground">{line}</p> : null}
      {canPay || canRemind || canShare ? (
        <div className="flex gap-2">
          {canPay ? (
            <Button
              type="button"
              className="flex-1"
              aria-haspopup="dialog"
              onClick={() => panel.update({ dialog: "payment" })}
            >
              <HugeiconsIcon
                icon={MoneyReceive01Icon}
                aria-hidden="true"
                data-icon="inline-start"
              />
              Take payment
            </Button>
          ) : null}
          {canRemind ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Send reminder"
              aria-haspopup="dialog"
              onClick={() => panel.update({ dialog: "remind" })}
            >
              <HugeiconsIcon icon={Notification01Icon} aria-hidden="true" />
            </Button>
          ) : null}
          {canShare ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Share link"
              aria-haspopup="dialog"
              onClick={() => panel.update({ dialog: "share" })}
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
