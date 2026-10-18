import { useContext, useState, type ReactElement, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Briefcase01Icon,
  Building03Icon,
  Call02Icon,
  Copy01Icon,
  FileDollarIcon,
  Invoice01Icon,
  Location01Icon,
  Mail01Icon,
  MapsLocation01Icon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  UserIcon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { CopyableId } from "@/components/copyable-id"
import { QuoteStatusBadge } from "@/components/document-status-badges"
import { errorMessage } from "@/components/form-utils"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import { RecordPanel } from "@/components/ui/record-panel"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SectionTitle } from "@/components/workspace-heading"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { kindLabel } from "@/features/quotes/quote-lines"
import { newQuoteLink } from "@/features/quotes/quote-links"
import { quoteExpired } from "@/features/quotes/quotes-filters"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import {
  fetchCustomerGroups,
  fetchCustomerRegister,
  fetchParty,
  fetchPartyStatement,
  fetchSalesWorkPage,
  restoreParty,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { partyEntityType, partySourceLabel } from "@/lib/party-profile"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { CustomerRegisterRow, Party } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { customerInitials } from "./customer-register-views"
import { CustomerNotes, FollowUpBadge } from "./customer-notes"
import { CustomerBalanceBadge } from "./customers-page"
import { PartyActivity } from "./party-activity"
import { PartyArchiveDialog } from "./party-archive-dialog"
import {
  followUpState,
  openFollowUps,
  qatarToday,
  usePartyNotes,
} from "./party-notes"
import {
  gmailComposeHref,
  mailtoHref,
  mapLinkLabel,
  telHref,
  whatsAppHref,
} from "./party-contact-links"
import {
  PartyEditSheet,
  PartyRoleBadges,
  PartyStatementAccounts,
  PartyStatus,
} from "./parties-workspace"

type CustomerSection = "details" | "notes" | "documents" | "balance" | "account"

/** Customer quotes and orders shown in the sheet; the Quotes list has all. */
const SHEET_WORK_LIMIT = 20

function termsLabel(days: number): string {
  return days === 0 ? "Due immediately" : `${days} days`
}

async function copyText(value: string, copied: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(copied)
  } catch {
    toast.error("Could not copy. Select the text and copy it instead.")
  }
}

/**
 * Customer profile beside the register (`customer=<id>`), laid out like a
 * CRM contact: an identity header, one-tap actions (sell, invoice, quote,
 * call, WhatsApp, email), then Details first, staff notes with follow-ups,
 * the quotes and invoices exchanged, the money picture and the account
 * statement. It is a side sheet on tablets and desktops and a bottom drawer
 * on phones; the full profile page stays one click away in the footer.
 */
export function CustomerSideSheet({
  partyId,
  row,
  onClose,
}: {
  partyId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: CustomerRegisterRow | undefined
  onClose: () => void
}) {
  const open = Boolean(partyId)
  const party = useQuery({
    queryKey: keys.party(partyId ?? ""),
    queryFn: () => fetchParty(partyId ?? ""),
    enabled: open,
  })
  const shown: Party | undefined = party.data ?? row
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={shown?.display_name ?? "Customer"}
      size="profile"
      contentSizing="content"
      desktopContentSizing="fill"
      footerDensity="compact"
      footer={shown ? <SheetFooter party={shown} /> : null}
    >
      {partyId ? (
        <QueryGate
          isPending={!shown && party.isPending}
          error={shown ? null : party.error}
          onRetry={() => void party.refetch()}
          isRetrying={party.isFetching}
          recovery="This customer could not be loaded. Check the connection and try again."
        >
          {shown ? (
            <div className="flex min-w-0 flex-col gap-4">
              {/* A failed refresh keeps the last known details, and says so. */}
              {party.isError ? (
                <ErrorAlert
                  error={party.error}
                  title="Customer details may be out of date"
                  onRetry={() => void party.refetch()}
                  isRetrying={party.isFetching}
                  recovery="This customer could not be refreshed. Check the connection and try again."
                />
              ) : null}
              <SheetBody key={shown.id} party={shown} row={row} />
            </div>
          ) : null}
        </QueryGate>
      ) : null}
    </FormSheet>
  )
}

