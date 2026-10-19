import { useContext, useEffect, useState, type ReactNode } from "react"
import { useQuery, type UseQueryResult } from "@tanstack/react-query"
import { Link, useNavigate, useRouter } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Book02Icon,
  Briefcase01Icon,
  Building03Icon,
  Calendar03Icon,
  Call02Icon,
  FileDollarIcon,
  Files01Icon,
  InformationCircleIcon,
  Invoice01Icon,
  Location01Icon,
  Mail01Icon,
  MapsLocation01Icon,
  Note01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Tag01Icon,
  UserCircleIcon,
  UserIcon,
  Wallet01Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { RecordSection, RecordSections } from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import { useIsMobile } from "@/hooks/use-mobile"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { InvoiceSidePanel } from "@/features/invoices/invoice-side-panel"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { QuoteSidePanel } from "@/features/quotes/quote-side-panel"
import { newQuoteLink } from "@/features/quotes/quote-links"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import {
  fetchCustomerGroups,
  fetchCustomerRegister,
  fetchParty,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import {
  partyEmailProblem as emailProblem,
  partyEntityType,
  partyPhoneProblem as phoneProblem,
  type PartyCommercialProfile,
} from "@/lib/party-profile"
import { can } from "@/lib/permissions"
import { formatPhone } from "@/lib/phone-number"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type {
  CustomerRegisterRow,
  DocumentSummary,
  Party,
  PartyEntityType,
  SalesWorkSummary,
} from "@/lib/types"
import { CustomerNotes } from "./customer-notes"
import { PartySheetHeaderActions } from "./party-sheet-actions"
import {
  followUpState,
  openFollowUps,
  qatarToday,
  usePartyNotes,
} from "./party-notes"
import {
  mapLinkLabel,
  partyEmailChoices,
  partyPhoneChoices,
  telHref,
  whatsAppHref,
} from "./party-contact-links"
import { type PartyExtraContactField } from "./party-request"
import {
  ContactChip,
  EmailActions,
  EmailChip,
  ExtraContacts,
  InlineField,
  MapActions,
  MapLinkText,
  MAX_EXTRA_CONTACTS,
  PhoneActions,
  type InlineEditor,
} from "./party-sheet-fields"
import {
  ENTITY_OPTIONS,
  parseTermsDays,
  profileProblem,
  termsLabel,
  usePartyFieldSave,
} from "./party-sheet-model"
import { PartyAccount } from "./party-statement"
import { PartyProfileButton } from "./party-avatar"
import { CustomerDocuments } from "./customer-documents"
import { useCustomerAdd } from "./customer-add-form"

type CustomerSection = "details" | "notes" | "documents" | "balance" | "account"

type CustomerAction =
  | "sale"
  | "invoice"
  | "quote"
  | "call"
  | "whatsapp"
  | "email"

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
  {
    value: "call",
    label: "Call",
    description: "Phone their mobile",
    icon: Call02Icon,
  },
  {
    value: "whatsapp",
    label: "WhatsApp",
    description: "Message them on WhatsApp",
    icon: WhatsappIcon,
  },
  {
    value: "email",
    label: "Email",
    description: "Write from your mail app or Gmail",
    icon: Mail01Icon,
  },
]

const DEFAULT_CUSTOMER_ACTIONS: readonly CustomerAction[] =
  CUSTOMER_ACTIONS.map((action) => action.value)

const ACTIONS_STORAGE_KEY = "kawave.customers.sheet-actions"

/** A document opened over the sheet, so the customer stays where it was. */
type OpenDocument =
  | { kind: "invoice"; row: DocumentSummary }
  | { kind: "quote"; row: SalesWorkSummary }

/** The full page's bands meet the frame's edges, like the register header. */
export const PAGE_RULE = "border-sidebar dark:border-border"

/**
 * Customer profile beside the register (`customer=<id>`), laid out like a
 * CRM contact: the picture and name in the header (the picture opens the
 * profile to change it) over the one-tap actions (sell, invoice, quote,
 * call, WhatsApp, email), then the Details, Notes, Documents, Balance and
 * Account tabs. Every detail is edited in place with a click. The header
 * can switch to the customer's full page (`/customers/<id>`), which the
 * viewer's choice (`sheetLayout`, read once by the register) then opens
 * instead of this sheet. With `adding` and no customer yet, the same sheet
 * holds the add form; once saved it becomes that customer's profile
 * without closing.
 */
