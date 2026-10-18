import { useContext, useState, type ReactElement, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  Call02Icon,
  FileDollarIcon,
  Invoice01Icon,
  Mail01Icon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
  ShoppingCart01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { CopyableId } from "@/components/copyable-id"
import { errorMessage } from "@/components/form-utils"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { RecordPanel } from "@/components/ui/record-panel"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SectionTitle } from "@/components/workspace-heading"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { newQuoteLink } from "@/features/quotes/quote-links"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import {
  fetchCustomerGroups,
  fetchCustomerRegister,
  fetchParty,
  fetchPartyStatement,
  restoreParty,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { partyProfileFields, partySourceLabel } from "@/lib/party-profile"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { CustomerRegisterRow, Party } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { customerInitials } from "./customer-register-views"
import { CustomerBalanceBadge } from "./customers-page"
import { PartyActivity } from "./party-activity"
import { PartyArchiveDialog } from "./party-archive-dialog"
import {
  PartyEditSheet,
  PartyRoleBadges,
  PartyStatementAccounts,
  PartyStatus,
} from "./parties-workspace"

type CustomerSection = "overview" | "details" | "activity" | "account"

function termsLabel(days: number): string {
  return days === 0 ? "Due immediately" : `${days} days`
}

/**
 * Customer profile beside the register (`customer=<id>`), laid out like a
 * CRM contact: an identity header, one-tap actions (sell, invoice, quote,
 * call, email), then sections for the money picture, profile details,
 * transaction history and the account statement. It is a side sheet on
 * tablets and desktops and a bottom drawer on phones; the full profile page
 * stays one click away in the footer.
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
  const [section, setSection] = useState<CustomerSection>("overview")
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
  const sellTo = party.is_customer && party.is_active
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
        className="grid grid-cols-3 gap-2 sm:grid-cols-5"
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
        {party.phone ? (
          <QuickAction
            icon={Call02Icon}
            label="Call"
            accessibleLabel={`Call ${party.phone}`}
            render={<a href={`tel:${party.phone.replace(/[^\d+]/g, "")}`} />}
          />
        ) : null}
        {party.email ? (
          <QuickAction
            icon={Mail01Icon}
            label="Email"
            accessibleLabel={`Email ${party.email}`}
            render={<a href={`mailto:${party.email}`} />}
          />
        ) : null}
      </nav>

      <Tabs
        value={section}
        onValueChange={(value) => setSection(value as CustomerSection)}
        className="min-w-0"
      >
        <TabsList variant="line" aria-label="Customer sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="account">Account</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <CustomerOverview
            party={party}
            figures={figures}
            pending={summary.isPending && party.is_customer}
            summaryError={figures ? null : summary.error}
            onRetrySummary={() => void summary.refetch()}
            retryingSummary={summary.isFetching}
            books={books}
          />
        </TabsContent>
        <TabsContent value="details">
          <CustomerDetails party={party} />
        </TabsContent>
        <TabsContent value="activity">
          <PartyActivity partyId={party.id} headingLevel={3} />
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

function CustomerOverview({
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
      {party.notes ? (
        <RecordPanel padding="sm" spacing="xs" className="flex flex-col">
          <SectionTitle size="sm" level={3}>
            Internal note
          </SectionTitle>
          <p
            dir="auto"
            className="text-sm whitespace-pre-wrap text-foreground/80"
          >
            {party.notes}
          </p>
        </RecordPanel>
      ) : null}
    </div>
  )
}

/** A label column beside start-aligned values, one fact per row. */
function DetailRow({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-3 py-3">
      <dt className="text-foreground/70">{label}</dt>
      <dd
        dir="auto"
        className="min-w-0 break-words whitespace-pre-line text-foreground"
      >
        {children}
      </dd>
    </div>
  )
}

function CustomerDetails({ party }: { party: Party }) {
  return (
    <div className="flex flex-col gap-3">
      <dl className="divide-y divide-border text-sm">
        <DetailRow label="Phone">
          {party.phone ? <bdi>{party.phone}</bdi> : "—"}
        </DetailRow>
        <DetailRow label="Email">{party.email || "—"}</DetailRow>
        {partyProfileFields.map(({ name, label }) =>
          party[name] ? (
            <DetailRow
              key={name}
              label={
                party.entity_type === "company" && name === "contact_name"
                  ? "Contact person"
                  : label
              }
            >
              {party[name]}
            </DetailRow>
          ) : null
        )}
        <DetailRow label="Added from">
          {partySourceLabel(party.source_context)}
          {party.created_at ? ` · ${formatPostedOn(party.created_at)}` : ""}
        </DetailRow>
      </dl>
      <p className="text-sm text-muted-foreground">
        Details as they are now. Saved invoices and sent quotes keep the details
        they had then.
      </p>
      <CopyableId value={party.id} label="Support reference" />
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
          key={`${party.id}:${party.display_name}:${party.is_customer}:${party.is_supplier}:${party.is_active}:${party.notes}:${party.phone}:${party.email}:${party.legal_name}:${party.address}:${party.contact_name}:${party.contact_email}:${party.contact_role}:${party.entity_type}:${editOpen}`}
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
