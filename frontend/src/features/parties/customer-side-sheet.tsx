import {
  useCallback,
  useContext,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  FileDollarIcon,
  Files01Icon,
  Invoice01Icon,
  ShoppingCart01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { useCustomProperties } from "@/components/database/database-custom-properties"
import {
  DatabasePeekOver,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { InlineField } from "@/components/inline-field"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { RecordSection, RecordSections } from "@/components/record-profile"
import {
  ACTION_CHIP_CLASS,
  DRAWER_ONLY_LAYOUT,
} from "@/components/record-sheet-model"
import {
  ActionChipLabel,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import { TabsTrigger } from "@/components/ui/tabs"
import { InvoicePeek } from "@/features/invoices/invoice-peek"
import { formatBusinessDate } from "@/lib/qatar"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { QuotePeek } from "@/features/quotes/quote-peek"
import { newQuoteLink } from "@/features/quotes/quote-links"
import { useRegisterRow } from "@/features/sales-documents/use-register-row"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { fetchCustomerGroups, fetchCustomerRegister } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type {
  CustomerRegisterRow,
  DocumentSummary,
  Party,
  PartyActivityPage,
  SalesWorkSummary,
} from "@/lib/types"
import {
  CUSTOMER_VIEWS_STORAGE_KEY,
  DEFAULT_CUSTOMER_VIEWS,
  customerColumns,
} from "./customer-database"
import { CustomerDocuments } from "./customer-documents"
import { MAX_PAYMENT_TERMS_DAYS, parseTermsDays } from "@/lib/payment-terms"
import { PartyNotes } from "./customer-notes"
import { usePartyDetailFields } from "./party-detail-fields"
import { PartySideSheet } from "./party-record"
import type { PartyFieldEdit } from "./party-request"
import { PartyActionChips } from "./party-sheet-fields"
import {
  PARTY_CONTACT_ACTIONS,
  savePartyField,
  termsLabel,
  usePartyFieldSave,
  type PartyContactAction,
} from "./party-sheet-model"
import {
  PartyAccountTab,
  PartyAccountTabTrigger,
  PartyNotesTabTrigger,
  PartySectionPanel,
  PartySectionTabs,
} from "./party-section-tabs"

type CustomerAction = "sale" | "invoice" | "quote" | PartyContactAction

/** The header's one-tap actions, in chip and + Action picker order. */
const CUSTOMER_ACTIONS: readonly RecordActionDefinition<CustomerAction>[] = [
  {
    value: "sale",
    label: "Sale",
    description: "Start a sale for them at the till",
    icon: ShoppingCart01Icon,
  },
  {
    value: "invoice",
    label: "Invoice",
    description: "Write a new invoice",
    icon: Invoice01Icon,
  },
  {
    value: "quote",
    label: "Quote",
    description: "Write a new quote",
    icon: FileDollarIcon,
  },
  ...PARTY_CONTACT_ACTIONS,
]

/** The rows of one cached page of the customer's documents. */
function partyActivityRows(
  page: PartyActivityPage
): readonly DocumentSummary[] {
  return page.rows
}

/** A document opened over the sheet, so the customer stays where it was. */
type OpenDocument =
  | { kind: "invoice"; row: DocumentSummary }
  | { kind: "quote"; row: SalesWorkSummary }

/**
 * Customer page in the side peek beside the register (`customer=<id>`,
 * `PartySideSheet`): the one-tap actions (sell, invoice, quote, call,
 * WhatsApp, email) under the name, the register's columns as properties,
 * then the Notes, Documents, Balance and Account tabs. Every property is
 * edited in place with a click. With `adding` and no customer yet, a sheet
 * holds the add form.
 */
export function CustomerSideSheet({
  row,
  ...props
}: Omit<
  ComponentProps<typeof PartySideSheet>,
  "kind" | "row" | "chips" | "properties" | "sections"
> & {
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: CustomerRegisterRow | undefined
}) {
  return (
    <PartySideSheet
      {...props}
      kind="customer"
      row={row}
      chips={(party) => <CustomerActionChips party={party} rows />}
      properties={(party) => <CustomerProperties party={party} row={row} />}
      sections={(party) => (
        <CustomerSections
          key={party.id}
          party={party}
          row={row}
          layout="peek"
        />
      )}
    />
  )
}

/**
 * The register figures for one customer: what is owed, overdue and when
 * last seen. The opened row shows at once; the fetch keeps it current. The
 * properties and the Balance tab share this one query.
 */
function useCustomerFigures(
  party: Party,
  row: CustomerRegisterRow | undefined
) {
  return useQuery({
    queryKey: keys.customerRegister(
      JSON.stringify({ id: party.id, active: party.is_active })
    ),
    queryFn: ({ signal }) =>
      fetchCustomerRegister(
        {
          id: party.id,
          status: party.is_active ? "active" : "archived",
          limit: 1,
        },
        signal
      ),
    placeholderData: row
      ? { rows: [row], has_more: false, total: 1 }
      : undefined,
    enabled: party.is_customer,
  })
}

const customerId = (row: CustomerRegisterRow) => row.id
const customerActive = (row: CustomerRegisterRow) => row.is_active

/** Columns the server works out; they wait for the customer's figures. */
const FIGURE_COLUMNS = new Set(["balance", "owed", "overdue", "activity"])

/**
 * The Customers register's columns as the peek's properties
 * (`DatabaseProperties`), in the open view's order and names: hiding,
 * renaming or moving one here changes the table too.
 */
export function CustomerProperties({
  party,
  row,
}: {
  party: Party
  /** The register row, when the peek was opened from one. */
  row?: CustomerRegisterRow
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const queryClient = useQueryClient()
  const views = useDatabaseViews(
    CUSTOMER_VIEWS_STORAGE_KEY,
    DEFAULT_CUSTOMER_VIEWS,
    "balance"
  )
  const groups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books,
  })
  const ownGroup = party.customer_group_id
  const groupOptions = useMemo(
    () =>
      books
        ? (groups.data ?? [])
            .filter((group) => group.is_active || group.id === ownGroup)
            .map((group) => ({ value: group.id, label: group.name }))
        : null,
    [books, groups.data, ownGroup]
  )
  const save = useCallback(
    (target: CustomerRegisterRow, edit: PartyFieldEdit) =>
      savePartyField(queryClient, target, edit, "customer"),
    [queryClient]
  )
  const builtIn = useMemo(
    () => customerColumns({ canEdit, groupOptions, save }),
    [canEdit, groupOptions, save]
  )
  const custom = useCustomProperties({
    kind: "customer",
    noun: "customers",
    columns: builtIn,
    rowId: customerId,
    canWrite: canEdit,
    editable: customerActive,
  })
  const columns = custom.columns
  const figures = useCustomerFigures(party, row).data?.rows[0]
  // The fetched customer is the newest; the figures add the money. Until
  // they load, the money properties wait rather than read as nothing owed.
  const shown: CustomerRegisterRow = figures
    ? { ...figures, ...party }
    : {
        ...party,
        owed: "0",
        overdue_amount: "0",
        balance: "settled",
        last_activity_on: null,
      }
  return (
    <>
      <DatabaseProperties
        row={shown}
        columns={
          figures
            ? columns
            : columns.filter((column) => !FIGURE_COLUMNS.has(column.id))
        }
        views={views}
        label="Customer properties"
        idPrefix={`customer-${party.id}`}
        addNew={custom.addNew}
      />
    </>
  )
}

/**
 * The customer's section tabs (`PartySectionTabs`) and the documents opened
 * from them.
 */
export function CustomerSections({
  party,
  row,
  layout,
}: {
  party: Party
  /** The register row, when the sheet was opened from one. */
  row?: CustomerRegisterRow
  /** Under the peek's properties, or beside them on the full page. */
  layout: "peek" | "page"
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const [openDocument, setOpenDocument] = useState<OpenDocument | null>(null)
  // The opened invoice's latest row from the Documents pages, so a payment
  // taken in the peek shows once the posting refresh reloads them; the
  // copy taken on click stands in until then.
  const openInvoiceId =
    openDocument?.kind === "invoice" ? openDocument.row.id : undefined
  const liveInvoiceRow = useRegisterRow(
    keys.partyDocumentPages(party.id),
    openInvoiceId,
    partyActivityRows
  )
  const summary = useCustomerFigures(party, row)
  const figures = summary.data?.rows[0]
  const tabs = (
    <PartySectionTabs
      layout={layout}
      label="Customer sections"
      details={
        <div className="flex min-w-0 flex-col gap-4">
          <CustomerDetails party={party} canEdit={canEdit} />
        </div>
      }
      tabs={
        <>
          <PartyNotesTabTrigger partyId={party.id} />
          <TabsTrigger value="documents">
            <HugeiconsIcon icon={Files01Icon} aria-hidden="true" />
            Documents
          </TabsTrigger>
          <TabsTrigger value="balance">
            <HugeiconsIcon icon={Wallet01Icon} aria-hidden="true" />
            Balance
          </TabsTrigger>
          <PartyAccountTabTrigger />
        </>
      }
      panels={
        <>
          <PartySectionPanel value="notes">
            <PartyNotes party={party} />
          </PartySectionPanel>
          <PartySectionPanel value="documents">
            <CustomerDocuments
              partyId={party.id}
              onOpenInvoice={(document) =>
                setOpenDocument({ kind: "invoice", row: document })
              }
              onOpenQuote={(work) =>
                setOpenDocument({ kind: "quote", row: work })
              }
            />
          </PartySectionPanel>
          <PartySectionPanel value="balance">
            <CustomerBalance
              party={party}
              figures={figures}
              pending={summary.isPending && party.is_customer}
              summaryError={figures ? null : summary.error}
              onRetrySummary={() => void summary.refetch()}
              retryingSummary={summary.isFetching}
              books={books}
              canEdit={canEdit}
            />
          </PartySectionPanel>
          <PartyAccountTab party={party} books={books} />
        </>
      }
    />
  )

  return (
    <>
      {tabs}
      {/* Documents open over the customer, so closing one comes back here. */}
      <DatabasePeekOver open={openDocument !== null}>
        <InvoicePeek
          documentId={
            openDocument?.kind === "invoice" ? openDocument.row.id : undefined
          }
          row={
            openDocument?.kind === "invoice"
              ? (liveInvoiceRow ?? openDocument.row)
              : undefined
          }
          onStartReturn={null}
          sheetLayout={DRAWER_ONLY_LAYOUT}
          onClose={() => setOpenDocument(null)}
        />
        <QuotePeek
          workId={
            openDocument?.kind === "quote" ? openDocument.row.id : undefined
          }
          row={openDocument?.kind === "quote" ? openDocument.row : undefined}
          sheetLayout={DRAWER_ONLY_LAYOUT}
          onClose={() => setOpenDocument(null)}
        />
      </DatabasePeekOver>
    </>
  )
}

/**
 * The header's second row: one-tap actions as chips, like the Customers
 * page's views, with + Action to choose which show (kept in this browser).
 * An action the customer cannot take (no mobile for Call, archived for Sale)
 * leaves its chip out.
 */
export function CustomerActionChips({
  party,
  rows = false,
}: {
  party: Party
  /** Two rows of chips (the full page's left column). */
  rows?: boolean
}) {
  const newSale = useContext(NewSaleContext)
  const sellTo = party.is_customer && party.is_active

  function chip(action: CustomerAction): ReactNode {
    switch (action) {
      case "sale":
        return sellTo && newSale ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`New sale for ${party.display_name}`}
            onClick={() => newSale.sellTo(party.id)}
          >
            <ActionChipLabel icon={ShoppingCart01Icon} label="Sale" />
          </Button>
        ) : null
      case "invoice":
        return sellTo ? (
          <Link
            {...newInvoiceLink(party.id)}
            aria-label={`New invoice for ${party.display_name}`}
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={Invoice01Icon} label="Invoice" />
          </Link>
        ) : null
      case "quote":
        return sellTo ? (
          <Link
            {...newQuoteLink(party.id)}
            aria-label={`New quote for ${party.display_name}`}
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={FileDollarIcon} label="Quote" />
          </Link>
        ) : null
      default:
        return null
    }
  }

  return (
    <PartyActionChips
      party={party}
      label="Customer actions"
      actions={CUSTOMER_ACTIONS}
      storageKey="kawave.customers.sheet-actions"
      rows={rows}
      chip={chip}
    />
  )
}

/**
 * Who the customer is and how to reach them, each detail edited in place. A
 * person keeps to the basics (name, mobile, email, about); a company adds
 * its legal name, location and the contact person staff deal with.
 */
export function CustomerDetails({
  party,
  canEdit,
}: {
  party: Party
  canEdit: boolean
}) {
  const fields = usePartyDetailFields(party, canEdit, "customer")
  return (
    <RecordSections>
      {fields.company ? (
        <RecordSection title="Company">
          {fields.name}
          {fields.type}
          {fields.legalName}
          {fields.mobiles}
          {fields.emails}
          {fields.location}
          {fields.address}
          {fields.about}
          {fields.role}
          {fields.status}
        </RecordSection>
      ) : (
        <RecordSection title="Contact">
          {fields.name}
          {fields.type}
          {fields.mobiles}
          {fields.emails}
          {fields.about}
          {fields.location}
          {fields.address}
          {fields.legalName}
          {fields.role}
          {fields.status}
        </RecordSection>
      )}
      {fields.showContactPerson ? (
        <RecordSection title="Contact person">
          {fields.contactPerson}
        </RecordSection>
      ) : null}
    </RecordSections>
  )
}

function Metric({
  label,
  children,
  hint,
}: {
  label: string
  children: ReactNode
  hint?: ReactNode
}) {
  return (
    <RecordPanel
      variant="muted"
      padding="sm"
      spacing="xs"
      className="flex flex-col"
    >
      <dt className="text-xs text-foreground/70">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{children}</dd>
      {hint ? <dd className="text-xs text-foreground/70">{hint}</dd> : null}
    </RecordPanel>
  )
}

function CustomerBalance({
  party,
  figures,
  pending,
  summaryError,
  onRetrySummary,
  retryingSummary,
  books,
  canEdit,
}: {
  party: Party
  figures: CustomerRegisterRow | undefined
  pending: boolean
  /** The register figures failed to load and none are shown yet. */
  summaryError: unknown
  onRetrySummary: () => void
  retryingSummary: boolean
  books: boolean
  canEdit: boolean
}) {
  const money = (value: string | undefined) =>
    pending ? "…" : value === undefined ? "—" : <MoneyText value={value} />
  const limit = party.effective_customer_credit_limit
  // A failed fetch must not read as "nothing owed": the money figures give
  // way to the error and its retry.
  const summaryFailed = Boolean(summaryError)
  return (
    <RecordSections>
      {summaryFailed ? (
        <ErrorAlert
          error={summaryError}
          title="Balance not loaded"
          recovery="What this customer owes could not be loaded. Check the connection and try again."
          onRetry={onRetrySummary}
          isRetrying={retryingSummary}
        />
      ) : null}
      <dl className="grid grid-cols-2 gap-2">
        {summaryFailed ? null : (
          <>
            <Metric label="Still owed">{money(figures?.owed)}</Metric>
            <Metric label="Overdue">{money(figures?.overdue_amount)}</Metric>
            <Metric label="Last activity">
              {pending
                ? "…"
                : figures?.last_activity_on
                  ? formatBusinessDate(figures.last_activity_on)
                  : "None yet"}
            </Metric>
          </>
        )}
        {books ? (
          <Metric
            label="Credit limit"
            hint={
              party.customer_credit_limit
                ? "Set for this customer"
                : limit
                  ? "From the customer group"
                  : undefined
            }
          >
            {limit ? <MoneyText value={limit} /> : "No limit"}
          </Metric>
        ) : null}
      </dl>
      <CustomerTerms party={party} books={books} canEdit={canEdit} />
    </RecordSections>
  )
}

/**
 * Pricing group and payment terms. The owner and accountant change them in
 * place; others see them as text.
 */
function CustomerTerms({
  party,
  books,
  canEdit,
}: {
  party: Party
  books: boolean
  canEdit: boolean
}) {
  const saveField = usePartyFieldSave(party, "customer")
  const editable = books && canEdit
  const groups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: editable,
  })
  const groupOptions = [
    { value: "", label: "Default or base price" },
    ...(groups.data ?? [])
      .filter(
        (group) => group.is_active || group.id === party.customer_group_id
      )
      .map((group) => ({ value: group.id, label: group.name })),
  ]
  const ownTerms = party.customer_payment_terms_days
  return (
    <RecordSection title="Terms">
      {books ? (
        <InlineField
          label="Pricing"
          value={party.customer_group_id ?? ""}
          display={party.customer_group_name ?? undefined}
          placeholder="Default or base price"
          canEdit={editable && groups.isSuccess}
          editor={{ kind: "select", options: groupOptions }}
          onSave={(value) => saveField({ field: "customer_group_id", value })}
        />
      ) : null}
      <InlineField
        label="Payment terms"
        value={ownTerms === null ? "" : String(ownTerms)}
        display={termsLabel(party.effective_customer_payment_terms_days)}
        placeholder={`${party.effective_customer_payment_terms_days} (group default)`}
        canEdit={editable}
        editor={{ kind: "text", maxLength: 4, suffix: "days" }}
        validate={(value) =>
          parseTermsDays(value) === undefined
            ? `Enter whole days from 0 to ${MAX_PAYMENT_TERMS_DAYS}, or leave it blank for the group default.`
            : undefined
        }
        onSave={(value) =>
          saveField({
            field: "customer_payment_terms_days",
            value: parseTermsDays(value) ?? null,
          })
        }
      />
    </RecordSection>
  )
}
