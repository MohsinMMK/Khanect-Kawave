import { PartyEntityFields, type PartyEntityType } from "./party-entity-fields"
import { PartyProfileFields } from "./party-profile-fields"
import {
  partyNameLabel,
  partyProfile,
  partyEntityType,
  partyProfileErrors,
  partyProfileFields,
  partyProfilePatch,
  partySourceLabel,
} from "@/lib/party-profile"
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table"
import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField } from "@/components/search-field"
import { PartyImportSheet } from "./party-import-sheet"
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  ArrowRight01Icon,
  ArrowLeft01Icon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
  ShoppingCart01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link, useParams, useSearch } from "@tanstack/react-router"
import { toast } from "sonner"

import { CopyableId } from "@/components/copyable-id"
import { AppSelect } from "@/components/app-select"
import {
  useNavMemory,
  useRecordRecent,
  type NavMemoryEntry,
  type NavMemoryKind,
} from "@/components/nav-memory"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { newInvoiceLink } from "@/features/invoices/invoice-links"
import { newQuoteLink } from "@/features/quotes/quote-links"
import { NewSaleContext } from "@/features/sell/use-new-sale"
import { QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  fetchCustomerGroups,
  fetchParties,
  fetchParty,
  fetchPartyStatement,
  restoreParty,
  updateParty,
} from "@/lib/api"
import { useIsMobile } from "@/hooks/use-mobile"
import { useAuth } from "@/lib/auth"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import { staffLabel } from "@/lib/staff-labels"
import type { CustomerGroup, Party, PartyStatementLine } from "@/lib/types"
import { cn } from "@/lib/utils"

import { CustomerGroupsSheet } from "./customer-groups-sheet"
import { buildUpdatePartyPayload } from "./party-request"
import { PartyActivity } from "./party-activity"
import { PartyCreateSheet } from "./party-create-sheet"
import { PartyArchiveDialog } from "./party-archive-dialog"
import { matchesPartySearch, tokenizeSearch } from "./party-search"
import { mapLinkLabel } from "./party-contact-links"

type PartyStatusFilter = "active" | "inactive"

const SPLIT_VIEW_QUERY = "(min-width: 1280px)"

function subscribeToSplitView(onChange: () => void): () => void {
  const mediaQuery = window.matchMedia(SPLIT_VIEW_QUERY)
  mediaQuery.addEventListener("change", onChange)
  return () => mediaQuery.removeEventListener("change", onChange)
}

function useSplitView(): boolean {
  return useSyncExternalStore(
    subscribeToSplitView,
    () => window.innerWidth >= 1280,
    () => false
  )
}

function parseTermsDays(value: string): {
  valid: boolean
  value: number | null
} {
  if (!value.trim()) return { valid: true, value: null }
  if (!/^\d+$/.test(value.trim())) return { valid: false, value: null }
  const days = Number(value.trim())
  return { valid: days <= 3650, value: days <= 3650 ? days : null }
}

function matchesRole(party: Party, role: PartyListRole): boolean {
  return role === "customer" ? party.is_customer : party.is_supplier
}

function compactRoleLabel(party: Party): string {
  if (party.is_customer && party.is_supplier) return "Both"
  if (party.is_customer) return "Customer"
  return "Supplier"
}

/** The other list this record also appears on, or null. */
function otherRoleLabel(party: Party, list: PartyListRole): string | null {
  if (list === "customer") return party.is_supplier ? "Also a supplier" : null
  return party.is_customer ? "Also a customer" : null
}

/** The list a profile returns to: the one it was opened from, else its role. */
function partyListPath(
  party: Pick<Party, "is_customer"> | null,
  from: PartyListRole | undefined
): "/customers" | "/suppliers" {
  const list = from ?? (party && !party.is_customer ? "supplier" : "customer")
  return list === "supplier" ? "/suppliers" : "/customers"
}

export function PartyRoleBadges({ party }: { party: Party }) {
  return (
    <span className="flex flex-wrap gap-2">
      {partyEntityType(party) !== "unknown" ? (
        <Badge variant="outline">
          {partyEntityType(party) === "company" ? "Company" : "Person"}
        </Badge>
      ) : null}
      {party.is_customer ? <Badge variant="secondary">Customer</Badge> : null}
      {party.is_supplier ? <Badge variant="outline">Supplier</Badge> : null}
    </span>
  )
}

export function PartyStatus({ active }: { active: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-foreground/70">
      <span
        aria-hidden="true"
        className={cn(
          "size-2.5 shrink-0 rounded-full",
          active ? "bg-success" : "bg-muted-foreground"
        )}
      />
      {active ? "Active" : "Inactive"}
    </span>
  )
}

