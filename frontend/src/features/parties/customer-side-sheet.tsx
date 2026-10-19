import {
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Book02Icon,
  Calendar03Icon,
  FileDollarIcon,
  Files01Icon,
  Invoice01Icon,
  Note01Icon,
  ShoppingCart01Icon,
  Tag01Icon,
  UserCircleIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

import { InlineField } from "@/components/inline-field"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { RecordPageTabs } from "@/components/record-page"
import { RecordSection, RecordSections } from "@/components/record-profile"
import {
  ACTION_CHIP_CLASS,
  DRAWER_ONLY_LAYOUT,
} from "@/components/record-sheet-model"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { InvoiceSidePanel } from "@/features/invoices/invoice-side-panel"
import { formatBusinessDate, qatarToday } from "@/lib/qatar"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { QuoteSidePanel } from "@/features/quotes/quote-side-panel"
import { newQuoteLink } from "@/features/quotes/quote-links"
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
  SalesWorkSummary,
} from "@/lib/types"
import { CustomerDocuments } from "./customer-documents"
import { PartyNotes } from "./customer-notes"
import { usePartyDetailFields } from "./party-detail-fields"
import { followUpState, openFollowUps, usePartyNotes } from "./party-notes"
import { PartySideSheet } from "./party-record"
import { PartyActionChips } from "./party-sheet-fields"
import {
  PARTY_CONTACT_ACTIONS,
  parseTermsDays,
  termsLabel,
  usePartyFieldSave,
  type PartyContactAction,
} from "./party-sheet-model"
import { PartyAccount } from "./party-statement"

type CustomerSection = "details" | "notes" | "documents" | "balance" | "account"

type CustomerAction = "sale" | "invoice" | "quote" | PartyContactAction

