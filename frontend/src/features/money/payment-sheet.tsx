import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  File01Icon,
  Invoice01Icon,
  Money03Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  Note01Icon,
  Tag01Icon,
  UserCircleIcon,
  UserIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { buttonVariants } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { fetchPayment, type PaymentRegisterRow } from "@/lib/api-registers"
import { formatPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"
import { staffLabel } from "@/lib/staff-labels"
import { settlementText } from "./register-state"
import { RecordStatusDot } from "./register-parts"
import {
  partyText,
  isCustomerPayment,
  paymentKindLabel,
} from "./payment-register"

type PaymentAction = "document" | "party"

const PAYMENT_ACTIONS: readonly RegisterViewDefinition<PaymentAction>[] = [
  {
    value: "document",
    label: "Document",
    description: "Open the saved payment document.",
    icon: File01Icon,
  },
  {
    value: "party",
    label: "Customer or supplier",
    description: "Open who paid or was paid.",
    icon: UserCircleIcon,
  },
]
const DEFAULT_PAYMENT_ACTIONS: readonly PaymentAction[] = ["document", "party"]
const ACTIONS_STORAGE_KEY = "kawave.payments.sheet-actions"
export const PAYMENT_LAYOUT_STORAGE_KEY = "kawave.payments.sheet-layout"

function PartyLink({
  row,
  className,
  children,
}: {
  row: PaymentRegisterRow
  className?: string
  children: ReactNode
}) {
  if (!row.party_id) return null
  return isCustomerPayment(row.doc_type) ? (
    <Link
      to="/customers"
      search={{ customer: row.party_id }}
      className={className}
    >
      {children}
    </Link>
  ) : (
    <Link
      to="/suppliers"
      search={{ supplier: row.party_id }}
      className={className}
    >
      {children}
    </Link>
  )
}

/**
 * One saved payment over the register (`payment=<id>`). The register row
 * shows at once; a payment opened from a link loads from its detail route.
 * With `presentation="page"` (the viewer chose Full page) the payment fills
 * the page in place of the register: chips and details on the left, the
 * documents it paid on the right.
 */
export function PaymentSheet({
  paymentId,
  row,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
}: {
  paymentId: string | undefined
  /** The register row, when the payment was opened from the list. */
  row: PaymentRegisterRow | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the payment when left out. */
  onBack?: () => void
}) {
  const detail = useQuery({
    queryKey: businessQueryKey(["documents", "payment", paymentId ?? ""]),
    queryFn: ({ signal }) => fetchPayment(paymentId!, signal),
    enabled: Boolean(paymentId) && !row,
  })
  const current = paymentId ? (row ?? detail.data) : undefined
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(current)
  if (current && current !== shown) setShown(current)
  const view = current ?? shown
  const customer = view ? isCustomerPayment(view.doc_type) : true
  const partyWord = customer ? "customer" : "supplier"
  const page = presentation === "page"
  const title = view ? `Payment ${view.doc_number}` : "Payment"
  const icon = view?.direction === "out" ? MoneySend01Icon : MoneyReceive01Icon
  const chips = (rows: boolean) =>
    view ? (
      <RecordActionChips
        label="Payment actions"
        actions={PAYMENT_ACTIONS}
        defaults={DEFAULT_PAYMENT_ACTIONS}
        storageKey={ACTIONS_STORAGE_KEY}
        words={ACTION_PICKER_WORDS}
        rows={rows}
        chip={(action) =>
          action === "document" ? (
            <Link
              to="/documents/$documentId"
              params={{ documentId: view.id }}
              className={ACTION_CHIP_CLASS}
              aria-label="Open payment document"
            >
              <ActionChipLabel icon={File01Icon} label="Document" />
            </Link>
          ) : view.party_id ? (
            <PartyLink row={view} className={ACTION_CHIP_CLASS}>
              <ActionChipLabel
                icon={UserCircleIcon}
                label={customer ? "Customer" : "Supplier"}
              />
            </PartyLink>
          ) : null
        }
      />
    ) : undefined
  const headerActions = view ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More payment actions">
        <DropdownMenuGroup>
          <DropdownMenuItem
            render={
              <Link
                to="/documents/$documentId"
                params={{ documentId: view.id }}
              />
            }
          >
            <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
            Open payment document
          </DropdownMenuItem>
          {view.party_id ? (
            <DropdownMenuItem
              render={
                customer ? (
                  <Link to="/customers" search={{ customer: view.party_id }} />
                ) : (
                  <Link to="/suppliers" search={{ supplier: view.party_id }} />
                )
              }
            >
              <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
              {`Open ${partyWord}`}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
      </SheetMoreMenu>
    </>
  ) : null
  const loading = (
    <QueryGate
      isPending={detail.isPending}
      error={detail.error}
      onRetry={() => void detail.refetch()}
      recovery="This payment could not be loaded. Check the connection and try again."
    >
      {null}
    </QueryGate>
  )

  if (page)
    return (
      <RecordPage
        label="Payment"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          view ? (
            <RecordPageSection icon={Invoice01Icon} label="Paid for">
              <RecordSections>
                <PaymentDocuments row={view} headed={false} />
              </RecordSections>
            </RecordPageSection>
          ) : undefined
        }
      >
        {view ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon icon={icon} aria-hidden="true" />
                </IconTile>
              }
              title={title}
              description={paymentKindLabel(view.doc_type)}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              <RecordSections>
                <PaymentSummary row={view} />
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{loading}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={Boolean(paymentId)}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon icon={icon} aria-hidden="true" className="size-5" />
        </IconTile>
      }
      description={view ? paymentKindLabel(view.doc_type) : undefined}
      headerRow={chips(false)}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      footer={null}
    >
      {view ? (
        <RecordSections>
          <PaymentSummary row={view} />
          <PaymentDocuments row={view} />
        </RecordSections>
      ) : (
        loading
      )}
    </FormSheet>
  )
}

