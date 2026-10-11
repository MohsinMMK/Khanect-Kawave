import { PartyEntityFields, type PartyEntityType } from "./party-entity-fields"
import { PartyProfileFields } from "./party-profile-fields"
import {
  emptyPartyProfile,
  partyNameLabel,
  partyProfile,
  partyEntityType,
  partyProfileErrors,
  partyProfileFields,
  partyProfilePatch,
} from "@/lib/party-profile"
import { useBusinessAction } from "@/lib/use-business-action"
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
  MoreVerticalIcon,
  PencilEdit01Icon,
  UserBlock01Icon,
  UserCheck01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useForm } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link, useParams } from "@tanstack/react-router"
import { toast } from "sonner"

import { CopyableId } from "@/components/copyable-id"
import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import {
  errorMessage,
  requiredTrimmed,
  toFieldErrors,
} from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { SidebarTrigger } from "@/components/ui/sidebar"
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { Textarea } from "@/components/ui/textarea"
import {
  createParty,
  fetchCustomerGroups,
  fetchParties,
  fetchParty,
  fetchPartyStatement,
  restoreParty,
  updateParty,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { staffLabel } from "@/lib/staff-labels"
import type { CustomerGroup, Party, PartyStatementLine } from "@/lib/types"
import { cn } from "@/lib/utils"

import { CustomerGroupsSheet } from "./customer-groups-sheet"
import {
  buildCreatePartyPayload,
  buildUpdatePartyPayload,
} from "./party-request"
import { PartyActivity } from "./party-activity"
import { PartyArchiveDialog } from "./party-archive-dialog"
import { matchesPartySearch, tokenizeSearch } from "./party-search"

type PartyRoleFilter = "all" | "customer" | "supplier"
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

const ROLE_FILTERS: { value: PartyRoleFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "customer", label: "Customer" },
  { value: "supplier", label: "Supplier" },
]

function matchesRole(party: Party, role: PartyRoleFilter): boolean {
  if (role === "customer") return party.is_customer
  if (role === "supplier") return party.is_supplier
  return true
}

function compactRoleLabel(party: Party): string {
  if (party.is_customer && party.is_supplier) return "Both"
  if (party.is_customer) return "Customer"
  return "Supplier"
}

function partySourceLabel(source: Party["source_context"]): string {
  if (source === "sale") return "Sale"
  if (source === "purchase") return "Purchase"
  if (source === "trade_in") return "Trade-in"
  if (source === "import") return "Import"
  return "Directory"
}