function SheetBody({
  party,
  row,
}: {
  party: Party
  row: CustomerRegisterRow | undefined
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const newSale = useContext(NewSaleContext)
  const [section, setSection] = useState<CustomerSection>("details")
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
    placeholderData: row ? { rows: [row], has_more: false } : undefined,
    enabled: party.is_customer,
  })
  const figures = summary.data?.rows[0]
  const notes = usePartyNotes(party.id)
  const today = qatarToday()
  const due = openFollowUps(notes.data?.rows ?? []).filter((note) => {
    const state = followUpState(note, today)
    return state === "overdue" || state === "today"
  })
  const sellTo = party.is_customer && party.is_active
  // A company may only have its contact person's mobile or email.
  const mobile = party.phone || party.contact_phone || ""
  const email = party.email || party.contact_email || ""
  const whatsApp = mobile ? whatsAppHref(mobile) : undefined
  const contact = [party.phone, party.email].filter(Boolean).join(" · ")

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <header className="flex min-w-0 items-center gap-3">
        <IconTile size="lg" aria-hidden="true" className="text-base">
          {customerInitials(party.display_name)}
        </IconTile>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <PartyRoleBadges party={party} />
            {figures ? <CustomerBalanceBadge state={figures.balance} /> : null}
            <PartyStatus active={party.is_active} />
          </div>
          {contact ? (
            <bdi dir="auto" className="truncate text-sm text-foreground/75">
              {contact}
            </bdi>
          ) : null}
        </div>
      </header>

      <nav
        aria-label="Customer actions"
        className="grid grid-cols-3 gap-2 sm:grid-cols-6"
      >
        {sellTo && newSale ? (
          <QuickAction
            icon={ShoppingCart01Icon}
            label="Sale"
            accessibleLabel={`New sale for ${party.display_name}`}
            onClick={() => newSale.sellTo(party.id)}
          />
        ) : null}
        {sellTo ? (
          <QuickAction
            icon={Invoice01Icon}
            label="Invoice"
            accessibleLabel={`New invoice for ${party.display_name}`}
            render={<Link {...newInvoiceLink(party.id)} />}
          />
        ) : null}
        {sellTo ? (
          <QuickAction
            icon={FileDollarIcon}
            label="Quote"
            accessibleLabel={`New quote for ${party.display_name}`}
            render={<Link {...newQuoteLink(party.id)} />}
          />
        ) : null}
        {mobile ? (
          <QuickAction
            icon={Call02Icon}
            label="Call"
            accessibleLabel={`Call ${mobile}`}
            render={<a href={telHref(mobile)} />}
          />
        ) : null}
        {whatsApp ? (
          <QuickAction
            icon={WhatsappIcon}
            label="WhatsApp"
            accessibleLabel={`WhatsApp ${mobile}`}
            render={<a href={whatsApp} target="_blank" rel="noreferrer" />}
          />
        ) : null}
        {email ? (
          <EmailMenu
            email={email}
            trigger={
              <Button
                type="button"
                variant="outline"
                size="quick-action"
                aria-label={`Email ${email}`}
              />
            }
          >
            <HugeiconsIcon icon={Mail01Icon} aria-hidden="true" />
            <span aria-hidden="true">Email</span>
          </EmailMenu>
        ) : null}
      </nav>

      {due.length && section !== "notes" ? (
        <RecordPanel
          variant="muted"
          padding="sm"
          spacing="tight"
          className="flex min-w-0 flex-col"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FollowUpBadge note={due[0]} today={today} />
            {due.length > 1 ? (
              <span className="text-xs text-foreground/70">
                {due.length} follow-ups need attention
              </span>
            ) : null}
          </div>
          <p dir="auto" className="line-clamp-2 text-sm">
            {due[0].body}
          </p>
          <div>
            <Button
              type="button"
              variant="link"
              size="text-link"
              onClick={() => setSection("notes")}
            >
              See notes
            </Button>
          </div>
        </RecordPanel>
      ) : null}

      <Tabs
        value={section}
        onValueChange={(value) => setSection(value as CustomerSection)}
        className="min-w-0"
      >
        <TabsList variant="line" aria-label="Customer sections">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="notes">
            Notes
            {due.length ? (
              <Badge variant="destructive" aria-label={`${due.length} due`}>
                {due.length}
              </Badge>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="balance">Balance</TabsTrigger>
          <TabsTrigger value="account">Account</TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <CustomerDetails party={party} canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="notes">
          <CustomerNotes party={party} />
        </TabsContent>
        <TabsContent value="documents">
          <div className="flex min-w-0 flex-col gap-6">
            <CustomerSalesWork partyId={party.id} />
            <PartyActivity partyId={party.id} headingLevel={3} />
          </div>
        </TabsContent>
        <TabsContent value="balance">
          <CustomerBalance
            party={party}
            figures={figures}
            pending={summary.isPending && party.is_customer}
            summaryError={figures ? null : summary.error}
            onRetrySummary={() => void summary.refetch()}
            retryingSummary={summary.isFetching}
            books={books}
          />
        </TabsContent>
        <TabsContent value="account">
          {books ? (
            <CustomerAccount party={party} />
          ) : (
            <Alert>
              <AlertTitle>Account activity</AlertTitle>
              <AlertDescription>
                Account documents are for the owner and accountant.
                {canEdit
                  ? " You can edit names, contact details and roles."
                  : null}
              </AlertDescription>
            </Alert>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

/** One labelled icon action in the sheet's quick action row. */
function QuickAction({
  icon,
  label,
  accessibleLabel,
  onClick,
  render,
}: {
  icon: IconSvgElement
  label: string
  accessibleLabel: string
  onClick?: () => void
  render?: ReactElement
}) {
  const content = (
    <>
      <HugeiconsIcon icon={icon} aria-hidden="true" />
      <span aria-hidden="true">{label}</span>
    </>
  )
  return (
    <Button
      type={render ? undefined : "button"}
      variant="outline"
      size="quick-action"
      aria-label={accessibleLabel}
      onClick={onClick}
      render={render}
      nativeButton={!render}
    >
      {content}
    </Button>
  )
}

/**
 * Email choices: the device's mail app, Gmail in the browser, or copying the
 * address for any other service.
 */
function EmailMenu({
  email,
  trigger,
  children,
}: {
  email: string
  trigger: ReactElement
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem render={<a href={mailtoHref(email)} />}>
            Open in mail app
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <a
                href={gmailComposeHref(email)}
                target="_blank"
                rel="noreferrer"
              />
            }
          >
            Open in Gmail
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void copyText(email, "Email address copied.")}
          >
            Copy email address
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function CopyButton({
  value,
  label,
  copied,
}: {
  value: string
  label: string
  copied: string
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      onClick={() => void copyText(value, copied)}
    >
      <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
    </Button>
  )
}

/** An icon and label beside a start-aligned value and its actions. */
function DetailRow({
  icon,
  label,
  children,
  actions,
}: {
  icon: IconSvgElement
  label: string
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    // Phones stack the label over the value so numbers keep room beside the
    // 44px action buttons; wider screens show label and value side by side.
    <div className="grid min-h-12 grid-cols-1 gap-1 py-1.5 sm:grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] sm:items-center sm:gap-3">
      <dt className="flex min-w-0 items-center gap-2 text-foreground/70">
        <HugeiconsIcon icon={icon} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{label}</span>
      </dt>
      <dd className="flex min-w-0 items-center gap-1">
        <span
          dir="auto"
          className="min-w-0 flex-1 break-words whitespace-pre-line text-foreground"
        >
          {children}
        </span>
        {actions}
      </dd>
    </div>
  )
}

function NotAdded() {
  return <span className="text-foreground/55">Not added</span>
}

function PhoneDetail({ label, phone }: { label: string; phone: string }) {
  const chat = whatsAppHref(phone)
  return (
    <DetailRow
      icon={SmartPhone01Icon}
      label={label}
      actions={
        <>
          {chat ? (
            <a
              href={chat}
              target="_blank"
              rel="noreferrer"
              aria-label={`WhatsApp ${phone}`}
              className={buttonVariants({ variant: "ghost", size: "icon" })}
            >
              <HugeiconsIcon icon={WhatsappIcon} aria-hidden="true" />
            </a>
          ) : null}
          <CopyButton
            value={phone}
            label={`Copy ${phone}`}
            copied="Mobile number copied."
          />
        </>
      }
    >
      <a
        href={telHref(phone)}
        aria-label={`Call ${phone}`}
        className={buttonVariants({ variant: "link", size: "text-link" })}
      >
        <bdi>{phone}</bdi>
      </a>
    </DetailRow>
  )
}

function EmailDetail({ label, email }: { label: string; email: string }) {
  return (
    <DetailRow
      icon={Mail01Icon}
      label={label}
      actions={
        <EmailMenu
          email={email}
          trigger={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Email choices for ${email}`}
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </EmailMenu>
      }
    >
      <a
        href={mailtoHref(email)}
        aria-label={`Email ${email}`}
        className={buttonVariants({
          variant: "link",
          size: "text-link",
          className: "max-w-full",
        })}
      >
        <span className="truncate">{email}</span>
      </a>
    </DetailRow>
  )
}

/** The map link by a short place name; the full link opens or copies. */
function LocationDetail({
  mapUrl,
  address,
}: {
  mapUrl: string
  address: string | null | undefined
}) {
  const { label, provider } = mapLinkLabel(mapUrl, address)
  return (
    <DetailRow
      icon={Location01Icon}
      label="Location"
      actions={
        <CopyButton
          value={mapUrl}
          label="Copy map link"
          copied="Map link copied."
        />
      }
    >
      <span className="flex min-w-0 flex-col items-start">
        <a
          href={mapUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${label} in ${provider}`}
          className={buttonVariants({
            variant: "link",
            size: "text-link",
            className: "max-w-full",
          })}
        >
          <span className="truncate">{label}</span>
        </a>
        <span className="text-xs text-foreground/65">{provider}</span>
      </span>
    </DetailRow>
  )
}

function DetailSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-1">
      <SectionTitle size="sm" level={3}>
        {title}
      </SectionTitle>
      <dl className="divide-y divide-border text-sm">{children}</dl>
    </section>
  )
}

/**
 * Who the customer is and how to reach them. A company shows its own facts
 * and the contact person staff deal with; a person shows mobile and email,
 * and anything else only when it was added.
 */
function CustomerDetails({
  party,
  canEdit,
}: {
  party: Party
  canEdit: boolean
}) {
  const company = partyEntityType(party) === "company"
  const hasContactPerson = Boolean(
    party.contact_name ||
    party.contact_role ||
    party.contact_phone ||
    party.contact_email
  )
  const location = party.map_url ? (
    <LocationDetail mapUrl={party.map_url} address={party.address} />
  ) : company ? (
    <DetailRow icon={Location01Icon} label="Location">
      <NotAdded />
    </DetailRow>
  ) : null
  const address =
    party.address || company ? (
      <DetailRow icon={MapsLocation01Icon} label="Address">
        {party.address || <NotAdded />}
      </DetailRow>
    ) : null
  const mobile = party.phone ? (
    <PhoneDetail label="Mobile" phone={party.phone} />
  ) : (
    <DetailRow icon={SmartPhone01Icon} label="Mobile">
      <NotAdded />
    </DetailRow>
  )
  const email = party.email ? (
    <EmailDetail label="Email" email={party.email} />
  ) : (
    <DetailRow icon={Mail01Icon} label="Email">
      <NotAdded />
    </DetailRow>
  )

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {company ? (
        <>
          <DetailSection title="Company">
            <DetailRow icon={Building03Icon} label="Legal name">
              {party.legal_name || <NotAdded />}
            </DetailRow>
            {mobile}
            {email}
            {location}
            {address}
          </DetailSection>
          <section
            aria-label="Contact person"
            className="flex min-w-0 flex-col gap-1"
          >
            <SectionTitle size="sm" level={3}>
              Contact person
            </SectionTitle>
            {hasContactPerson ? (
              <dl className="divide-y divide-border text-sm">
                <ContactPersonRows party={party} />
              </dl>
            ) : (
              <p className="py-2 text-sm text-foreground/70">
                No contact person yet.
                {canEdit
                  ? " Add the person you deal with using Edit details."
                  : null}
              </p>
            )}
          </section>
        </>
      ) : (
        <DetailSection title="Contact">
          {mobile}
          {email}
          {location}
          {address}
          {party.legal_name ? (
            <DetailRow icon={Building03Icon} label="Legal name">
              {party.legal_name}
            </DetailRow>
          ) : null}
          {hasContactPerson ? (
            <ContactPersonRows party={party} prefix="Contact " />
          ) : null}
        </DetailSection>
      )}
      <DetailSection title="Record">
        <DetailRow icon={UserIcon} label="Added from">
          {partySourceLabel(party.source_context)}
          {party.created_at ? ` · ${formatPostedOn(party.created_at)}` : ""}
        </DetailRow>
      </DetailSection>
      <p className="text-sm text-muted-foreground">
        Details as they are now. Saved invoices and sent quotes keep the details
        they had then.
      </p>
      <CopyableId value={party.id} label="Support reference" />
    </div>
  )
}

/** `prefix` tells contact rows apart when they sit beside the customer's own. */
function ContactPersonRows({
  party,
  prefix = "",
}: {
  party: Party
  prefix?: string
}) {
  const label = (name: string) =>
    prefix ? `${prefix}${name.toLowerCase()}` : name
  return (
    <>
      {party.contact_name ? (
        <DetailRow icon={UserIcon} label={label("Name")}>
          {party.contact_name}
        </DetailRow>
      ) : null}
      {party.contact_role ? (
        <DetailRow icon={Briefcase01Icon} label={label("Job title")}>
          {party.contact_role}
        </DetailRow>
      ) : null}
      {party.contact_phone ? (
        <PhoneDetail label={label("Mobile")} phone={party.contact_phone} />
      ) : null}
      {party.contact_email ? (
        <EmailDetail label={label("Email")} email={party.contact_email} />
      ) : null}
    </>
  )
}

/** This customer's quotes and sales orders, newest first. */
function CustomerSalesWork({ partyId }: { partyId: string }) {
  const work = useQuery({
    queryKey: keys.partySalesWork(partyId),
    queryFn: ({ signal }) =>
      fetchSalesWorkPage(
        {
          partyId,
          sort: "date_desc",
          offset: 0,
          limit: SHEET_WORK_LIMIT,
        },
        signal
      ),
  })
  const rows = work.data?.items ?? []
  return (
    <section
      aria-label="Quotes and orders"
      className="flex min-w-0 flex-col gap-3"
    >
      <SectionTitle level={3}>Quotes and orders</SectionTitle>
      <QueryGate
        isPending={work.isPending}
        error={work.error}
        onRetry={() => void work.refetch()}
        isRetrying={work.isFetching}
        recovery="Quotes and orders could not be loaded. Check the connection and try again."
      >
        {rows.length ? (
          <RecordPanel render={<ul />} divided>
            {rows.map((item) => (
              <li key={item.id}>
                <Link
                  to="/quotes/$workId"
                  params={{ workId: item.id }}
                  className="flex min-w-0 items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">
                      <bdi>{item.work_number}</bdi>
                    </span>
                    <span className="mt-0.5 block text-xs text-foreground/65">
                      {kindLabel(item.kind)} · {formatPostedOn(item.created_at)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <QuoteStatusBadge
                      status={item.status}
                      revisionState={item.quote_state}
                      expired={quoteExpired(item)}
                    />
                    <span className="font-medium tabular-nums">
                      <MoneyText value={item.total} />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </RecordPanel>
        ) : (
          <Empty variant="compact">
            <EmptyHeader>
              <EmptyDescription>No quotes or orders yet.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {work.data?.has_more ? (
          <p className="text-xs text-foreground/65">
            The latest {SHEET_WORK_LIMIT} are shown. Search Quotes for older
            ones.
          </p>
        ) : null}
      </QueryGate>
    </section>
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
}: {
  party: Party
  figures: CustomerRegisterRow | undefined
  pending: boolean
  /** The register figures failed to load and none are shown yet. */
  summaryError: unknown
  onRetrySummary: () => void
  retryingSummary: boolean
  books: boolean
}) {
  const money = (value: string | undefined) =>
    pending ? "…" : value === undefined ? "—" : <MoneyText value={value} />
  const limit = party.effective_customer_credit_limit
  // A failed fetch must not read as "nothing owed": the money figures give
  // way to the error and its retry.
  const summaryFailed = Boolean(summaryError)
  return (
    <div className="flex flex-col gap-4">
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
        <Metric label="Payment terms">
          {termsLabel(party.effective_customer_payment_terms_days)}
        </Metric>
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
        {books ? (
          <Metric label="Pricing">
            <span dir="auto" className="text-sm font-normal">
              {party.customer_group_name ?? "Default or base price"}
            </span>
          </Metric>
        ) : null}
      </dl>
    </div>
  )
}

function CustomerAccount({ party }: { party: Party }) {
  const statement = useQuery({
    queryKey: keys.partyStatement(party.id),
    queryFn: () => fetchPartyStatement(party.id),
  })
  const customerRows = (statement.data ?? []).filter((line) =>
    ["receivable", "customer_deposit"].includes(line.entry_kind)
  )
  const supplierRows = (statement.data ?? []).filter((line) =>
    ["payable", "supplier_advance"].includes(line.entry_kind)
  )
  return (
    <div className="flex flex-col gap-6">
      <PartyStatementAccounts
        customerRows={customerRows}
        supplierRows={supplierRows}
        showCustomerAccount={party.is_customer || customerRows.length > 0}
        showSupplierAccount={party.is_supplier || supplierRows.length > 0}
        statementPending={statement.isPending}
        statementError={statement.error}
        statementFetching={statement.isFetching}
        onRetryStatement={() => void statement.refetch()}
        headingLevel={3}
      />
    </div>
  )
}

/**
 * Footer: the full profile page, Edit details and a More menu (pin, archive
 * or restore). Edit and archive open over the sheet.
 */
function SheetFooter({ party }: { party: Party }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const canEdit = can(user, "party_write")
  const owner = user?.role === "owner"
  const [editOpen, setEditOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const customerGroups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books && canEdit,
  })
  const restore = useMutation({
    mutationFn: () => restoreParty(party.id),
    onSuccess: async () => {
      toast.success("Restored. It appears in lists again.")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.parties }),
        queryClient.invalidateQueries({ queryKey: keys.party(party.id) }),
      ])
    },
  })

  // Opening a customer remembers it in the sidebar's Recent list; More can
  // also pin it. The full profile is the entry, with Customers as the way back.
  const navEntry = {
    href: `/parties/${party.id}?from=customer`,
    label: party.display_name,
    kind: "customer" as const,
  }
  useRecordRecent(navEntry)
  const navMemory = useNavMemory()
  const pinned = navMemory.isPinned(navEntry.href)

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {restore.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(restore.error)}
        </p>
      ) : null}
      <div className="flex w-full min-w-0 items-center gap-2">
        <Link
          to="/parties/$partyId"
          params={{ partyId: party.id }}
          search={{ from: "customer" }}
          className={buttonVariants({ variant: "outline" })}
        >
          Open full page
        </Link>
        <span className="flex-1" />
        {canEdit ? (
          <Button
            type="button"
            variant="outline"
            aria-label="Edit details"
            onClick={() => setEditOpen(true)}
          >
            <HugeiconsIcon
              icon={PencilEdit01Icon}
              data-icon="inline-start"
              aria-hidden="true"
            />
            <span className="max-sm:hidden">Edit details</span>
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="More customer actions"
              />
            }
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() =>
                  pinned
                    ? navMemory.unpin(navEntry.href)
                    : navMemory.pin(navEntry)
                }
              >
                {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            {owner ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  {party.is_active ? (
                    <DropdownMenuItem onClick={() => setArchiveOpen(true)}>
                      Archive
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      disabled={restore.isPending}
                      onClick={() => restore.mutate()}
                    >
                      Restore
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {canEdit ? (
        <PartyEditSheet
          key={`${party.id}:${party.display_name}:${party.is_customer}:${party.is_supplier}:${party.is_active}:${party.notes}:${party.phone}:${party.email}:${party.legal_name}:${party.address}:${party.map_url}:${party.contact_name}:${party.contact_email}:${party.contact_role}:${party.contact_phone}:${party.entity_type}:${editOpen}`}
          party={party}
          books={books}
          customerGroups={customerGroups.data ?? []}
          open={editOpen}
          onOpenChange={setEditOpen}
          onSaved={async () => {
            void queryClient.invalidateQueries({
              queryKey: keys.party(party.id),
            })
            void queryClient.invalidateQueries({ queryKey: keys.parties })
            void queryClient.invalidateQueries({
              queryKey: keys.partyStatement(party.id),
            })
            setEditOpen(false)
          }}
        />
      ) : null}
      {owner ? (
        <PartyArchiveDialog
          party={party}
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          onArchived={async () => {
            toast.success("Archived. Find it in the Archived view.")
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: keys.parties }),
              queryClient.invalidateQueries({ queryKey: keys.party(party.id) }),
            ])
          }}
        />
      ) : null}
    </div>
  )
}