function PaymentSummary({ row }: { row: PaymentRegisterRow }) {
  const customer = isCustomerPayment(row.doc_type)
  return (
    <RecordSection title="Details">
      <RecordRow icon={Calendar03Icon} label="Date">
        {formatBusinessDate(row.transaction_date)}
      </RecordRow>
      <RecordRow icon={Tag01Icon} label="Type">
        {`${paymentKindLabel(row.doc_type)} · ${
          row.direction === "in" ? "Money in" : "Money out"
        }`}
      </RecordRow>
      <RecordRow icon={UserIcon} label={customer ? "Customer" : "Supplier"}>
        {row.party_id ? (
          <PartyLink
            row={row}
            className={buttonVariants({
              variant: "link",
              size: "text-link",
            })}
          >
            <bdi>{partyText(row)}</bdi>
          </PartyLink>
        ) : (
          <NotAdded />
        )}
      </RecordRow>
      <RecordRow icon={Money03Icon} label="Amount">
        <MoneyText value={row.amount} />
      </RecordRow>
      <RecordRow icon={Wallet01Icon} label="Paid by">
        {row.settlements.length ? (
          row.settlements.map(settlementText).join("\n")
        ) : (
          <NotAdded>Nothing paid</NotAdded>
        )}
      </RecordRow>
      <RecordRow icon={Note01Icon} label="Note">
        {row.memo.trim() ? row.memo : <NotAdded />}
      </RecordRow>
      <RecordRow icon={UserCircleIcon} label="Saved by">
        {[row.staff_name, formatPostedOn(row.posted_at)]
          .filter((part) => part && part !== "—")
          .join(" · ") || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
      <RecordRow icon={CheckmarkCircle02Icon} label="Status">
        <RecordStatusDot status={row.status} />
      </RecordRow>
    </RecordSection>
  )
}

/**
 * What the payment was set against. The full page's "Paid for" tab already
 * names it, so there the rows go without their own heading.
 */
function PaymentDocuments({
  row,
  headed = true,
}: {
  row: PaymentRegisterRow
  headed?: boolean
}) {
  const rows = row.applied_to.length ? (
    row.applied_to.map((applied) => (
      <RecordRow
        key={applied.document_id}
        icon={Invoice01Icon}
        label={staffLabel(applied.doc_type)}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Link
            to="/documents/$documentId"
            params={{ documentId: applied.document_id }}
            className={buttonVariants({
              variant: "link",
              size: "text-link",
            })}
            aria-label={`Open ${applied.doc_number}`}
          >
            <bdi>{applied.doc_number}</bdi>
          </Link>
          <MoneyText value={applied.amount} />
        </span>
      </RecordRow>
    ))
  ) : (
    <RecordRow icon={Invoice01Icon} label="Documents">
      <NotAdded>Not set against a document</NotAdded>
    </RecordRow>
  )
  return headed ? (
    <RecordSection title="Paid for">{rows}</RecordSection>
  ) : (
    <dl className="@container text-sm">{rows}</dl>
  )
}
