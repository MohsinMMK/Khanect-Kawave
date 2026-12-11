import { lazy, Suspense, useState } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Invoice01Icon,
  PrinterIcon,
  QrCodeIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"

import {
  ChoiceList,
  ChoiceRow,
  ChoiceRowContent,
  choiceRowClassName,
} from "@/components/choice-list"
import { IconTile } from "@/components/icon-tile"
import { AmountFigure } from "@/components/money-text"
import { RecordPanel } from "@/components/ui/record-panel"
import { orderServiceText } from "@/features/documents/invoice-labels"
import { shareLinkReason } from "@/features/invoices/invoice-actions"
import { usePrintSetup } from "@/features/invoices/invoice-panel-model"
import { useAuth } from "@/lib/auth"
import { formatMoney, moneyPositive } from "@/lib/money"
import type { DocumentView } from "@/lib/types"

import { CheckoutQuestion } from "./checkout-question"

const InvoicePrint = lazy(() =>
  import("@/features/documents/invoice-print").then((module) => ({
    default: module.InvoicePrint,
  }))
)
const ShareLinkDialog = lazy(() =>
  import("@/features/invoices/share-link-dialog").then((module) => ({
    default: module.ShareLinkDialog,
  }))
)

function RowIcon({ icon }: { icon: typeof PrinterIcon }) {
  return (
    <IconTile size="sm">
      <HugeiconsIcon icon={icon} size={18} aria-hidden="true" />
    </IconTile>
  )
}

/** Step 4: the sale is saved. The change to give, then the receipt. */
export function CheckoutDoneStep({
  sale,
  customerName,
  changeDue,
}: {
  sale: DocumentView
  customerName: string | undefined
  changeDue: string
}) {
  const { user } = useAuth()
  const print = usePrintSetup()
  const [codeOpen, setCodeOpen] = useState(false)
  const service = sale.render_document?.service
  const printable =
    sale.doc_type === "sale" &&
    Array.isArray(sale.lines) &&
    Array.isArray(sale.settlements)
  const canShare =
    shareLinkReason(sale, {
      role: user?.role ?? null,
      capabilities: user?.capabilities,
      reversed: Boolean(sale.reversed),
    }) === null
  return (
    <>
      <div className="flex flex-col items-center gap-3 pt-2 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-success/15 text-success">
          <HugeiconsIcon icon={Tick02Icon} size={28} aria-hidden="true" />
        </span>
        <div className="flex flex-col gap-1">
          <CheckoutQuestion>Sale complete</CheckoutQuestion>
          <p className="text-sm text-muted-foreground">
            <bdi dir="ltr">{sale.doc_number}</bdi> is saved
          </p>
        </div>
      </div>
      {moneyPositive(changeDue) ? (
        <RecordPanel
          role="status"
          aria-atomic="true"
          variant="muted"
          padding="roomy"
          spacing="xs"
          render={<p />}
          className="flex flex-col items-center text-center"
        >
          <span className="text-sm text-muted-foreground">Change to give </span>
          <bdi dir="ltr">
            <AmountFigure className="text-success">
              {formatMoney(changeDue)}
            </AmountFigure>
          </bdi>
        </RecordPanel>
      ) : null}
      {/* Café orders are called out by the number the server gave (0120). */}
      {service ? (
        <RecordPanel
          variant="muted"
          padding="roomy"
          spacing="xs"
          render={<p />}
          className="flex flex-col items-center text-center"
        >
          <span className="text-sm text-muted-foreground">Order </span>
          <AmountFigure>{service.order_number}</AmountFigure>
          <span className="text-sm text-muted-foreground">
            {orderServiceText(service)}
          </span>
        </RecordPanel>
      ) : null}
      <ChoiceList label="Receipt">
        {printable && !print.settings.isPending ? (
          <li>
            <Suspense
              fallback={
                <ChoiceRow
                  leading={<RowIcon icon={PrinterIcon} />}
                  label="Print receipt"
                  trailing="chevron"
                  disabled
                />
              }
            >
              <InvoicePrint
                key={`${sale.id}:${sale.render_document_sha256 ?? ""}`}
                document={sale}
                partyName={customerName}
                shopName={print.settings.data?.shop_name}
                defaults={print.defaults}
                preferenceScope={print.preferenceScope}
                trigger={
                  <ChoiceRow
                    leading={<RowIcon icon={PrinterIcon} />}
                    label="Print receipt"
                    trailing="chevron"
                  />
                }
              />
            </Suspense>
          </li>
        ) : null}
        {canShare ? (
          <li>
            <ChoiceRow
              leading={<RowIcon icon={QrCodeIcon} />}
              label="Show QR code"
              hint="The customer scans it to keep the receipt"
              trailing="chevron"
              onClick={() => setCodeOpen(true)}
            />
          </li>
        ) : null}
        <li>
          <Link
            to="/documents/$documentId"
            params={{ documentId: sale.id }}
            className={choiceRowClassName}
          >
            <ChoiceRowContent
              leading={<RowIcon icon={Invoice01Icon} />}
              label="See the invoice"
              trailing="chevron"
            />
          </Link>
        </li>
      </ChoiceList>
      {canShare && codeOpen ? (
        <Suspense fallback={null}>
          <ShareLinkDialog
            document={sale}
            open={codeOpen}
            via="code"
            onOpenChange={setCodeOpen}
          />
        </Suspense>
      ) : null}
    </>
  )
}