export function CustomerSideSheet({
  partyId,
  row,
  sheetLayout,
  onClose,
  adding = false,
  onAdded,
}: {
  partyId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: CustomerRegisterRow | undefined
  sheetLayout: SheetLayoutChoice
  onClose: () => void
  /** Open on the add form while no customer is shown. */
  adding?: boolean
  /** A customer was added (or an existing one reused) from the add form. */
  onAdded?: (partyId: string) => void
}) {
  const addMode = adding && !partyId
  const add = useCustomerAdd({
    active: addMode,
    onCreated: (id) => onAdded?.(id),
  })
  const open = Boolean(partyId) || adding
  // A closing sheet keeps what it showed until it has slid away, so the add
  // form or profile never turns into something else on its way out.
  const [shownId, setShownId] = useState(partyId)
  if (partyId && partyId !== shownId) setShownId(partyId)
  const [addShown, setAddShown] = useState(addMode)
  if (addMode && !addShown) setAddShown(true)
  if (partyId && addShown) setAddShown(false)
  const viewId = partyId ?? shownId
  const { user } = useAuth()
  const navigate = useNavigate()
  const router = useRouter()
  // The Full page choice opens the customer's own page instead of the
  // sheet: this entry becomes the register as it was, without the customer,
  // and the page follows it, so the page's Back returns to the register.
  // History merges writes made in one tick into a single push (and the
  // shell's blocker delays each write a tick), so the page goes on top only
  // once the register's replace is written, flushed first.
  const openPage = sheetLayout.fullPage ? partyId : undefined
  useEffect(() => {
    if (!openPage) return
    const stop = router.history.subscribe(({ action }) => {
      if (action.type !== "REPLACE") return
      stop()
      router.history.flush()
      void navigate({
        to: "/customers/$customerId",
        params: { customerId: openPage },
      })
    })
    void navigate({
      from: "/customers/",
      to: "/customers",
      search: (previous) => ({ ...previous, customer: undefined }),
      replace: true,
    })
    return stop
  }, [navigate, openPage, router])
  const party = useQuery({
    queryKey: keys.party(viewId ?? ""),
    queryFn: () => fetchParty(viewId ?? ""),
    // The add form has no customer yet: nothing to fetch.
    enabled: open && Boolean(viewId),
  })
  const shown: Party | undefined = party.data ?? row
  if (addMode || (addShown && !open))
    return (
      <FormSheet
        {...add.sheet}
        open={addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          setAddShown(false)
          add.reset()
        }}
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footerDensity="band"
      >
        {add.body}
      </FormSheet>
    )
  return (
    <FormSheet
      open={open && !openPage}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={shown?.display_name ?? "Customer"}
      headerLayout="record"
      titleLeading={
        shown ? (
          <PartyProfileButton
            party={shown}
            canEdit={can(user, "party_write")}
          />
        ) : undefined
      }
      description={shown && !shown.is_active ? "Archived" : undefined}
      headerRow={shown ? <CustomerActionChips party={shown} /> : undefined}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        shown ? (
          <PartySheetHeaderActions
            kind="customer"
            party={shown}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
      footer={null}
    >
      {viewId ? (
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery="This customer could not be loaded. Check the connection and try again."
        >
          {shown ? (
            <div className="flex min-w-0 flex-col gap-4">
              <StaleCustomerAlert party={party} />
              <CustomerSections
                key={shown.id}
                party={shown}
                row={row}
                layout="sheet"
              />
            </div>
          ) : null}
        </QueryGate>
      ) : null}
    </FormSheet>
  )
}