function PartyDirectoryRow({
  party,
  list,
  selected,
  splitView,
  onSelect,
}: {
  party: Party
  list: PartyListRole
  selected: boolean
  splitView: boolean
  onSelect: (partyId: string) => void
}) {
  "use memo"

  const contact =
    list === "supplier" && party.contact_name
      ? [party.contact_name, party.phone].filter(Boolean).join(" · ")
      : [party.phone, party.email].filter(Boolean).join(" · ")
  const otherRole = otherRoleLabel(party, list)
  const content = (
    <>
      <span className="min-w-0">
        <span className="block font-medium break-words">
          <bdi>{party.display_name}</bdi>
        </span>
        {contact || otherRole ? (
          <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {contact ? (
              <bdi dir="auto" className="min-w-0 break-all">
                {contact}
              </bdi>
            ) : null}
            {otherRole ? <Badge variant="outline">{otherRole}</Badge> : null}
          </span>
        ) : null}
      </span>
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        size={18}
        strokeWidth={1.8}
        className="justify-self-end text-muted-foreground rtl:rotate-180"
        aria-hidden="true"
      />
    </>
  )
  const className = cn(
    "group/party grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
    selected && "bg-primary/8 hover:bg-primary/12"
  )
  const roleAndStatus = `${compactRoleLabel(party)}, ${party.is_active ? "Active" : "Inactive"}`

  if (!splitView) {
    return (
      <Link
        to="/parties/$partyId"
        params={{ partyId: party.id }}
        search={{ from: list }}
        aria-label={`Open ${party.display_name} — ${roleAndStatus}`}
        className={className}
      >
        {content}
      </Link>
    )
  }

  return (
    <button
      type="button"
      aria-label={`View ${party.display_name} — ${roleAndStatus}`}
      aria-pressed={selected}
      className={className}
      onClick={() => onSelect(party.id)}
    >
      {content}
    </button>
  )
}