/** The header's one-tap actions, in chip and + Action picker order. */
const CUSTOMER_ACTIONS: readonly RegisterViewDefinition<CustomerAction>[] = [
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

/** A document opened over the sheet, so the customer stays where it was. */
type OpenDocument =
  | { kind: "invoice"; row: DocumentSummary }
  | { kind: "quote"; row: SalesWorkSummary }

/**
 * Customer profile beside the register (`customer=<id>`), laid out like a
 * CRM contact (`PartySideSheet`): the one-tap actions (sell, invoice,
 * quote, call, WhatsApp, email) under the name, then the Details, Notes,
 * Documents, Balance and Account tabs. Every detail is edited in place with
 * a click. With `adding` and no customer yet, the same sheet holds the add
 * form.
 */
export function CustomerSideSheet({
  row,
  ...props
}: Omit<
  ComponentProps<typeof PartySideSheet>,
  "kind" | "row" | "chips" | "sections"
> & {
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: CustomerRegisterRow | undefined
}) {
  return (
    <PartySideSheet
      {...props}
      kind="customer"
      row={row}
      chips={(party) => <CustomerActionChips party={party} />}
      sections={(party) => (
        <CustomerSections
          key={party.id}
          party={party}
          row={row}
          layout="sheet"
        />
      )}
    />
  )
}

/**
 * The customer's section tabs and the documents opened from them. The sheet
 * starts on Details; the full page keeps details in its left column, so its
 * tabs start at Notes and sit in a band level with the Back band.
 */
export function CustomerSections({
  party,
  row,
  layout,
}: {
  party: Party
  /** The register row, when the sheet was opened from one. */
  row?: CustomerRegisterRow
  layout: "sheet" | "page"
}) {
  const fullPage = layout === "page"
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const [section, setSection] = useState<CustomerSection>("details")
  const [openDocument, setOpenDocument] = useState<OpenDocument | null>(null)
  // The register figures for this customer: what is owed, overdue and when
  // last seen. The opened row shows at once; the fetch keeps it current.
  const summary = useQuery({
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
  const figures = summary.data?.rows[0]
  const notes = usePartyNotes(party.id)
  const today = qatarToday()
  const due = openFollowUps(notes.data?.rows ?? []).filter((note) => {
    const state = followUpState(note, today)
    return state === "overdue" || state === "today"
  })
  const shownSection: CustomerSection =
    fullPage && section === "details" ? "notes" : section

  const content = fullPage ? "mt-0" : "mt-2"
  const list = (
    <TabsList variant="bar" aria-label="Customer sections">
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      <TabsTrigger value="notes">
        <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
        <span className="relative">
          Notes
          {/* A due or overdue follow-up: a red dot, read out with the tab. */}
          {due.length ? (
            <>
              <Badge variant="dot" className="absolute -end-2.5 top-0" />
              <span className="sr-only">, {due.length} due</span>
            </>
          ) : null}
        </span>
      </TabsTrigger>
      <TabsTrigger value="documents">
        <HugeiconsIcon icon={Files01Icon} aria-hidden="true" />
        Documents
      </TabsTrigger>
      <TabsTrigger value="balance">
        <HugeiconsIcon icon={Wallet01Icon} aria-hidden="true" />
        Balance
      </TabsTrigger>
      <TabsTrigger value="account">
        <HugeiconsIcon icon={Book02Icon} aria-hidden="true" />
        Account
      </TabsTrigger>
    </TabsList>
  )

  const panels = (
    <>
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          <div className="flex min-w-0 flex-col gap-4">
            <CustomerDetails party={party} canEdit={canEdit} />
          </div>
        </TabsContent>
      )}
      <TabsContent value="notes" className={content}>
        <PartyNotes party={party} />
      </TabsContent>
      <TabsContent value="documents" className={content}>
        <CustomerDocuments
          partyId={party.id}
          onOpenInvoice={(document) =>
            setOpenDocument({ kind: "invoice", row: document })
          }
          onOpenQuote={(work) => setOpenDocument({ kind: "quote", row: work })}
        />
      </TabsContent>
      <TabsContent value="balance" className={content}>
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
      </TabsContent>
      <TabsContent value="account" className={content}>
        {books ? (
          <PartyAccount party={party} />
        ) : (
          <Alert>
            <AlertTitle>Account activity</AlertTitle>
            <AlertDescription>
              Account documents are for the owner and accountant.
            </AlertDescription>
          </Alert>
        )}
      </TabsContent>
    </>
  )

  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as CustomerSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {panels}
      </RecordPageTabs>
    </Tabs>
  )

  return (
    <>
      {tabs}
      {/* Documents open over the customer, so closing one comes back here. */}
      <InvoiceSidePanel
        documentId={
          openDocument?.kind === "invoice" ? openDocument.row.id : undefined
        }
        row={openDocument?.kind === "invoice" ? openDocument.row : undefined}
        onStartReturn={null}
        sheetLayout={DRAWER_ONLY_LAYOUT}
        onClose={() => setOpenDocument(null)}
      />
      <QuoteSidePanel
        workId={
          openDocument?.kind === "quote" ? openDocument.row.id : undefined
        }
        row={openDocument?.kind === "quote" ? openDocument.row : undefined}
        sheetLayout={DRAWER_ONLY_LAYOUT}
        onClose={() => setOpenDocument(null)}
      />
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
  const fields = usePartyDetailFields(party, canEdit)
  return (
    <RecordSections>
      {fields.company ? (
        <>
          <RecordSection title="Company" oneLine>
            {fields.name}
            {fields.type}
            {fields.legalName}
            {fields.mobiles}
            {fields.emails}
            {fields.location}
            {fields.address}
            {fields.about}
          </RecordSection>
          {canEdit || fields.hasContactPerson ? (
            <RecordSection title="Contact person" oneLine>
              {fields.contactPerson}
            </RecordSection>
          ) : null}
        </>
      ) : (
        <RecordSection title="Contact" oneLine>
          {fields.name}
          {fields.mobiles}
          {fields.emails}
          {fields.about}
          {fields.type}
          {fields.location}
          {fields.address}
          {fields.legalName}
        </RecordSection>
      )}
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
      <dd className="text-base font-medium tabular-nums">{children}</dd>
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
  const saveField = usePartyFieldSave(party)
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
          icon={Tag01Icon}
          label="Pricing"
          value={party.customer_group_id ?? ""}
          display={party.customer_group_name ?? undefined}
          addLabel="Default or base price"
          canEdit={editable && groups.isSuccess}
          editor={{ kind: "select", options: groupOptions }}
          onSave={(value) => saveField({ field: "customer_group_id", value })}
        />
      ) : null}
      <InlineField
        icon={Calendar03Icon}
        label="Payment terms"
        value={ownTerms === null ? "" : String(ownTerms)}
        display={termsLabel(party.effective_customer_payment_terms_days)}
        addLabel={`${termsLabel(party.effective_customer_payment_terms_days)} (group default)`}
        canEdit={editable}
        editor={{ kind: "text", maxLength: 4 }}
        validate={(value) =>
          parseTermsDays(value) === undefined
            ? "Enter whole days from 0 to 3650, or leave it blank for the group default."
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