/** A failed refresh keeps the last known details, and says so. */
export function StaleCustomerAlert({
  party,
}: {
  party: UseQueryResult<Party>
}) {
  if (!party.isError) return null
  return (
    <ErrorAlert
      error={party.error}
      title="Customer details may be out of date"
      onRetry={() => void party.refetch()}
      isRetrying={party.isFetching}
      recovery="This customer could not be refreshed. Check the connection and try again."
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

  // The full page's tabs fill a 56px band ruled like the Back band beside
  // it, and their panels take the page's padding.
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
        <CustomerNotes party={party} />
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
      {fullPage ? (
        <>
          <div
            className={`flex h-14 items-end border-b ${PAGE_RULE} px-2 sm:px-4`}
          >
            {/* Packed at the start, as on a record page; phones share the
                width as in the sheet. */}
            <div className="min-w-0 max-sm:flex-1">{list}</div>
          </div>
          {/* With the tabs' own 8px gap, the panel starts 16px below the
            line, like the details beside it. */}
          <div className="px-4 pt-2 pb-6 sm:px-6">{panels}</div>
        </>
      ) : (
        <>
          {list}
          {panels}
        </>
      )}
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
        onClose={() => setOpenDocument(null)}
      />
      <QuoteSidePanel
        workId={
          openDocument?.kind === "quote" ? openDocument.row.id : undefined
        }
        row={openDocument?.kind === "quote" ? openDocument.row : undefined}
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
  const isMobile = useIsMobile()
  const newSale = useContext(NewSaleContext)
  const sellTo = party.is_customer && party.is_active
  // Every saved mobile and email, the contact person's included (a company
  // may only have those). With more than one, the chip asks which.
  const mobiles = partyPhoneChoices(party).map((choice) => ({
    ...choice,
    value: formatPhone(choice.value),
  }))
  const chats = mobiles.filter((choice) => whatsAppHref(choice.value))
  const emails = partyEmailChoices(party)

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
      // Each chip that has nothing to reach is left out here, so the full
      // page's rows count only the chips that show.
      case "call":
        return mobiles.length === 0 ? null : (
          <ContactChip
            choices={mobiles}
            icon={Call02Icon}
            label="Call"
            href={telHref}
          />
        )
      case "whatsapp":
        return chats.length === 0 ? null : (
          <ContactChip
            choices={chats}
            icon={WhatsappIcon}
            label="WhatsApp"
            href={(value) => whatsAppHref(value) ?? ""}
            external
          />
        )
      case "email":
        return emails.length === 0 ? null : <EmailChip choices={emails} />
    }
  }

  return (
    <RecordActionChips
      label="Customer actions"
      actions={CUSTOMER_ACTIONS}
      defaults={DEFAULT_CUSTOMER_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
      // Desktop always shows each chip's word, the sheet and the page
      // wrapping onto more lines instead; phones fit the row like other
      // records (icons alone when tight).
      rows={rows || !isMobile}
      keepLabels={!isMobile}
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
  const saveField = usePartyFieldSave(party)
  const entityType = partyEntityType(party)
  const company = entityType === "company"
  const [adding, setAdding] = useState<PartyExtraContactField | null>(null)
  // The + beside a main mobile or email, while there is room for one more.
  const addTo = (field: PartyExtraContactField) =>
    canEdit && !adding && (party[field]?.length ?? 0) < MAX_EXTRA_CONTACTS
      ? () => setAdding(field)
      : undefined
  const extras = (field: PartyExtraContactField) => (
    <ExtraContacts
      party={party}
      field={field}
      canEdit={canEdit}
      adding={adding === field}
      onAdd={addTo(field)}
      onAddDone={() => setAdding(null)}
    />
  )
  const map = party.map_url ? mapLinkLabel(party.map_url, party.address) : null

  const profileField = (
    field: keyof PartyCommercialProfile,
    props: {
      icon: IconSvgElement
      label: string
      addLabel: string
      editor?: InlineEditor
      display?: ReactNode
      actions?: ReactNode
    }
  ) => (
    <InlineField
      {...props}
      value={party[field] ?? ""}
      canEdit={canEdit}
      validate={(value) => profileProblem(party, field, value)}
      onSave={(value) => saveField({ field, value })}
    />
  )

  const name = (
    <InlineField
      icon={UserIcon}
      label="Name"
      value={party.display_name}
      addLabel="Add name"
      canEdit={canEdit}
      editor={{ kind: "text", maxLength: 200 }}
      validate={(value) => (value.trim() ? undefined : "Enter a name.")}
      onSave={(value) => saveField({ field: "display_name", value })}
    />
  )
  const type = (
    <InlineField
      icon={company ? Building03Icon : UserIcon}
      label="Type"
      // Not yet classified reads as a person, as in the register.
      value={company ? "company" : "person"}
      display={company ? "Company" : "Person"}
      addLabel="Choose person or company"
      canEdit={canEdit}
      editor={{ kind: "select", options: ENTITY_OPTIONS }}
      onSave={(value) =>
        saveField({ field: "entity_type", value: value as PartyEntityType })
      }
    />
  )
  const mobile = (
    <InlineField
      icon={SmartPhone01Icon}
      label="Mobile"
      value={party.phone ?? ""}
      display={<bdi>{formatPhone(party.phone ?? "")}</bdi>}
      addLabel="Add mobile"
      canEdit={canEdit}
      editor={{ kind: "phone" }}
      validate={phoneProblem}
      onSave={(value) => saveField({ field: "phone", value })}
      actions={
        party.phone ? (
          <PhoneActions phone={party.phone} onAdd={addTo("extra_phones")} />
        ) : null
      }
    />
  )
  const email = (
    <InlineField
      icon={Mail01Icon}
      label="Email"
      value={party.email ?? ""}
      addLabel="Add email"
      canEdit={canEdit}
      editor={{ kind: "text", type: "email", maxLength: 254 }}
      validate={emailProblem}
      onSave={(value) => saveField({ field: "email", value })}
      actions={
        party.email ? (
          <EmailActions email={party.email} onAdd={addTo("extra_emails")} />
        ) : null
      }
    />
  )
  const location =
    company || party.map_url
      ? profileField("map_url", {
          icon: Location01Icon,
          label: "Location",
          addLabel: "Paste a map link",
          editor: { kind: "text", type: "url", maxLength: 2000 },
          display: map ? <MapLinkText map={map} /> : undefined,
          actions:
            party.map_url && map ? (
              <MapActions
                mapUrl={party.map_url}
                label={map.label}
                provider={map.provider}
              />
            ) : null,
        })
      : null
  const address =
    company || party.address
      ? profileField("address", {
          icon: MapsLocation01Icon,
          label: "Address",
          addLabel: "Add address",
          editor: { kind: "multiline", maxLength: 2000 },
        })
      : null
  const about = (
    <InlineField
      icon={InformationCircleIcon}
      label="About"
      value={party.notes}
      addLabel="Add a short description"
      canEdit={canEdit}
      editor={{ kind: "multiline", maxLength: 2000 }}
      onSave={(value) => saveField({ field: "notes", value })}
    />
  )
  const hasContactPerson = Boolean(
    party.contact_name ||
    party.contact_role ||
    party.contact_phone ||
    party.contact_email ||
    party.contact_extra_phones?.length ||
    party.contact_extra_emails?.length
  )

  return (
    <RecordSections>
      {company ? (
        <>
          <RecordSection title="Company" oneLine>
            {name}
            {type}
            {profileField("legal_name", {
              icon: Building03Icon,
              label: "Legal name",
              addLabel: "Add legal name",
              editor: { kind: "text", maxLength: 200 },
            })}
            {mobile}
            {extras("extra_phones")}
            {email}
            {extras("extra_emails")}
            {location}
            {address}
            {about}
          </RecordSection>
          {canEdit || hasContactPerson ? (
            <RecordSection title="Contact person" oneLine>
              {profileField("contact_name", {
                icon: UserIcon,
                label: "Name",
                addLabel: "Add contact name",
                editor: { kind: "text", maxLength: 200 },
              })}
              {profileField("contact_role", {
                icon: Briefcase01Icon,
                label: "Job title",
                addLabel: "Add job title",
                editor: { kind: "text", maxLength: 200 },
              })}
              {profileField("contact_phone", {
                icon: SmartPhone01Icon,
                label: "Mobile",
                addLabel: "Add contact mobile",
                editor: { kind: "phone" },
                display: <bdi>{formatPhone(party.contact_phone ?? "")}</bdi>,
                actions: party.contact_phone ? (
                  <PhoneActions
                    phone={party.contact_phone}
                    onAdd={addTo("contact_extra_phones")}
                  />
                ) : null,
              })}
              {extras("contact_extra_phones")}
              {profileField("contact_email", {
                icon: Mail01Icon,
                label: "Email",
                addLabel: "Add contact email",
                editor: { kind: "text", type: "email", maxLength: 254 },
                actions: party.contact_email ? (
                  <EmailActions
                    email={party.contact_email}
                    onAdd={addTo("contact_extra_emails")}
                  />
                ) : null,
              })}
              {extras("contact_extra_emails")}
            </RecordSection>
          ) : null}
        </>
      ) : (
        <RecordSection title="Contact" oneLine>
          {name}
          {mobile}
          {extras("extra_phones")}
          {email}
          {extras("extra_emails")}
          {about}
          {type}
          {location}
          {address}
          {party.legal_name
            ? profileField("legal_name", {
                icon: Building03Icon,
                label: "Legal name",
                addLabel: "Add legal name",
                editor: { kind: "text", maxLength: 200 },
              })
            : null}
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