function PartyDirectory({
  role,
  rows,
  total,
  selectedPartyId,
  splitView,
  onSelect,
}: {
  role: PartyListRole
  rows: Party[]
  total: number
  selectedPartyId: string | null
  splitView: boolean
  onSelect: (partyId: string) => void
}) {
  const noun = role === "customer" ? "customer" : "supplier"
  const countLabel =
    rows.length === total
      ? `${rows.length} ${rows.length === 1 ? noun : `${noun}s`}`
      : `${rows.length} of ${total} ${total === 1 ? noun : `${noun}s`}`
  return (
    <section aria-label={LIST_COPY[role].title} className="min-w-0">
      <header className="flex min-h-14 items-center border-b px-4">
        <SectionTitle size="sm">
          <bdi>{countLabel}</bdi>
        </SectionTitle>
      </header>
      <ul className="divide-y">
        {rows.map((party) => (
          <li key={party.id}>
            <PartyDirectoryRow
              party={party}
              list={role}
              selected={selectedPartyId === party.id}
              splitView={splitView}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

function statementKindLabel(entryKind: string): string {
  if (entryKind === "receivable") return "Customer owes"
  if (entryKind === "payable") return "You owe"
  if (entryKind === "customer_deposit") return "Customer deposit"
  if (entryKind === "supplier_advance") return "Supplier advance"
  return staffLabel(entryKind)
}

/** Books-only document lookup over saved statement lines. No UUID or amount search. */
function statementRowSearchFields(row: PartyStatementLine): string[] {
  const fields: string[] = []
  for (const value of [
    row.doc_number,
    staffLabel(row.doc_type),
    statementKindLabel(row.entry_kind),
  ]) {
    const normalized = value.toLocaleLowerCase()
    if (normalized.trim() !== "") fields.push(normalized)
  }
  return fields
}

function tokenizeStatementQuery(query: string): string[] {
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token !== "")
}

function matchesStatementRow(
  row: PartyStatementLine,
  tokens: readonly string[]
): boolean {
  if (tokens.length === 0) return true
  const fields = statementRowSearchFields(row)
  return tokens.every((token) => fields.some((field) => field.includes(token)))
}

function PartyStatementSection({
  kind,
  title,
  description,
  rows,
  emptyDescription,
  query,
  onQueryChange,
  headingLevel = 3,
}: {
  kind: "customer" | "supplier"
  title: string
  description: string
  rows: PartyStatementLine[]
  emptyDescription: string
  query: string
  onQueryChange: (value: string) => void
  headingLevel?: 2 | 3
}) {
  const tokens = useMemo(() => tokenizeStatementQuery(query), [query])
  const visibleRows = useMemo(
    () => rows.filter((row) => matchesStatementRow(row, tokens)),
    [rows, tokens]
  )
  const searchId = `${kind}-statement-search`
  const searchLabel = `Search ${kind} documents`
  const countLabel =
    visibleRows.length === rows.length
      ? `${rows.length} ${rows.length === 1 ? "line" : "lines"}`
      : `${visibleRows.length} of ${rows.length} ${rows.length === 1 ? "line" : "lines"}`
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div>
        <SectionTitle level={headingLevel}>{title}</SectionTitle>
        {rows.length ? (
          <p className="mt-1 text-sm text-foreground/65">{description}</p>
        ) : null}
      </div>
      {rows.length ? (
        <>
          <Field className="min-w-0">
            <FieldLabel htmlFor={searchId} className="sr-only">
              {searchLabel}
            </FieldLabel>
            <SearchField
              id={searchId}
              value={query}
              onValueChange={onQueryChange}
              placeholder="Search document number or type"
              clearLabel={`Clear ${kind} document search`}
            />
          </Field>
          <p className="text-sm text-foreground/65">
            <bdi>{countLabel}</bdi>
          </p>
          {visibleRows.length ? (
            <>
              <RecordPanel className="hidden md:block">
                <Table className="w-full">
                  <TableHeader variant="muted">
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead variant="records" numeric>
                        Amount
                      </TableHead>
                      <TableHead variant="records" numeric>
                        Still owed
                      </TableHead>
                      <TableHead className="w-10">
                        <span className="sr-only">Open</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRows.map((row) => (
                      <TableRow key={`${row.document_id}:${row.entry_kind}`}>
                        <TableCell wrap>
                          <Link
                            to="/documents/$documentId"
                            params={{ documentId: row.document_id }}
                            className="font-medium underline-offset-4 hover:underline"
                          >
                            <bdi>{row.doc_number}</bdi>
                          </Link>
                          <span className="mt-0.5 block text-xs text-foreground/60">
                            <bdi dir="ltr">{formatPostedOn(row.posted_at)}</bdi>
                          </span>
                        </TableCell>
                        <TableCell wrap>
                          <span>{staffLabel(row.doc_type)}</span>
                          <span className="mt-0.5 block text-xs text-foreground/60">
                            {statementKindLabel(row.entry_kind)}
                          </span>
                        </TableCell>
                        <TableCell variant="records" numeric wrap>
                          <MoneyText value={row.amount} />
                        </TableCell>
                        <TableCell variant="records" numeric wrap>
                          <MoneyText value={row.open_amount} />
                        </TableCell>
                        <TableCell variant="records" numeric wrap>
                          <HugeiconsIcon
                            icon={ArrowRight01Icon}
                            size={17}
                            strokeWidth={1.8}
                            className="ms-auto rtl:rotate-180"
                            aria-hidden="true"
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </RecordPanel>
              <RecordPanel render={<ul />} divided className="md:hidden">
                {visibleRows.map((row) => (
                  <li key={`${row.document_id}:${row.entry_kind}`}>
                    <Link
                      to="/documents/$documentId"
                      params={{ documentId: row.document_id }}
                      aria-label={`Open ${row.doc_number}`}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium">
                          <bdi>{row.doc_number}</bdi>
                        </span>
                        <span className="mt-1 block text-xs text-foreground/65">
                          {staffLabel(row.doc_type)} ·{" "}
                          {statementKindLabel(row.entry_kind)}
                        </span>
                        <span className="mt-1 block text-xs text-foreground/60">
                          <bdi dir="ltr">{formatPostedOn(row.posted_at)}</bdi>
                        </span>
                      </span>
                      <span className="text-end tabular-nums">
                        <span className="block font-medium">
                          <MoneyText value={row.amount} />
                        </span>
                        <span className="mt-1 block text-xs text-foreground/65">
                          Open <MoneyText value={row.open_amount} />
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </RecordPanel>
            </>
          ) : (
            <Empty variant="compact">
              <EmptyHeader>
                <EmptyDescription>No matching documents.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onQueryChange("")}
                >
                  Clear search
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </>
      ) : (
        <Empty variant="compact">
          <EmptyHeader>
            <EmptyDescription>{emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  )
}

/**
 * Party-scoped statement lookup. Independent per-side drafts live above the
 * statement gate so a failed refetch and Retry keeps the same-party queries.
 * Callers key by party id, so a different party resets both drafts.
 */
export function PartyStatementAccounts({
  customerRows,
  supplierRows,
  showCustomerAccount,
  showSupplierAccount,
  statementPending,
  statementError,
  statementFetching,
  onRetryStatement,
  headingLevel = 3,
}: {
  customerRows: PartyStatementLine[]
  supplierRows: PartyStatementLine[]
  showCustomerAccount: boolean
  showSupplierAccount: boolean
  statementPending: boolean
  statementError: unknown
  statementFetching: boolean
  onRetryStatement: () => void
  headingLevel?: 2 | 3
}) {
  const [customerQuery, setCustomerQuery] = useState("")
  const [supplierQuery, setSupplierQuery] = useState("")
  return (
    <QueryGate
      isPending={statementPending}
      error={statementError}
      onRetry={onRetryStatement}
      isRetrying={statementFetching}
      recovery="Account activity could not be loaded. Check the connection and try again."
    >
      {showCustomerAccount ? (
        <PartyStatementSection
          kind="customer"
          title="Customer account"
          headingLevel={headingLevel}
          description="Unpaid invoices and deposits are listed separately."
          rows={customerRows}
          emptyDescription="No customer account activity yet."
          query={customerQuery}
          onQueryChange={setCustomerQuery}
        />
      ) : null}
      {showSupplierAccount ? (
        <PartyStatementSection
          kind="supplier"
          title="Supplier account"
          headingLevel={headingLevel}
          description="Unpaid purchases and advances are listed separately."
          rows={supplierRows}
          emptyDescription="No supplier account activity yet."
          query={supplierQuery}
          onQueryChange={setSupplierQuery}
        />
      ) : null}
    </QueryGate>
  )
}

function PartyBackLink({ to }: { to: "/customers" | "/suppliers" }) {
  const label = to === "/suppliers" ? "suppliers" : "customers"
  return (
    <Link
      to={to}
      className={buttonVariants({ variant: "ghost", size: "icon" })}
      aria-label={`Back to ${label}`}
    >
      <HugeiconsIcon
        icon={ArrowLeft01Icon}
        aria-hidden="true"
        className="rtl:rotate-180"
      />
    </Link>
  )
}

function PartyAccountPanel({
  party,
  books,
  presentation = "embedded",
  list,
}: {
  party: Party
  books: boolean
  presentation?: "embedded" | "page"
  /** The list the profile was opened from. */
  list?: PartyListRole
}) {
  const queryClient = useQueryClient()
  const newSale = useContext(NewSaleContext)
  const isMobile = useIsMobile()
  const backTo = partyListPath(party, list)
  const { user } = useAuth()
  const canEdit = can(user, "party_write")
  const [editOpen, setEditOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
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
  const customerGroups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books,
  })
  const statement = useQuery({
    queryKey: keys.partyStatement(party.id),
    queryFn: () => fetchPartyStatement(party.id),
    enabled: books,
  })
  const customerRows = (statement.data ?? []).filter((row) =>
    ["receivable", "customer_deposit"].includes(row.entry_kind)
  )
  const supplierRows = (statement.data ?? []).filter((row) =>
    ["payable", "supplier_advance"].includes(row.entry_kind)
  )
  const showCustomerAccount = party.is_customer || customerRows.length > 0
  const showSupplierAccount = party.is_supplier || supplierRows.length > 0
  // Active customers can be sold to, invoiced or quoted from their profile.
  const sellToParty = party.is_customer && party.is_active
  const canArchive = user?.role === "owner" && party.is_active

  // Opening a profile remembers it in the sidebar's Recent list; the More
  // menu can also pin it. Both use the list it was opened from as the way back.
  const navKind: NavMemoryKind =
    list ?? (party.is_customer ? "customer" : "supplier")
  const navEntry: NavMemoryEntry = {
    href: `/parties/${party.id}?from=${navKind}`,
    label: party.display_name,
    kind: navKind,
  }
  useRecordRecent(navEntry)
  const navMemory = useNavMemory()
  const pinned = navMemory.isPinned(navEntry.href)

  // Customer first: the sale opens with this customer already chosen. On a
  // phone profile it sits under the name, where the header has no room.
  const phonePage = presentation === "page" && isMobile
  const newSaleButton =
    sellToParty && newSale ? (
      <Button
        type="button"
        size={
          presentation === "page" && !phonePage ? "header-status" : "default"
        }
        className={cn(phonePage && "w-full")}
        aria-label={`New sale for ${party.display_name}`}
        onClick={() => newSale.sellTo(party.id)}
      >
        <HugeiconsIcon
          icon={ShoppingCart01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        New sale
      </Button>
    ) : null

  const actions = (
    <div className="flex shrink-0 items-center gap-2">
      {newSaleButton && !phonePage ? newSaleButton : null}
      {canEdit ? (
        <Button
          type="button"
          variant="outline"
          size={presentation === "page" ? "header-status" : "default"}
          aria-label="Edit details"
          onClick={() => setEditOpen(true)}
        >
          <HugeiconsIcon
            icon={PencilEdit01Icon}
            data-icon="inline-start"
            aria-hidden="true"
          />
          <span className={cn(presentation === "page" && "hidden md:inline")}>
            Edit details
          </span>
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="More actions"
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {sellToParty ? (
            <>
              <DropdownMenuGroup>
                <DropdownMenuItem
                  render={<Link {...newInvoiceLink(party.id)} />}
                >
                  New invoice
                </DropdownMenuItem>
                <DropdownMenuItem render={<Link {...newQuoteLink(party.id)} />}>
                  New quote
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          ) : null}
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
          {canArchive ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => setArchiveOpen(true)}>
                  Archive
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {user?.role === "owner" && !party.is_active ? (
        <Button
          type="button"
          variant="outline"
          disabled={restore.isPending}
          onClick={() => restore.mutate()}
        >
          Restore
        </Button>
      ) : null}
    </div>
  )

  return (
    <section
      aria-label={`${party.display_name} account`}
      className={cn(
        "flex min-w-0 flex-col gap-6",
        presentation === "embedded" && "p-4 lg:p-6"
      )}
    >
      {presentation === "page" ? (
        <>
          <WorkspaceToolbar
            title={<bdi>{party.display_name}</bdi>}
            titleProps={{ compact: true, wrapOnPhone: true }}
            leading={<PartyBackLink to={backTo} />}
            // Phones keep the row to Back, name, More and New sale: Edit
            // details and Restore move into More there.
            actions={
              isMobile ? null : (
                <>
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
                      <span className="hidden md:inline">Edit details</span>
                    </Button>
                  ) : null}
                  {user?.role === "owner" && !party.is_active ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={restore.isPending}
                      onClick={() => restore.mutate()}
                    >
                      Restore
                    </Button>
                  ) : null}
                </>
              )
            }
            moreLabel="More actions"
            moreActions={[
              ...(isMobile && canEdit
                ? [{ label: "Edit details", onSelect: () => setEditOpen(true) }]
                : []),
              ...(isMobile && user?.role === "owner" && !party.is_active
                ? [
                    {
                      label: "Restore",
                      disabled: restore.isPending,
                      onSelect: () => restore.mutate(),
                    },
                  ]
                : []),
              ...(sellToParty
                ? [
                    {
                      label: "New invoice",
                      render: <Link {...newInvoiceLink(party.id)} />,
                    },
                    {
                      label: "New quote",
                      render: <Link {...newQuoteLink(party.id)} />,
                    },
                  ]
                : []),
              {
                label: pinned ? "Unpin from sidebar" : "Pin to sidebar",
                onSelect: () =>
                  pinned
                    ? navMemory.unpin(navEntry.href)
                    : navMemory.pin(navEntry),
              },
              ...(canArchive
                ? [{ label: "Archive", onSelect: () => setArchiveOpen(true) }]
                : []),
            ]}
            primaryAction={
              sellToParty && newSale
                ? {
                    label: "New sale",
                    accessibleLabel: `New sale for ${party.display_name}`,
                    onClick: () => newSale.sellTo(party.id),
                  }
                : null
            }
          />
          <div className="flex flex-wrap items-center gap-3">
            <PartyRoleBadges party={party} />
            <PartyStatus active={party.is_active} />
          </div>
        </>
      ) : (
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <SectionTitle>
              <bdi>{party.display_name}</bdi>
            </SectionTitle>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <PartyRoleBadges party={party} />
              <PartyStatus active={party.is_active} />
            </div>
          </div>
          {actions}
        </header>
      )}
      <div className="min-w-0">
        {party.phone || party.email ? (
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {party.phone ? (
              <div>
                <dt className="text-xs font-medium text-foreground/60">
                  Phone
                </dt>
                <dd className="mt-1 text-foreground/80">{party.phone}</dd>
              </div>
            ) : null}
            {party.email ? (
              <div>
                <dt className="text-xs font-medium text-foreground/60">
                  Email
                </dt>
                <dd className="mt-1 break-all text-foreground/80">
                  {party.email}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            No primary phone or email recorded.
          </p>
        )}
        {party.legal_name ||
        party.address ||
        party.map_url ||
        party.contact_name ||
        party.contact_email ||
        party.contact_role ||
        party.contact_phone ? (
          <section
            className="mt-3 text-sm"
            aria-label="Current business details"
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              {partyProfileFields.map(({ name, label }) =>
                party[name] ? (
                  <div key={name}>
                    <dt className="text-xs font-medium text-foreground/60">
                      {party.entity_type === "company" &&
                      name === "contact_name"
                        ? "Contact person"
                        : label}
                    </dt>
                    <dd
                      dir="auto"
                      className="mt-1 break-words whitespace-pre-line text-foreground/80"
                    >
                      {name === "map_url" && party.map_url ? (
                        <a
                          href={party.map_url}
                          target="_blank"
                          rel="noreferrer"
                          className={buttonVariants({
                            variant: "link",
                            size: "text-link",
                          })}
                        >
                          {mapLinkLabel(party.map_url, party.address).label}
                        </a>
                      ) : (
                        party[name]
                      )}
                    </dd>
                  </div>
                ) : null
              )}
            </dl>
            <p className="mt-3 text-muted-foreground">
              Details as they are now. Saved invoices and sent quotes keep the
              details they had then.
            </p>
          </section>
        ) : null}
        <dl className="mt-3 text-sm">
          <div>
            <dt className="text-xs font-medium text-foreground/60">
              Added from
            </dt>
            <dd className="mt-1 text-foreground/80">
              {partySourceLabel(party.source_context)}
              {party.created_at ? ` · ${formatPostedOn(party.created_at)}` : ""}
            </dd>
          </div>
        </dl>
        {party.notes ? (
          <>
            <p className="mt-4 text-xs font-medium text-foreground/60">
              Internal note
            </p>
            <p className="mt-1 text-sm whitespace-pre-wrap text-foreground/80">
              {party.notes}
            </p>
          </>
        ) : null}
        {books ? (
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            {party.is_customer ? (
              <div>
                <dt className="text-xs font-medium text-foreground/60">
                  Customer pricing and terms
                </dt>
                <dd className="mt-1 text-foreground/80">
                  {party.customer_group_name ?? "Default or base price"} ·{" "}
                  {party.effective_customer_payment_terms_days === 0
                    ? "Due immediately"
                    : `${party.effective_customer_payment_terms_days} days`}
                </dd>
              </div>
            ) : null}
            {party.is_supplier ? (
              <div>
                <dt className="text-xs font-medium text-foreground/60">
                  Supplier terms
                </dt>
                <dd className="mt-1 text-foreground/80">
                  {party.effective_supplier_payment_terms_days === 0
                    ? "Due immediately"
                    : `${party.effective_supplier_payment_terms_days} days`}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        <div className="mt-3">
          <CopyableId value={party.id} label="Support reference" />
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <PartyActivity
          key={`${party.id}:activity`}
          partyId={party.id}
          headingLevel={presentation === "page" ? 2 : 3}
        />
        {books ? (
          <PartyStatementAccounts
            key={`${party.id}:accounts`}
            customerRows={customerRows}
            supplierRows={supplierRows}
            showCustomerAccount={showCustomerAccount}
            showSupplierAccount={showSupplierAccount}
            statementPending={statement.isPending}
            statementError={statement.error}
            statementFetching={statement.isFetching}
            onRetryStatement={() => void statement.refetch()}
            headingLevel={presentation === "page" ? 2 : 3}
          />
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
      </div>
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
      {user?.role === "owner" ? (
        <PartyArchiveDialog
          party={party}
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          onArchived={async () => {
            toast.success("Archived. Find it in Inactive.")
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: keys.parties }),
              queryClient.invalidateQueries({ queryKey: keys.party(party.id) }),
            ])
          }}
        />
      ) : null}
      {restore.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(restore.error)}
        </p>
      ) : null}
    </section>
  )
}

export type PartyListRole = "customer" | "supplier"

const LIST_COPY: Record<
  PartyListRole,
  {
    title: string
    plural: string
    add: string
    searchPlaceholder: string
    emptyDescription: string
  }
> = {
  customer: {
    title: "Customers",
    plural: "customers",
    add: "Add customer",
    searchPlaceholder: "Search name, phone or email",
    emptyDescription:
      "Add the people and businesses you sell to. Start a sale from a customer or add them during the sale.",
  },
  supplier: {
    title: "Suppliers",
    plural: "suppliers",
    add: "Add supplier",
    searchPlaceholder: "Search name, contact, phone or email",
    emptyDescription:
      "Add the companies and people you buy stock from. Purchases can also add a supplier as you go.",
  },
}

export function SuppliersPage() {
  return <PartyListPage role="supplier" />
}

/**
 * Customers and Suppliers are two lists over the same records: a shop that
 * buys from a customer adds the supplier role to that record instead of a
 * second copy, and it then appears on both lists.
 */
function PartyListPage({ role }: { role: PartyListRole }) {
  const copy = LIST_COPY[role]
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  // Adding, editing and importing follow the per-person contacts permission
  // (import stays with the books roles); customer groups are pricing.
  const canAdd = can(user, "party_write")
  const canImport = books && canAdd
  const canManageGroups = books && can(user, "catalog_write")
  const splitView = useSplitView()
  const queryClient = useQueryClient()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<PartyStatusFilter>("active")
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [customerGroupsOpen, setCustomerGroupsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [formKey, setFormKey] = useState(0)
  const tokens = useMemo(() => tokenizeSearch(search), [search])
  const inRole = useMemo(
    () => (parties.data ?? []).filter((party) => matchesRole(party, role)),
    [parties.data, role]
  )
  const rows = useMemo(
    () =>
      inRole.filter(
        (party) =>
          matchesPartySearch(party, tokens) &&
          party.is_active === (statusFilter === "active")
      ),
    [inRole, tokens, statusFilter]
  )
  // Total is scoped to the current status tab, matching `filtered`, which
  // only counts search as narrowing. Archived records never inflate the
  // active count (and vice versa).
  const total = useMemo(
    () =>
      inRole.filter((party) => party.is_active === (statusFilter === "active"))
        .length,
    [inRole, statusFilter]
  )
  // An explicit selection resolves only that ID. When the selected record is
  // absent from the current results the reader stays unavailable instead of
  // falling back to another account. Only an untouched (null) selection
  // keeps the initial first-row default. The ID is retained so the original
  // account returns if it reappears.
  const selectedParty =
    selectedPartyId === null
      ? (rows[0] ?? null)
      : (rows.find((party) => party.id === selectedPartyId) ?? null)
  const explicitPartyMissing =
    splitView && selectedPartyId !== null && selectedParty === null
  const filtered = tokens.length > 0

  function openAdd() {
    setFormKey((value) => value + 1)
    setSheetOpen(true)
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {canImport ? (
        <PartyImportSheet
          open={importOpen}
          onOpenChange={setImportOpen}
          onCommitted={async () => {
            await queryClient.invalidateQueries({ queryKey: keys.parties })
          }}
        />
      ) : null}
      <Tabs
        value={statusFilter}
        onValueChange={(value) => setStatusFilter(value as PartyStatusFilter)}
      >
        <WorkspaceToolbar
          title={copy.title}
          view={
            <TabsList variant="toolbar" aria-label="Filter by status">
              <TabsTrigger value="active">Active</TabsTrigger>
              <TabsTrigger value="inactive">Inactive</TabsTrigger>
            </TabsList>
          }
          search={{
            id: "party-search",
            label: `Search ${copy.plural}`,
            placeholder: copy.searchPlaceholder,
            shortPlaceholder: "Search",
            value: search,
            onValueChange: setSearch,
          }}
          moreActions={[
            ...(canImport
              ? [
                  {
                    label: "Import CSV or Excel",
                    onSelect: () => setImportOpen(true),
                  },
                ]
              : []),
            ...(canManageGroups && role === "customer"
              ? [
                  {
                    label: "Customer groups",
                    onSelect: () => setCustomerGroupsOpen(true),
                  },
                ]
              : []),
          ]}
          primaryAction={
            canAdd
              ? { label: copy.add, shortLabel: "Add", onClick: openAdd }
              : null
          }
        />
      </Tabs>
      <QueryGate
        isPending={parties.isPending}
        error={parties.error}
        onRetry={() => void parties.refetch()}
        isRetrying={parties.isFetching}
        recovery={`${copy.title} could not be loaded. Check the connection and try again.`}
      >
        {rows.length ? (
          <RecordPanel className="xl:grid xl:grid-cols-[minmax(20rem,0.38fr)_minmax(0,0.62fr)]">
            <PartyDirectory
              role={role}
              rows={rows}
              total={total}
              selectedPartyId={splitView ? (selectedParty?.id ?? null) : null}
              splitView={splitView}
              onSelect={setSelectedPartyId}
            />
            {splitView && selectedParty ? (
              <div className="min-w-0 border-t xl:border-s xl:border-t-0">
                <PartyAccountPanel
                  key={selectedParty.id}
                  party={selectedParty}
                  books={books}
                  list={role}
                />
              </div>
            ) : explicitPartyMissing ? (
              <div className="min-w-0 border-t p-4 lg:p-6 xl:border-s xl:border-t-0">
                <Empty variant="compact">
                  <EmptyHeader>
                    <EmptyTitle>Selected account unavailable</EmptyTitle>
                    <EmptyDescription>
                      This record is no longer in the current results. Choose a
                      listed record to view its account.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            ) : null}
          </RecordPanel>
        ) : (
          <Empty
            className="min-h-64"
            kind={inRole.length === 0 ? "nothing-yet" : "no-results"}
          >
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={UserGroupIcon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {inRole.length === 0
                  ? `No ${copy.plural} yet`
                  : `No ${statusFilter} ${copy.plural} found`}
              </EmptyTitle>
              <EmptyDescription>
                {inRole.length === 0
                  ? copy.emptyDescription
                  : "Try another name, phone, email or status."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {inRole.length === 0 ? (
                canAdd ? (
                  <Button type="button" onClick={openAdd}>
                    {copy.add}
                  </Button>
                ) : null
              ) : filtered ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSearch("")
                    setStatusFilter("active")
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setStatusFilter((current) =>
                      current === "active" ? "inactive" : "active"
                    )
                  }
                >
                  Show {statusFilter === "active" ? "inactive" : "active"}{" "}
                  {copy.plural}
                </Button>
              )}
            </EmptyContent>
          </Empty>
        )}
      </QueryGate>
      <PartyCreateSheet
        key={formKey}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        kind={role}
        books={books}
        existingParties={parties.data ?? []}
        onSelected={(partyId) => {
          setSearch("")
          setStatusFilter("active")
          setSelectedPartyId(partyId)
          toast.success(
            role === "customer" ? "Customer saved." : "Supplier saved."
          )
        }}
      />
      {canManageGroups && role === "customer" ? (
        <CustomerGroupsSheet
          open={customerGroupsOpen}
          onOpenChange={setCustomerGroupsOpen}
        />
      ) : null}
    </div>
  )
}

export function PartyDetailPage() {
  const { partyId } = useParams({ from: "/_app/parties/$partyId" })
  const { from } = useSearch({ from: "/_app/parties/$partyId" })
  return <PartyDetailView partyId={partyId} from={from} />
}

export function PartyDetailView({
  partyId,
  from,
}: {
  partyId: string
  /** The list the profile was opened from, for the way back. */
  from?: PartyListRole
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const party = useQuery({
    queryKey: keys.party(partyId),
    queryFn: () => fetchParty(partyId),
  })
  const backTo = partyListPath(party.data ?? null, from)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {!party.data ? (
        <>
          <WorkspaceToolbar
            title={backTo === "/suppliers" ? "Suppliers" : "Customers"}
            leading={<PartyBackLink to={backTo} />}
          />
        </>
      ) : null}
      <QueryGate
        isPending={party.isPending}
        error={party.error}
        onRetry={() => void party.refetch()}
        isRetrying={party.isFetching}
        recovery="This record could not be loaded. Check the connection and try again."
      >
        {party.data ? (
          <div className="min-w-0">
            <PartyAccountPanel
              key={party.data.id}
              party={party.data}
              books={books}
              presentation="page"
              list={from}
            />
          </div>
        ) : null}
      </QueryGate>
    </div>
  )
}

export function PartyEditSheet({
  party,
  open,
  onOpenChange,
  onSaved,
  books,
  customerGroups,
}: {
  party: Party
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
  books: boolean
  customerGroups: CustomerGroup[]
}) {
  const nameInputRef = useRef<HTMLInputElement>(null)
  const [entityType, setEntityType] = useState<PartyEntityType>(() =>
    partyEntityType(party)
  )
  const [commercialProfile, setCommercialProfile] = useState(() =>
    partyProfile(party)
  )
  const commercialErrors = partyProfileErrors(commercialProfile)
  const [name, setName] = useState(party.display_name)
  const [isCustomer, setIsCustomer] = useState(party.is_customer)
  const [isSupplier, setIsSupplier] = useState(party.is_supplier)
  const [notes, setNotes] = useState(party.notes)
  const [phone, setPhone] = useState(party.phone ?? "")
  const [email, setEmail] = useState(party.email ?? "")
  const [customerGroupId, setCustomerGroupId] = useState(
    party.customer_group_id ?? ""
  )
  const [customerTerms, setCustomerTerms] = useState(
    party.customer_payment_terms_days?.toString() ?? ""
  )
  const [supplierTerms, setSupplierTerms] = useState(
    party.supplier_payment_terms_days?.toString() ?? ""
  )
  const parsedCustomerTerms = parseTermsDays(customerTerms)
  const parsedSupplierTerms = parseTermsDays(supplierTerms)
  const savedProfile = partyProfile(party)
  const savedEntityType = partyEntityType(party)
  // Contact, group, pricing and terms live behind "More details": collapsed
  // until one holds a value or an error names it.
  const editDetailsHaveValue =
    phone.trim() !== "" ||
    email.trim() !== "" ||
    notes.trim() !== "" ||
    customerGroupId !== "" ||
    customerTerms.trim() !== "" ||
    supplierTerms.trim() !== "" ||
    Object.values(commercialProfile).some((value) => value.trim() !== "")
  const editDetailsHaveError =
    !parsedCustomerTerms.valid ||
    !parsedSupplierTerms.valid ||
    Object.keys(commercialErrors).length > 0
  const [editDetailsOpen, setEditDetailsOpen] = useState(false)
  const editDetailsExpanded =
    editDetailsOpen || editDetailsHaveValue || editDetailsHaveError
  const editDetailsNeedLatch = editDetailsHaveValue || editDetailsHaveError
  /* oxlint-disable react/set-state-in-effect -- latch More details open once a value or error reveals it */
  useEffect(() => {
    if (editDetailsNeedLatch) setEditDetailsOpen(true)
  }, [editDetailsNeedLatch])
  /* oxlint-enable react/set-state-in-effect */

  const save = useMutation({
    mutationFn: () =>
      updateParty(
        party.id,
        buildUpdatePartyPayload({
          displayName: name,
          entityType,
          isCustomer,
          isSupplier,
          phone,
          email,
          notes,
          profile: commercialProfile,
          books,
          customerGroupId,
          customerTermsDays: parsedCustomerTerms.value,
          supplierTermsDays: parsedSupplierTerms.value,
          baselineEntityType: savedEntityType,
          baselineProfile: savedProfile,
        })
      ),
    onSuccess: async () => {
      toast.success("Details updated")
      await onSaved()
    },
  })

  const dirty =
    entityType !== partyEntityType(party) ||
    name !== party.display_name ||
    isCustomer !== party.is_customer ||
    isSupplier !== party.is_supplier ||
    notes !== party.notes ||
    phone !== (party.phone ?? "") ||
    email !== (party.email ?? "") ||
    Object.keys(partyProfilePatch(commercialProfile, partyProfile(party)))
      .length > 0 ||
    (books &&
      (customerGroupId !== (party.customer_group_id ?? "") ||
        customerTerms !==
          (party.customer_payment_terms_days?.toString() ?? "") ||
        supplierTerms !==
          (party.supplier_payment_terms_days?.toString() ?? "")))
  const roleError = !isCustomer && !isSupplier
  const nameError = name.trim() === ""

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`Edit ${party.display_name}`}
      initialFocusRef={nameInputRef}
      dirty={dirty}
      pending={save.isPending}
      footer={
        <Button
          type="button"
          disabled={
            save.isPending ||
            roleError ||
            nameError ||
            !parsedCustomerTerms.valid ||
            !parsedSupplierTerms.valid ||
            Object.keys(commercialErrors).length > 0
          }
          onClick={() => save.mutate()}
        >
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      }
    >
      <FieldGroup density="comfortable">
        <PartyEntityFields
          idPrefix="edit-party"
          partyLabel={isSupplier && !isCustomer ? "supplier" : "buyer"}
          value={entityType}
          onChange={setEntityType}
          disabled={save.isPending}
        />
        <Field data-invalid={nameError || undefined}>
          <FieldLabel htmlFor="edit-name">
            {partyNameLabel(entityType)}
          </FieldLabel>
          <Input
            ref={nameInputRef}
            id="edit-name"
            aria-invalid={nameError}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          {nameError ? (
            <FieldError
              errors={[
                { message: `${partyNameLabel(entityType)} is required` },
              ]}
            />
          ) : null}
        </Field>
        <FieldSet data-invalid={roleError || undefined} density="compact">
          <FieldLegend variant="label">Roles</FieldLegend>
          <Field orientation="horizontal">
            <Checkbox
              id="edit-customer"
              checked={isCustomer}
              onCheckedChange={(checked) => setIsCustomer(checked === true)}
            />
            <FieldLabel htmlFor="edit-customer">Customer</FieldLabel>
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="edit-supplier"
              checked={isSupplier}
              onCheckedChange={(checked) => setIsSupplier(checked === true)}
            />
            <FieldLabel htmlFor="edit-supplier">Supplier</FieldLabel>
          </Field>
          {roleError ? (
            <p role="alert" className="text-sm text-destructive">
              Choose Customer, Supplier, or both.
            </p>
          ) : null}
        </FieldSet>
        <Collapsible
          open={editDetailsExpanded}
          onOpenChange={setEditDetailsOpen}
        >
          <CollapsibleTrigger
            render={<Button type="button" variant="ghost" size="sm" />}
          >
            More details
          </CollapsibleTrigger>
          <CollapsibleContent>
            <FieldGroup density="comfortable">
              <PartyProfileFields
                entityType={entityType}
                disabled={save.isPending}
                idPrefix="edit-profile"
                value={commercialProfile}
                onChange={setCommercialProfile}
              />
              <FieldSet density="form">
                <FieldLegend variant="label">Contact</FieldLegend>
                <Field>
                  <FieldLabel htmlFor="edit-phone">Phone</FieldLabel>
                  <Input
                    id="edit-phone"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    maxLength={32}
                    onChange={(event) => setPhone(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="edit-email">Email</FieldLabel>
                  <Input
                    id="edit-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    maxLength={254}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </Field>
              </FieldSet>
              {books ? (
                <FieldSet density="form">
                  <FieldLegend variant="label">
                    Pricing and payment terms
                  </FieldLegend>
                  {isCustomer ? (
                    <>
                      <Field>
                        <FieldLabel htmlFor="edit-customer-group">
                          Customer group
                        </FieldLabel>
                        <AppSelect
                          id="edit-customer-group"
                          value={customerGroupId}
                          onChange={setCustomerGroupId}
                          placeholder="Default or base price"
                          clearLabel="Default or base price"
                          options={customerGroups
                            .filter((group) => group.is_active)
                            .map((group) => ({
                              value: group.id,
                              label: group.name,
                            }))}
                        />
                      </Field>
                      <Field
                        data-invalid={!parsedCustomerTerms.valid || undefined}
                      >
                        <FieldLabel htmlFor="edit-customer-terms">
                          Customer terms override (days)
                        </FieldLabel>
                        <Input
                          id="edit-customer-terms"
                          value={customerTerms}
                          onChange={(event) =>
                            setCustomerTerms(event.target.value)
                          }
                          inputMode="numeric"
                          placeholder="Inherit group"
                          aria-invalid={!parsedCustomerTerms.valid}
                        />
                      </Field>
                    </>
                  ) : null}
                  {isSupplier ? (
                    <Field
                      data-invalid={!parsedSupplierTerms.valid || undefined}
                    >
                      <FieldLabel htmlFor="edit-supplier-terms">
                        Supplier payment terms (days)
                      </FieldLabel>
                      <Input
                        id="edit-supplier-terms"
                        value={supplierTerms}
                        onChange={(event) =>
                          setSupplierTerms(event.target.value)
                        }
                        inputMode="numeric"
                        placeholder="Due immediately"
                        aria-invalid={!parsedSupplierTerms.valid}
                      />
                    </Field>
                  ) : null}
                </FieldSet>
              ) : null}
              <Field>
                <FieldLabel htmlFor="edit-notes">Notes</FieldLabel>
                <Textarea
                  id="edit-notes"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
                <FieldDescription>Internal staff notes only.</FieldDescription>
              </Field>
            </FieldGroup>
          </CollapsibleContent>
        </Collapsible>
        {save.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(save.error)}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}