function PartyRoleBadges({ party }: { party: Party }) {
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

function PartyRoleBadge({ party }: { party: Party }) {
  return (
    <Badge
      variant={
        party.is_supplier && !party.is_customer ? "outline" : "secondary"
      }
    >
      {compactRoleLabel(party)}
    </Badge>
  )
}

function PartyStatus({ active }: { active: boolean }) {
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
  selected,
  splitView,
  onSelect,
}: {
  party: Party
  selected: boolean
  splitView: boolean
  onSelect: (partyId: string) => void
}) {
  "use memo"

  const content = (
    <>
      <span className="min-w-0">
        <span className="block font-medium break-words">
          <bdi>{party.display_name}</bdi>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <PartyRoleBadge party={party} />
        </span>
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
  rows,
  total,
  selectedPartyId,
  splitView,
  onSelect,
}: {
  rows: Party[]
  total: number
  selectedPartyId: string | null
  splitView: boolean
  onSelect: (partyId: string) => void
}) {
  const countLabel =
    rows.length === total
      ? `${rows.length} ${rows.length === 1 ? "record" : "records"}`
      : `${rows.length} of ${total} ${total === 1 ? "record" : "records"}`
  return (
    <section aria-label="Customers and suppliers" className="min-w-0">
      <header className="flex min-h-14 items-center border-b px-4">
        <h2 className="font-heading text-base font-semibold">
          <bdi>{countLabel}</bdi>
        </h2>
      </header>
      <ul className="divide-y">
        {rows.map((party) => (
          <li key={party.id}>
            <PartyDirectoryRow
              party={party}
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
  const Heading = headingLevel === 2 ? "h2" : "h3"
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
        <Heading className="font-heading text-lg font-semibold tracking-tight">
          {title}
        </Heading>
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
                        Outstanding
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
function PartyStatementAccounts({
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

function PartyBackLink({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      to="/parties"
      className={buttonVariants({
        variant: "ghost",
        size: compact ? "icon" : "sm",
      })}
      aria-label="Back to customers and suppliers"
    >
      <HugeiconsIcon
        icon={ArrowLeft01Icon}
        data-icon={compact ? undefined : "inline-start"}
        aria-hidden="true"
        className="rtl:rotate-180"
      />
      {!compact ? "Back to list" : null}
    </Link>
  )
}

function PartyAccountPanel({
  party,
  books,
  presentation = "embedded",
}: {
  party: Party
  books: boolean
  presentation?: "embedded" | "page"
}) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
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
  // Active customers can be invoiced or quoted straight from their profile.
  const sellToParty = party.is_customer && party.is_active
  const canArchive = user?.role === "owner" && party.is_active

  const actions = (
    <div className="flex shrink-0 items-center gap-2">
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
      {sellToParty || canArchive ? (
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
            <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {sellToParty ? (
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
            ) : null}
            {sellToParty && canArchive ? <DropdownMenuSeparator /> : null}
            {canArchive ? (
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={() => setArchiveOpen(true)}>
                  Archive
                </DropdownMenuItem>
              </DropdownMenuGroup>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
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
    </div>
  )

  return (
    <section
      aria-label={`${party.display_name} account`}
      className={cn(
        "flex min-w-0 flex-col gap-6",
        presentation === "embedded" && "p-5 lg:p-6"
      )}
    >
      {presentation === "page" ? (
        <>
          <div className="hidden md:flex md:items-center">
            <PartyBackLink />
          </div>
          <CenteredWorkspaceHeader
            title={<bdi>{party.display_name}</bdi>}
            leading={<PartyBackLink compact />}
            trailing={actions}
          />
          <div className="flex flex-wrap items-center gap-3">
            <PartyRoleBadges party={party} />
            <PartyStatus active={party.is_active} />
          </div>
        </>
      ) : (
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">
              <bdi>{party.display_name}</bdi>
            </h2>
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
        party.contact_name ||
        party.contact_email ||
        party.contact_role ? (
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
                      {party[name]}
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
              Account documents are for the owner and accountant. Cashiers can
              edit names, contact details and roles.
            </AlertDescription>
          </Alert>
        )}
      </div>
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

export function PartiesListPage() {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const splitView = useSplitView()
  const queryClient = useQueryClient()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const customerGroups = useQuery({
    queryKey: keys.customerGroups,
    queryFn: fetchCustomerGroups,
    enabled: books,
  })
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<PartyRoleFilter>("all")
  const [statusFilter, setStatusFilter] = useState<PartyStatusFilter>("active")
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [customerGroupsOpen, setCustomerGroupsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [formKey, setFormKey] = useState(0)
  const tokens = useMemo(() => tokenizeSearch(search), [search])
  const rows = useMemo(
    () =>
      (parties.data ?? []).filter(
        (party) =>
          matchesPartySearch(party, tokens) &&
          matchesRole(party, roleFilter) &&
          party.is_active === (statusFilter === "active")
      ),
    [parties.data, tokens, roleFilter, statusFilter]
  )
  // Total is scoped to the current status tab, matching `filtered`, which
  // only counts search and role as narrowing. Archived parties never inflate
  // the active count (and vice versa).
  const total = useMemo(
    () =>
      (parties.data ?? []).filter(
        (party) => party.is_active === (statusFilter === "active")
      ).length,
    [parties.data, statusFilter]
  )
  // An explicit selection resolves only that ID. When the selected party is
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
  const filtered = tokens.length > 0 || roleFilter !== "all"

  function openAdd() {
    setFormKey((value) => value + 1)
    setSheetOpen(true)
  }

  const addButton = (
    <Button type="button" onClick={openAdd}>
      Add customer or supplier
    </Button>
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {books ? (
        <PartyImportSheet
          open={importOpen}
          onOpenChange={setImportOpen}
          onCommitted={async () => {
            await queryClient.invalidateQueries({ queryKey: keys.parties })
          }}
        />
      ) : null}
      <CenteredWorkspaceHeader
        title="Customers & suppliers"
        leading={<SidebarTrigger className="size-11 shrink-0" />}
        trailing={
          books ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="More"
                    className="shrink-0"
                  />
                }
              >
                <HugeiconsIcon icon={MoreVerticalIcon} aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => setImportOpen(true)}>
                    Import CSV or Excel
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setCustomerGroupsOpen(true)}>
                    Customer groups
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
      <div className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center">
        <div className="flex min-w-0 items-center gap-3 xl:flex-1">
          <Field className="min-w-0 flex-1">
            <FieldLabel htmlFor="party-search" className="sr-only">
              Search by name, contact, or address
            </FieldLabel>
            <SearchField
              id="party-search"
              value={search}
              onValueChange={setSearch}
              placeholder="Search names, contacts, addresses"
              clearLabel="Clear search"
            />
          </Field>
          <div className="shrink-0">{addButton}</div>
        </div>
        <div className="flex min-w-0 items-center gap-2 xl:shrink-0 xl:gap-3">
          <Tabs
            value={roleFilter}
            className="min-w-0 flex-1 sm:flex-none"
            onValueChange={(value) => setRoleFilter(value as PartyRoleFilter)}
          >
            <TabsList
              aria-label="Filter by role"
              className="w-full max-xl:h-11"
            >
              {ROLE_FILTERS.map((filter) => (
                <TabsTrigger
                  key={filter.value}
                  value={filter.value}
                  variant="role-filter"
                >
                  {filter.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Tabs
            value={statusFilter}
            className="shrink-0"
            onValueChange={(value) =>
              setStatusFilter(value as PartyStatusFilter)
            }
          >
            <TabsList aria-label="Filter by status" variant="status-filter">
              {(["active", "inactive"] as const).map((status) => {
                const active = status === "active"
                const label = active ? "Active" : "Inactive"
                return (
                  <Tooltip key={status}>
                    <TooltipTrigger
                      render={
                        <TabsTrigger
                          value={status}
                          aria-label={label}
                          variant="status-filter"
                        >
                          <HugeiconsIcon
                            icon={active ? UserCheck01Icon : UserBlock01Icon}
                            aria-hidden="true"
                            className={
                              active ? "text-success" : "text-muted-foreground"
                            }
                          />
                          <span className="hidden xl:inline">{label}</span>
                        </TabsTrigger>
                      }
                    />
                    <TooltipContent side="bottom">
                      {label} parties
                    </TooltipContent>
                  </Tooltip>
                )
              })}
            </TabsList>
          </Tabs>
        </div>
      </div>
      <QueryGate
        isPending={parties.isPending}
        error={parties.error}
        onRetry={() => void parties.refetch()}
        isRetrying={parties.isFetching}
        recovery="Customers and suppliers could not be loaded. Check the connection and try again."
      >
        {rows.length ? (
          <RecordPanel className="xl:grid xl:grid-cols-[minmax(20rem,0.38fr)_minmax(0,0.62fr)]">
            <PartyDirectory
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
                />
              </div>
            ) : explicitPartyMissing ? (
              <div className="min-w-0 border-t p-5 lg:p-6 xl:border-s xl:border-t-0">
                <Empty variant="compact">
                  <EmptyHeader>
                    <EmptyTitle>Selected account unavailable</EmptyTitle>
                    <EmptyDescription>
                      This customer or supplier is no longer in the current
                      results. Choose a listed record to view its account.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            ) : null}
          </RecordPanel>
        ) : (
          <Empty
            className="min-h-64"
            kind={
              (parties.data ?? []).length === 0 ? "nothing-yet" : "no-results"
            }
          >
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={UserGroupIcon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {(parties.data ?? []).length === 0
                  ? "No customers or suppliers"
                  : `No ${statusFilter} customers or suppliers found`}
              </EmptyTitle>
              <EmptyDescription>
                {(parties.data ?? []).length === 0
                  ? "Add a customer or supplier. The same person or shop can be both."
                  : "Try another name, contact, address, role, or status."}
              </EmptyDescription>
            </EmptyHeader>
            {(parties.data ?? []).length > 0 ? (
              <EmptyContent>
                {filtered ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSearch("")
                      setRoleFilter("all")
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
                    parties
                  </Button>
                )}
              </EmptyContent>
            ) : null}
          </Empty>
        )}
      </QueryGate>
      <PartyCreateSheet
        key={formKey}
        open={sheetOpen}
        books={books}
        customerGroups={customerGroups.data ?? []}
        onOpenChange={(open) => {
          setSheetOpen(open)
          if (!open) setFormKey((value) => value + 1)
        }}
        onCreated={async (partyId) => {
          void queryClient.invalidateQueries({ queryKey: keys.parties })
          setSearch("")
          setRoleFilter("all")
          setStatusFilter("active")
          setSelectedPartyId(partyId)
          setSheetOpen(false)
          setFormKey((value) => value + 1)
        }}
      />
      {books ? (
        <CustomerGroupsSheet
          open={customerGroupsOpen}
          onOpenChange={setCustomerGroupsOpen}
        />
      ) : null}
    </div>
  )
}

function PartyCreateSheet({
  open,
  onOpenChange,
  onCreated,
  books,
  customerGroups,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (partyId: string) => Promise<void>
  books: boolean
  customerGroups: CustomerGroup[]
}) {
  const businessAction = useBusinessAction()

  const [error, setError] = useState<string | null>(null)
  const [createdParty, setCreatedParty] = useState<{
    id: string
    name: string
  } | null>(null)
  const [customerGroupId, setCustomerGroupId] = useState("")
  const [customerTerms, setCustomerTerms] = useState("")
  const [supplierTerms, setSupplierTerms] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [notes, setNotes] = useState("")
  const nameInputRef = useRef<HTMLInputElement>(null)
  const savedHeadingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!createdParty) return
    const timer = window.setTimeout(() => savedHeadingRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [createdParty])
  const [entityType, setEntityType] = useState<PartyEntityType>("person")
  const [commercialProfile, setCommercialProfile] = useState(emptyPartyProfile)
  const commercialErrors = partyProfileErrors(commercialProfile)
  const parsedCustomerTerms = parseTermsDays(customerTerms)
  const parsedSupplierTerms = parseTermsDays(supplierTerms)
  // Contact, group, pricing and terms live behind "More details": collapsed
  // until one holds a value or an error names it.
  const detailsHaveValue =
    phone.trim() !== "" ||
    email.trim() !== "" ||
    notes.trim() !== "" ||
    customerGroupId !== "" ||
    customerTerms.trim() !== "" ||
    supplierTerms.trim() !== "" ||
    Object.values(commercialProfile).some((value) => value.trim() !== "")
  const detailsHaveError =
    !parsedCustomerTerms.valid ||
    !parsedSupplierTerms.valid ||
    Object.keys(commercialErrors).length > 0
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsExpanded = detailsOpen || detailsHaveValue || detailsHaveError
  const detailsNeedLatch = detailsHaveValue || detailsHaveError
  /* oxlint-disable react/set-state-in-effect -- latch More details open once a value or error reveals it */
  useEffect(() => {
    if (detailsNeedLatch) setDetailsOpen(true)
  }, [detailsNeedLatch])
  /* oxlint-enable react/set-state-in-effect */
  const form = useForm({
    defaultValues: {
      display_name: "",
      is_customer: true,
      is_supplier: false,
    },
    onSubmit: async ({ value }) => {
      setError(null)
      if (Object.keys(commercialErrors).length) return
      try {
        const created = await businessAction(() =>
          createParty(
            buildCreatePartyPayload({
              displayName: value.display_name,
              entityType,
              isCustomer: value.is_customer,
              isSupplier: value.is_supplier,
              phone,
              email,
              notes,
              profile: commercialProfile,
              books,
              customerGroupId,
              customerTermsDays: parsedCustomerTerms.value,
              supplierTermsDays: parsedSupplierTerms.value,
            })
          )
        )
        setCreatedParty({ id: created.id, name: value.display_name.trim() })
      } catch (err) {
        setError(errorMessage(err))
      }
    },
  })

  function addAnother() {
    form.reset()
    setEntityType("person")
    setCommercialProfile(emptyPartyProfile)
    setCustomerGroupId("")
    setCustomerTerms("")
    setSupplierTerms("")
    setPhone("")
    setEmail("")
    setNotes("")
    setError(null)
    setCreatedParty(null)
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add customer or supplier"
      initialFocusRef={nameInputRef}
      dirty={
        entityType !== "person" ||
        form.state.values.display_name.trim() !== "" ||
        !form.state.values.is_customer ||
        form.state.values.is_supplier ||
        customerGroupId !== "" ||
        customerTerms !== "" ||
        supplierTerms !== "" ||
        phone !== "" ||
        email !== "" ||
        notes !== "" ||
        Object.values(commercialProfile).some(Boolean)
      }
      pending={form.state.isSubmitting}
      footer={
        createdParty ? null : (
          <form.Subscribe
            selector={(state) =>
              [
                state.values.is_customer,
                state.values.is_supplier,
                state.isSubmitting,
              ] as const
            }
          >
            {([isCustomer, isSupplier, isSubmitting]) => (
              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  (!isCustomer && !isSupplier) ||
                  !parsedCustomerTerms.valid ||
                  !parsedSupplierTerms.valid ||
                  Object.keys(commercialErrors).length > 0
                }
              >
                {isSubmitting ? "Saving…" : "Save"}
              </Button>
            )}
          </form.Subscribe>
        )
      }
      form={{
        onSubmit: (event) => {
          event.preventDefault()
          void form.handleSubmit()
        },
      }}
    >
      {createdParty ? (
        <section
          aria-labelledby="party-saved-title"
          className="flex flex-col gap-4"
        >
          <div>
            <h2
              id="party-saved-title"
              ref={savedHeadingRef}
              tabIndex={-1}
              className="font-heading text-lg font-semibold outline-none"
            >
              {createdParty.name} saved
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              They can now be chosen in sales, purchases and documents.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => void onCreated(createdParty.id)}
            >
              View details
            </Button>
            <Button type="button" variant="outline" onClick={addAnother}>
              Add another
            </Button>
          </div>
        </section>
      ) : (
        <FieldGroup density="comfortable">
          <PartyEntityFields
            idPrefix="party"
            value={entityType}
            onChange={setEntityType}
            disabled={form.state.isSubmitting}
          />
          <form.Field
            name="display_name"
            validators={{
              onSubmit: ({ value }) =>
                requiredTrimmed(value, partyNameLabel(entityType)),
            }}
          >
            {(field) => (
              <Field
                data-invalid={field.state.meta.errors.length > 0 || undefined}
              >
                <FieldLabel htmlFor="party-name">
                  {partyNameLabel(entityType)}
                </FieldLabel>
                <Input
                  ref={nameInputRef}
                  id="party-name"
                  aria-invalid={field.state.meta.errors.length > 0}
                  value={field.state.value}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError errors={toFieldErrors(field.state.meta.errors)} />
              </Field>
            )}
          </form.Field>
          <FieldSet aria-describedby="party-role-error" density="compact">
            <FieldLegend variant="label">Roles</FieldLegend>
            <form.Field name="is_customer">
              {(field) => (
                <Field orientation="horizontal">
                  <Checkbox
                    id="party-customer"
                    checked={field.state.value}
                    onCheckedChange={(checked) =>
                      field.handleChange(checked === true)
                    }
                  />
                  <FieldLabel htmlFor="party-customer">Customer</FieldLabel>
                </Field>
              )}
            </form.Field>
            <form.Field name="is_supplier">
              {(field) => (
                <Field orientation="horizontal">
                  <Checkbox
                    id="party-supplier"
                    checked={field.state.value}
                    onCheckedChange={(checked) =>
                      field.handleChange(checked === true)
                    }
                  />
                  <FieldLabel htmlFor="party-supplier">Supplier</FieldLabel>
                </Field>
              )}
            </form.Field>
            <form.Subscribe
              selector={(state) =>
                [state.values.is_customer, state.values.is_supplier] as const
              }
            >
              {([isCustomer, isSupplier]) =>
                !isCustomer && !isSupplier ? (
                  <p
                    id="party-role-error"
                    role="alert"
                    className="text-sm text-destructive"
                  >
                    Choose Customer, Supplier, or both.
                  </p>
                ) : null
              }
            </form.Subscribe>
          </FieldSet>
          <Collapsible open={detailsExpanded} onOpenChange={setDetailsOpen}>
            <CollapsibleTrigger
              render={<Button type="button" variant="ghost" size="sm" />}
            >
              More details
            </CollapsibleTrigger>
            <CollapsibleContent>
              <FieldGroup density="comfortable">
                <PartyProfileFields
                  entityType={entityType}
                  disabled={form.state.isSubmitting}
                  idPrefix="party-profile"
                  value={commercialProfile}
                  onChange={setCommercialProfile}
                />
                <FieldSet density="form">
                  <FieldLegend variant="label">Contact</FieldLegend>
                  <Field>
                    <FieldLabel htmlFor="party-phone">Phone</FieldLabel>
                    <Input
                      id="party-phone"
                      type="tel"
                      autoComplete="tel"
                      value={phone}
                      maxLength={32}
                      onChange={(event) => setPhone(event.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="party-email">Email</FieldLabel>
                    <Input
                      id="party-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      maxLength={254}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </Field>
                </FieldSet>
                <Field>
                  <FieldLabel htmlFor="party-notes">Internal note</FieldLabel>
                  <Textarea
                    id="party-notes"
                    value={notes}
                    maxLength={2000}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                </Field>
                {books ? (
                  <FieldSet density="form">
                    <FieldLegend variant="label">
                      Pricing and payment terms
                    </FieldLegend>
                    <form.Subscribe
                      selector={(state) => state.values.is_customer}
                    >
                      {(isCustomer) =>
                        isCustomer ? (
                          <>
                            <Field>
                              <FieldLabel htmlFor="party-customer-group">
                                Customer group
                              </FieldLabel>
                              <AppSelect
                                id="party-customer-group"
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
                              data-invalid={
                                !parsedCustomerTerms.valid || undefined
                              }
                            >
                              <FieldLabel htmlFor="party-customer-terms">
                                Customer terms override (days)
                              </FieldLabel>
                              <Input
                                id="party-customer-terms"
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
                        ) : null
                      }
                    </form.Subscribe>
                    <form.Subscribe
                      selector={(state) => state.values.is_supplier}
                    >
                      {(isSupplier) =>
                        isSupplier ? (
                          <Field
                            data-invalid={
                              !parsedSupplierTerms.valid || undefined
                            }
                          >
                            <FieldLabel htmlFor="party-supplier-terms">
                              Supplier payment terms (days)
                            </FieldLabel>
                            <Input
                              id="party-supplier-terms"
                              value={supplierTerms}
                              onChange={(event) =>
                                setSupplierTerms(event.target.value)
                              }
                              inputMode="numeric"
                              placeholder="Due immediately"
                              aria-invalid={!parsedSupplierTerms.valid}
                            />
                          </Field>
                        ) : null
                      }
                    </form.Subscribe>
                  </FieldSet>
                ) : null}
              </FieldGroup>
            </CollapsibleContent>
          </Collapsible>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </FieldGroup>
      )}
    </FormSheet>
  )
}

export function PartyDetailPage() {
  const { partyId } = useParams({ from: "/_app/parties/$partyId" })
  return <PartyDetailView partyId={partyId} />
}

export function PartyDetailView({ partyId }: { partyId: string }) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const party = useQuery({
    queryKey: keys.party(partyId),
    queryFn: () => fetchParty(partyId),
  })

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {!party.data ? (
        <>
          <div className="hidden md:flex md:items-center">
            <PartyBackLink />
          </div>
          <CenteredWorkspaceHeader
            title="Customers & suppliers"
            leading={<PartyBackLink compact />}
          />
        </>
      ) : null}
      <QueryGate
        isPending={party.isPending}
        error={party.error}
        onRetry={() => void party.refetch()}
        isRetrying={party.isFetching}
        recovery="This customer or supplier could not be loaded. Check the connection and try again."
      >
        {party.data ? (
          <div className="min-w-0">
            <PartyAccountPanel
              key={party.data.id}
              party={party.data}
              books={books}
              presentation="page"
            />
          </div>
        ) : null}
      </QueryGate>
    </div>
  )
}

function PartyEditSheet({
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
