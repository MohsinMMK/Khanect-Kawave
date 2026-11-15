import { useMemo, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  File01Icon,
  Invoice01Icon,
  MoneyReceive01Icon,
  MoneySend01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { buttonVariants } from "@/components/ui/button"
import { DatabasePageBody } from "@/components/ui/database"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchPayment, type PaymentRegisterRow } from "@/lib/api-registers"
import { isNotFound } from "@/lib/http"
import { formatPostedOn } from "@/lib/posted-on"
import { businessQueryKey } from "@/lib/session-runtime"
import { staffLabel } from "@/lib/staff-labels"

import { MoneyRecordMenu } from "./money-record-menu"
import {
  defaultPaymentViews,
  isCustomerPayment,
  partyText,
  paymentColumns,
  paymentKindLabel,
  CASHIER_PAYMENT_VIEWS_STORAGE_KEY,
  PAYMENT_VIEWS_STORAGE_KEY,
} from "./payment-database"
import { settlementText } from "./money-words"

type PaymentAction = "document" | "party"

/** The header's one-tap actions, in chip and + Action picker order. */
const PAYMENT_ACTIONS: readonly {
  value: PaymentAction
  label: string
  description: string
  icon: IconSvgElement
}[] = [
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

const LINK_CLASS = buttonVariants({ variant: "link", size: "text-link" })

function paymentIcon(row: PaymentRegisterRow) {
  return row.direction === "out" ? MoneySend01Icon : MoneyReceive01Icon
}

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
 * One saved payment over the register (`payment=<id>`), in the shared
 * database peek (DESIGN.md "Database views"). The register row shows at
 * once; a payment opened from a link loads from its detail route. With
 * `presentation="page"` (the viewer chose Full page) the payment fills the
 * page in place of the register: its page on the left, the documents it
 * paid on the right. A saved payment never changes here; its ⋯ menu opens
 * its document and the customer or supplier.
 */
export function PaymentSheet({
  paymentId,
  row,
  onClose,
  sheetLayout,
  customerOnly,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  paymentId: string | undefined
  /** The register row, when the payment was opened from the list. */
  row: PaymentRegisterRow | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout: SheetLayoutChoice
  /** Cashiers keep their own saved views. */
  customerOnly: boolean
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the payment when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (paymentId: string) => void
}) {
  const page = presentation === "page"
  const rowShown = row && row.id === paymentId ? row : undefined
  const detail = useQuery({
    queryKey: businessQueryKey(["documents", "payment", paymentId ?? ""]),
    queryFn: ({ signal }) => fetchPayment(paymentId!, signal),
    // A closing peek keeps its last payment on screen without asking again.
    enabled: Boolean(paymentId) && !rowShown,
  })
  const shown: PaymentRegisterRow | undefined = rowShown ?? detail.data
  const exit = useDatabasePeekExit(Boolean(paymentId) && !page)

  // A payment the shop does not have cannot appear by trying again.
  const loading =
    !shown && isNotFound(detail.error) ? (
      <ErrorAlert
        error={detail.error}
        title="Payment not found"
        recovery="This payment could not be found. Search for it in Cash & payments."
      />
    ) : (
      <QueryGate
        isPending={!shown && detail.isPending}
        error={shown ? null : detail.error}
        onRetry={() => void detail.refetch()}
        isRetrying={detail.isFetching}
        errorTitle="Could not load payment"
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
        headerActions={
          shown ? (
            <PaymentActionsMenu
              place="page"
              row={shown}
              layout="page"
              showLayout={sheetLayout.showMenu}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          shown ? (
            <PaymentSections key={shown.id} row={shown} layout="page" />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {shown ? (
            <>
              {/* The page title names the payment; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{shown.doc_number}</bdi>
              </h1>
              <PaymentPeekPage
                key={shown.id}
                row={shown}
                customerOnly={customerOnly}
                chipRows
              />
            </>
          ) : (
            loading
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !paymentId) return null
  return (
    <DatabasePeek
      label={`${shown?.doc_number ?? "Payment"}, payment page`}
      noun="payment"
      ids={ids}
      currentId={paymentId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        shown ? (
          <PaymentActionsMenu
            place="peek"
            row={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
    >
      {shown ? (
        <PaymentPeekPage
          key={shown.id}
          row={shown}
          customerOnly={customerOnly}
          sections={<PaymentSections row={shown} layout="sheet" />}
        />
      ) : (
        loading
      )}
    </DatabasePeek>
  )
}

/**
 * The payment's page, like a Notion database page: its icon and number,
 * the one-tap actions, the register's columns as properties, then the
 * sections. The side peek shows it whole; the full page shows it in its
 * left column and the sections on the right.
 */
function PaymentPeekPage({
  row,
  customerOnly,
  sections,
  chipRows = false,
}: {
  row: PaymentRegisterRow
  customerOnly: boolean
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
  /** Two rows of chips (the full page's left column). */
  chipRows?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* A saved payment's number is set when it is saved. */}
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={paymentIcon(row)} aria-hidden="true" />
            </IconTile>
          }
          value={row.doc_number}
          label="Payment number"
        />
        <div className="ps-6">
          <PaymentActionChips row={row} rows={chipRows} />
        </div>
        <PaymentProperties row={row} customerOnly={customerOnly} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Payments register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows.
 */
function PaymentProperties({
  row,
  customerOnly,
}: {
  row: PaymentRegisterRow
  customerOnly: boolean
}) {
  const defaults = useMemo(
    () => defaultPaymentViews(customerOnly),
    [customerOnly]
  )
  const views = useDatabaseViews(
    customerOnly
      ? CASHIER_PAYMENT_VIEWS_STORAGE_KEY
      : PAYMENT_VIEWS_STORAGE_KEY,
    defaults,
    "status"
  )
  const columns = useMemo(() => paymentColumns(customerOnly), [customerOnly])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Payment properties"
      idPrefix={`payment-${row.id}`}
    />
  )
}

/** The one-tap links: the document and the customer or supplier. */
function PaymentActionChips({
  row,
  rows = false,
}: {
  row: PaymentRegisterRow
  rows?: boolean
}) {
  const customer = isCustomerPayment(row.doc_type)
  return (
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
            params={{ documentId: row.id }}
            className={ACTION_CHIP_CLASS}
            aria-label="Open payment document"
          >
            <ActionChipLabel icon={File01Icon} label="Document" />
          </Link>
        ) : row.party_id ? (
          <PartyLink row={row} className={ACTION_CHIP_CLASS}>
            <ActionChipLabel
              icon={UserCircleIcon}
              label={customer ? "Customer" : "Supplier"}
            />
          </PartyLink>
        ) : null
      }
    />
  )
}

function PaymentActionsMenu({
  row,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  row: PaymentRegisterRow
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  place: "peek" | "page"
}) {
  const partyWord = isCustomerPayment(row.doc_type) ? "customer" : "supplier"
  return (
    <MoneyRecordMenu
      label={`More for ${row.doc_number}`}
      href={`/money?payment=${encodeURIComponent(row.id)}`}
      day={row.transaction_date}
      layout={layout}
      showLayout={showLayout}
      onLayoutChange={onLayoutChange}
      place={place}
    >
      <DropdownMenuItem
        render={
          <Link to="/documents/$documentId" params={{ documentId: row.id }} />
        }
      >
        <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
        Open payment document
      </DropdownMenuItem>
      {row.party_id ? (
        <DropdownMenuItem
          render={
            isCustomerPayment(row.doc_type) ? (
              <Link to="/customers" search={{ customer: row.party_id }} />
            ) : (
              <Link to="/suppliers" search={{ supplier: row.party_id }} />
            )
          }
        >
          <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
          {`Open ${partyWord}`}
        </DropdownMenuItem>
      ) : null}
    </MoneyRecordMenu>
  )
}

/**
 * The payment's section tabs: the documents it paid and who saved it. The
 * full page shows them beside its page.
 */
function PaymentSections({
  row,
  layout,
}: {
  row: PaymentRegisterRow
  layout: "sheet" | "page"
}) {
  const [section, setSection] = useState("paid-for")
  const list = (
    <TabsList variant="scroll" aria-label="Payment sections">
      <TabsTrigger value="paid-for">
        <HugeiconsIcon icon={Invoice01Icon} aria-hidden="true" />
        Paid for
      </TabsTrigger>
    </TabsList>
  )
  return (
    <Tabs value={section} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent
          value="paid-for"
          className={layout === "page" ? "mt-0" : "mt-2"}
        >
          <RecordSections>
            <PaymentDocuments row={row} />
            <PaymentSaved row={row} />
          </RecordSections>
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
  )
}

/** What the payment was set against. */
function PaymentDocuments({ row }: { row: PaymentRegisterRow }) {
  return (
    <RecordSection title="Paid for">
      {row.applied_to.length ? (
        row.applied_to.map((applied) => (
          <RecordRow
            key={applied.document_id}
            label={staffLabel(applied.doc_type)}
          >
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <Link
                to="/documents/$documentId"
                params={{ documentId: applied.document_id }}
                className={LINK_CLASS}
                aria-label={`Open ${applied.doc_number}`}
              >
                <bdi>{applied.doc_number}</bdi>
              </Link>
              <MoneyText value={applied.amount} />
            </span>
          </RecordRow>
        ))
      ) : (
        <RecordRow label="Documents">
          <NotAdded>Not set against a document</NotAdded>
        </RecordRow>
      )}
    </RecordSection>
  )
}

/** How it was paid, the person and when it was saved. */
function PaymentSaved({ row }: { row: PaymentRegisterRow }) {
  return (
    <RecordSection title="Saved">
      <RecordRow label="Type">
        {`${paymentKindLabel(row.doc_type)} · ${
          row.direction === "in" ? "Money in" : "Money out"
        }`}
      </RecordRow>
      <RecordRow label="Customer or supplier">
        {row.party_id ? (
          <PartyLink row={row} className={LINK_CLASS}>
            <bdi>{partyText(row)}</bdi>
          </PartyLink>
        ) : (
          <NotAdded />
        )}
      </RecordRow>
      <RecordRow label="Paid by">
        {row.settlements.length ? (
          row.settlements.map(settlementText).join("\n")
        ) : (
          <NotAdded>Nothing paid</NotAdded>
        )}
      </RecordRow>
      <RecordRow label="Saved by">
        {[row.staff_name, formatPostedOn(row.posted_at)]
          .filter((part) => part && part !== "—")
          .join(" · ") || <NotAdded>Unavailable</NotAdded>}
      </RecordRow>
    </RecordSection>
  )
}
