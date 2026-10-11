import { useBusinessAction } from "@/lib/use-business-action"
import { businessQueryKey } from "@/lib/session-runtime"
import { LoadMoreRecords } from "@/components/load-more-records"
import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField as SharedSearchField } from "@/components/search-field"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ArrowDown01Icon,
  Cancel01Icon,
  MoreVerticalIcon,
  Package01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { CopyableId } from "@/components/copyable-id"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  createWarrantyClaim,
  createWarrantyPolicy,
  fetchWarrantyClaim,
  fetchWarrantyClaimPage,
  fetchWarrantyPolicies,
  fetchWarrantySnapshotPage,
  patchWarrantyClaim,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { staffLabel } from "@/lib/staff-labels"
import type {
  DeviceView,
  DeviceWarrantyView,
  WarrantyClaim,
  WarrantyClaimPage,
  WarrantyPolicy,
  WarrantySnapshotPage,
  WarrantySnapshotPageRecord,
} from "@/lib/types"
import { cn } from "@/lib/utils"

type WarrantyTab = "claims" | "devices" | "policies"
type ClaimStatusFilter = "all" | "open" | "noted" | "closed"
type ClaimStatus = Exclude<ClaimStatusFilter, "all">
type DeviceIdentity = Pick<DeviceView, "id" | "identifiers">
type ClaimRecord = {
  claim: WarrantyClaim
  snapshot: DeviceWarrantyView | null
  device: DeviceIdentity | null
}

const WARRANTY_SNAPSHOT_STATUSES: { value: string; label: string }[] = [
  { value: "none", label: "None" },
  { value: "active", label: "Active" },
  { value: "expired", label: "Expired" },
  { value: "voided", label: "Voided" },
]

const CLAIM_STATUSES: { value: ClaimStatus; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "noted", label: "Reviewed" },
  { value: "closed", label: "Closed" },
]

function isClaimStatus(value: string): value is ClaimStatus {
  return CLAIM_STATUSES.some((option) => option.value === value)
}

function WarrantyStatusBadge({ value }: { value: string }) {
  const label = value
    .split("_")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ")
  return (
    <Badge variant={value === "active" ? "success" : "outline"}>
      {label || "Unknown"}
    </Badge>
  )
}

function ClaimStatusBadge({ value }: { value: string }) {
  return (
    <Badge
      variant={
        value === "open"
          ? "warning"
          : value === "noted"
            ? "secondary"
            : "outline"
      }
    >
      {staffLabel(value)}
    </Badge>
  )
}

function formatDate(value: string | null): string {
  if (!value) return "Not recorded"
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date)
}

function formatClaimDate(value: string | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Qatar",
  }).format(date)
}

function formatIdentifier(
  identifier: DeviceView["identifiers"][number]
): string {
  const scope = identifier.manufacturer_scope?.trim()
  return `${staffLabel(identifier.identifier_type)} ${identifier.value}${scope ? ` · ${scope}` : ""}`
}

function deviceLabel(device: DeviceIdentity | null): string {
  if (!device) return "Unknown device"
  return device.identifiers.length
    ? device.identifiers.map(formatIdentifier).join(" / ")
    : "Device with no IMEI or serial number"
}

function primaryDeviceLabel(device: DeviceIdentity | null): string {
  const identifier = device?.identifiers[0]
  return identifier
    ? `${staffLabel(identifier.identifier_type)} ${identifier.value}`
    : device
      ? "Device with no IMEI or serial number"
      : "Unknown device"
}

function claimSearchText(record: ClaimRecord): string {
  return [
    record.claim.id,
    record.claim.status,
    record.claim.notes,
    record.snapshot?.coverage_text,
    record.device?.id,
    ...(record.device?.identifiers.flatMap((identifier) => [
      identifier.identifier_type,
      identifier.value,
      identifier.manufacturer_scope ?? "",
      formatIdentifier(identifier),
    ]) ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase()
}

function EmptyPanel({
  title,
  description,
  action,
  kind,
}: {
  title: string
  description: string
  action?: ReactNode
  kind?: "nothing-yet" | "no-results" | "read-only"
}) {
  return (
    <Empty className="min-h-64" kind={kind}>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

function SearchField({
  id,
  label,
  placeholder,
  value,
  onChange,
}: {
  id: string
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id} className="sr-only">
        {label}
      </FieldLabel>
      <SharedSearchField
        id={id}
        value={value}
        onValueChange={onChange}
        placeholder={placeholder}
        clearLabel={`Clear ${label.toLocaleLowerCase()}`}
      />
    </Field>
  )
}

function ClaimList({
  rows,
  selectedClaimId,
  selectedRecord,
  expanded,
  isMobile,
  onSelect,
  onUpdateStatus,
}: {
  rows: ClaimRecord[]
  selectedClaimId: string | null
  selectedRecord: ClaimRecord | null
  expanded: boolean
  isMobile: boolean
  onSelect: (claimId: string) => void
  onUpdateStatus: (claimId: string) => void
}) {
  return (
    <section aria-label="Claim notes" className="min-w-0">
      <ul className="flex flex-col gap-1">
        {rows.map((record) => {
          const selected = record.claim.id === selectedClaimId
          const open = selected && expanded && !isMobile
          const claimDate = formatClaimDate(
            record.claim.updated_at ?? record.claim.created_at
          )
          return (
            <li
              key={record.claim.id}
              className={cn(
                "min-w-0 border-b border-border",
                open &&
                  "overflow-hidden rounded-lg border border-primary/60 bg-primary/5"
              )}
            >
              <button
                type="button"
                aria-expanded={isMobile ? undefined : open}
                aria-controls={
                  open ? `claim-detail-${record.claim.id}` : undefined
                }
                aria-label={`View ${deviceLabel(record.device)} claim — ${staffLabel(record.claim.status)}`}
                className={cn(
                  "grid min-h-20 w-full min-w-0 grid-cols-[3rem_minmax(0,1fr)_auto_1.25rem] items-center gap-3 rounded-lg px-3 py-3 text-start transition-colors hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none lg:grid-cols-[3rem_minmax(0,1.25fr)_minmax(0,1fr)_auto_1.25rem] lg:px-4",
                  selected && "hover:bg-primary/8"
                )}
                onClick={() => onSelect(record.claim.id)}
              >
                <span className="flex size-12 items-center justify-center rounded-lg bg-muted text-foreground/75">
                  <HugeiconsIcon
                    icon={Package01Icon}
                    aria-hidden="true"
                    className="size-5"
                  />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    <bdi>{primaryDeviceLabel(record.device)}</bdi>
                  </span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">
                    {record.device?.identifiers.length
                      ? record.device.identifiers.length > 1
                        ? `${record.device.identifiers.length} IMEI or serial numbers`
                        : record.device.identifiers[0]?.manufacturer_scope?.trim() ||
                          "Saved device"
                      : "Device details unavailable"}
                  </span>
                  <span className="mt-1 block truncate text-sm text-muted-foreground lg:hidden">
                    {record.claim.notes.trim() || "No note recorded"}
                  </span>
                </span>
                <span className="hidden min-w-0 truncate text-sm text-foreground/75 lg:block">
                  {record.claim.notes.trim() || "No note recorded"}
                </span>
                <span className="flex flex-col items-end gap-1.5">
                  <ClaimStatusBadge value={record.claim.status} />
                  {claimDate ? (
                    <span className="text-xs whitespace-nowrap text-muted-foreground">
                      {claimDate}
                    </span>
                  ) : null}
                </span>
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  className={cn(
                    "size-4 text-muted-foreground transition-transform motion-reduce:transition-none",
                    open && "rotate-180"
                  )}
                  aria-hidden="true"
                />
              </button>
              {open && selectedRecord ? (
                <div
                  id={`claim-detail-${record.claim.id}`}
                  className="border-t border-border"
                >
                  <ClaimDetail
                    record={selectedRecord}
                    onUpdateStatus={onUpdateStatus}
                  />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function SnapshotLinks({
  snapshot,
  device,
}: {
  snapshot: DeviceWarrantyView
  device: DeviceIdentity | null
}) {
  if (!snapshot.sale_document_id && !device) return null
  return (
    <div className="flex flex-wrap gap-2">
      {snapshot.sale_document_id ? (
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={
            <Link
              to="/documents/$documentId"
              params={{ documentId: snapshot.sale_document_id }}
            />
          }
        >
          View sale
        </Button>
      ) : null}
      {device ? (
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={
            <Link to="/devices/$deviceId" params={{ deviceId: device.id }} />
          }
        >
          View device
        </Button>
      ) : null}
    </div>
  )
}

function ClaimDetail({
  record,
  onUpdateStatus,
  onClose,
  inDrawer = false,
  showStatusAction = true,
}: {
  record: ClaimRecord
  onUpdateStatus: (claimId: string) => void
  onClose?: () => void
  inDrawer?: boolean
  showStatusAction?: boolean
}) {
  const { claim, snapshot, device } = record
  return (
    <article
      aria-label={`${deviceLabel(device)} claim detail`}
      className={cn("min-w-0 p-4 sm:p-6", inDrawer && "flex flex-col")}
    >
      {inDrawer ? (
        <div className="mb-5 flex min-w-0 items-start justify-between gap-3 border-b pb-4">
          <div className="min-w-0">
            <p className="font-heading font-semibold break-all">
              <bdi>{primaryDeviceLabel(device)}</bdi>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Saved device claim note
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ClaimStatusBadge value={claim.status} />
            {onClose ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close claim note"
                onClick={onClose}
              >
                <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-0">
        <div className="flex flex-col gap-5 lg:pe-8">
          <section aria-labelledby={`claim-${claim.id}-note`}>
            <h3
              id={`claim-${claim.id}-note`}
              className="font-heading text-base font-semibold"
            >
              Saved note
            </h3>
            <p className="mt-2 text-sm whitespace-pre-wrap">
              {claim.notes.trim() || "No note recorded"}
            </p>
            <div className="mt-3">
              <CopyableId value={claim.id} label="Support reference">
                {device?.identifiers.length ? (
                  <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                    {device.identifiers.map((identifier) => (
                      <div key={identifier.id} className="min-w-0">
                        <dt className="text-xs tracking-wide text-muted-foreground uppercase">
                          {staffLabel(identifier.identifier_type)}
                        </dt>
                        <dd className="mt-1 font-medium break-all">
                          <bdi>{identifier.value}</bdi>
                        </dd>
                        <dd className="mt-1 text-xs text-muted-foreground">
                          Manufacturer scope:{" "}
                          {identifier.manufacturer_scope?.trim() ||
                            "Not recorded"}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">
                    No device identifiers are available for this claim.
                  </p>
                )}
              </CopyableId>
            </div>
          </section>
        </div>
        <section
          className="border-t pt-5 lg:border-s lg:border-t-0 lg:py-0 lg:ps-8"
          aria-labelledby={`claim-${claim.id}-coverage`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id={`claim-${claim.id}-coverage`}
              className="font-heading text-base font-semibold"
            >
              Saved warranty coverage
            </h3>
            {snapshot ? <WarrantyStatusBadge value={snapshot.status} /> : null}
          </div>
          <p className="sr-only">
            This is the warranty saved when the device was sold, not the current
            warranty terms.
          </p>
          {snapshot ? (
            <div className="mt-3 flex flex-col gap-4">
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Starts</dt>
                  <dd className="font-medium">
                    {formatDate(snapshot.starts_on)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Ends</dt>
                  <dd className="font-medium">
                    {formatDate(snapshot.ends_on)}
                  </dd>
                </div>
              </dl>
              <div>
                <p className="text-sm text-muted-foreground">Coverage</p>
                <p className="mt-1 text-sm whitespace-pre-wrap">
                  {snapshot.coverage_text.trim() || "No saved coverage text"}
                </p>
              </div>
            </div>
          ) : (
            <Alert className="mt-3">
              <AlertTitle>Warranty unavailable</AlertTitle>
              <AlertDescription>
                The saved warranty referenced by this claim could not be loaded.
              </AlertDescription>
            </Alert>
          )}
        </section>
      </div>
      {claim.events?.length ? (
        <section
          className={cn("mt-6 border-t pt-5", inDrawer && "order-4")}
          aria-labelledby={`claim-${claim.id}-history`}
        >
          <h3
            id={`claim-${claim.id}-history`}
            className="font-heading text-base font-semibold"
          >
            Claim history
          </h3>
          <ol className="mt-3 flex flex-col gap-3 border-s ps-4 text-sm">
            {claim.events.map((event, index) => (
              <li key={`${event.created_at}-${index}`}>
                <p className="font-medium">
                  {event.from_status
                    ? `${event.from_status} → ${event.to_status}`
                    : event.to_status}
                </p>
                <p className="text-muted-foreground">
                  {new Date(event.created_at).toLocaleString()}
                </p>
                {event.notes_snapshot ? (
                  <p className="mt-1 whitespace-pre-wrap">
                    {event.notes_snapshot}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {snapshot || showStatusAction ? (
        <div
          className={cn(
            "mt-6 flex flex-col gap-4 border-t pt-5 sm:flex-row sm:items-center sm:justify-between",
            inDrawer && "order-2"
          )}
        >
          {snapshot ? (
            <SnapshotLinks snapshot={snapshot} device={device} />
          ) : (
            <span />
          )}
          {showStatusAction ? (
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={() => onUpdateStatus(claim.id)}
            >
              Update status
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

function ClaimsReader({
  records,
  search,
  status,
  onClearFilters,
  isPending,
  error,
  isRetrying,
  onRetry,
  onOpenStatus,
}: {
  records: ClaimRecord[]
  search: string
  status: string
  onClearFilters: () => void
  isPending: boolean
  error: unknown
  isRetrying: boolean
  onRetry: () => void
  onOpenStatus: (claimId: string) => void
}) {
  const isMobile = useIsMobile()
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return records.filter(
      (record) =>
        (status === "all" || record.claim.status === status) &&
        (!query || claimSearchText(record).includes(query))
    )
  }, [records, search, status])
  const selected = selectedClaimId
    ? (visible.find((record) => record.claim.id === selectedClaimId) ?? null)
    : null
  const claimDetail = useQuery({
    queryKey: businessQueryKey([
      "warranty-claims",
      "one",
      selected?.claim.id ?? "",
    ]),
    queryFn: () => fetchWarrantyClaim(selected?.claim.id ?? ""),
    enabled: Boolean(selected?.claim.id) && !selected?.claim.events,
  })
  const selectedRecord = selected
    ? { ...selected, claim: claimDetail.data ?? selected.claim }
    : null

  const selectClaim = (claimId: string) => {
    if (!isMobile && selected?.claim.id === claimId) {
      setCollapsed((value) => !value)
      return
    }
    setSelectedClaimId(claimId)
    setCollapsed(false)
    if (isMobile) setDetailOpen(true)
  }
  const openStatus = (claimId: string) => {
    if (!isMobile) return onOpenStatus(claimId)
    setDetailOpen(false)
    window.requestAnimationFrame(() => onOpenStatus(claimId))
  }

  return (
    <div className="flex flex-col gap-4">
      <QueryGate
        isPending={isPending}
        error={error}
        onRetry={onRetry}
        isRetrying={isRetrying}
        errorTitle="Could not load claim notes"
        recovery="Claim notes or their saved device context could not be loaded. Try again."
      >
        {visible.length ? (
          <ClaimList
            rows={visible}
            selectedClaimId={selected?.claim.id ?? null}
            selectedRecord={selectedRecord}
            expanded={!collapsed}
            isMobile={isMobile}
            onSelect={selectClaim}
            onUpdateStatus={openStatus}
          />
        ) : (
          <EmptyPanel
            kind={records.length ? "no-results" : "nothing-yet"}
            title={
              records.length ? "No matching claim notes" : "No claim notes yet"
            }
            description={
              records.length
                ? "Clear the search or change the claim status filter."
                : "Claim notes record a conversation about a warranty. They are not a repair job or a legal decision."
            }
            action={
              records.length ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClearFilters}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        )}
      </QueryGate>
      <FormSheet
        open={isMobile && detailOpen && Boolean(selectedRecord)}
        onOpenChange={setDetailOpen}
        title="Claim note"
        description="Note and the warranty recorded at sale."
        hideMobileHeader
        showMobileClose={false}
        footer={
          selectedRecord ? (
            <Button
              type="button"
              className="w-full"
              onClick={() => openStatus(selectedRecord.claim.id)}
            >
              Update status
            </Button>
          ) : null
        }
        size="lg"
      >
        {selectedRecord ? (
          <ClaimDetail
            record={selectedRecord}
            onUpdateStatus={openStatus}
            onClose={() => setDetailOpen(false)}
            inDrawer
            showStatusAction={false}
          />
        ) : null}
      </FormSheet>
    </div>
  )
}

function DeviceWarranties({
  rows,
  isFiltered,
  onClearFilters,
  isPending,
  searchSettling,
  error,
  isRetrying,
  onRetry,
  hasMore,
  pendingMore,
  moreError,
  onLoadMore,
}: {
  rows: WarrantySnapshotPageRecord[]
  isFiltered: boolean
  onClearFilters: () => void
  isPending: boolean
  // The typed search has not settled yet: keep the previous results on
  // screen, but mark them busy and inert so they are not read or opened as
  // matches for the new search.
  searchSettling: boolean
  error: unknown
  isRetrying: boolean
  onRetry: () => void
  hasMore: boolean
  pendingMore: boolean
  moreError: boolean
  onLoadMore: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <QueryGate
        isPending={isPending}
        error={error}
        onRetry={onRetry}
        isRetrying={isRetrying}
        errorTitle="Could not load device warranties"
        recovery="Device warranties or IMEI and serial numbers could not be loaded. Try again."
      >
        {searchSettling ? (
          <p
            className="flex items-center gap-2 text-sm text-muted-foreground"
            role="status"
          >
            <Spinner aria-hidden="true" role="presentation" />
            Searching device warranties…
          </p>
        ) : null}
        {rows.length ? (
          <>
            {searchSettling ? null : (
              <p className="text-sm text-muted-foreground" role="status">
                {`${rows.length} loaded device warranties${hasMore ? " · more warranties may remain" : ""}`}
              </p>
            )}
            <div
              aria-busy={searchSettling || undefined}
              inert={searchSettling}
              className={cn(searchSettling && "opacity-60")}
            >
              <RecordPanel divided>
                {rows.map(({ snapshot, device }) => (
                  <article
                    key={snapshot.id}
                    className="flex flex-col gap-4 p-4 sm:p-5"
                  >
                    <header className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="font-heading font-semibold break-words">
                          <bdi>{deviceLabel(device)}</bdi>
                        </h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Warranty recorded at sale
                        </p>
                      </div>
                      <WarrantyStatusBadge value={snapshot.status} />
                    </header>
                    <dl className="grid gap-3 text-sm sm:grid-cols-3">
                      <div>
                        <dt className="text-muted-foreground">Starts</dt>
                        <dd className="font-medium">
                          {formatDate(snapshot.starts_on)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Ends</dt>
                        <dd className="font-medium">
                          {formatDate(snapshot.ends_on)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Coverage</dt>
                        <dd className="font-medium">
                          {snapshot.coverage_text.trim() ||
                            "No saved coverage text"}
                        </dd>
                      </div>
                    </dl>
                    <SnapshotLinks snapshot={snapshot} device={device} />
                  </article>
                ))}
              </RecordPanel>
            </div>
          </>
        ) : (
          <EmptyPanel
            kind={isFiltered ? "no-results" : "nothing-yet"}
            title={
              isFiltered
                ? "No matching device warranties"
                : "No device warranties"
            }
            description={
              isFiltered
                ? "Clear the search or change the status filter."
                : hasMore
                  ? "No warranties on the loaded page yet. Load more warranties to keep looking."
                  : "Warranties on sold devices appear here when available."
            }
            action={
              isFiltered ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClearFilters}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        )}
      </QueryGate>
      <LoadMoreRecords
        hasMore={hasMore}
        pending={pendingMore}
        onLoad={onLoadMore}
        label="Load more warranties"
        pendingLabel="Loading warranties…"
      />
      {moreError ? (
        <p role="alert" className="text-sm text-destructive">
          More warranties could not be loaded. Use Load more warranties to
          retry.
        </p>
      ) : null}
    </div>
  )
}

function PoliciesList({
  policies,
  books,
  search,
  status,
  onClearFilters,
  isPending,
  error,
  isRetrying,
  onRetry,
  onNewPolicy,
}: {
  policies: WarrantyPolicy[]
  books: boolean
  search: string
  status: string
  onClearFilters: () => void
  isPending: boolean
  error: unknown
  isRetrying: boolean
  onRetry: () => void
  onNewPolicy: () => void
}) {
  const query = search.trim().toLocaleLowerCase()
  const visible = policies.filter(
    (policy) =>
      (status === "all" ||
        (status === "active" && policy.is_active) ||
        (status === "inactive" && !policy.is_active)) &&
      [
        policy.name,
        policy.coverage_text,
        policy.duration_days,
        policy.is_active ? "active" : "inactive",
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query)
  )
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Shop default terms live in{" "}
        <Link
          to="/settings"
          search={{ section: "warranty" }}
          className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
        >
          Settings › Warranty
        </Link>
        .
      </p>
      <QueryGate
        isPending={isPending}
        error={error}
        onRetry={onRetry}
        isRetrying={isRetrying}
        errorTitle="Could not load warranty terms"
        recovery="Warranty terms could not be loaded. Try again."
      >
        {visible.length ? (
          <RecordPanel divided>
            {visible.map((policy) => (
              <article
                key={policy.id}
                className="flex flex-col gap-3 p-4 sm:p-5"
              >
                <header className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-heading font-semibold">
                      {policy.name}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {policy.duration_days === null
                        ? "No fixed duration"
                        : `${policy.duration_days} days`}
                    </p>
                  </div>
                  <Badge variant={policy.is_active ? "secondary" : "outline"}>
                    {policy.is_active ? "Active" : "Inactive"}
                  </Badge>
                </header>
                <div>
                  <p className="text-sm text-muted-foreground">Coverage</p>
                  <p className="mt-1 text-sm whitespace-pre-wrap">
                    {policy.coverage_text.trim() || "No coverage text recorded"}
                  </p>
                </div>
              </article>
            ))}
          </RecordPanel>
        ) : (
          <EmptyPanel
            kind={
              policies.length
                ? "no-results"
                : books
                  ? "nothing-yet"
                  : "read-only"
            }
            title={
              policies.length
                ? "No matching warranty terms"
                : "No warranty terms"
            }
            description={
              policies.length
                ? "Clear the search or change the status filter."
                : books
                  ? "Warranty terms give the shop wording used for future sales."
                  : "No warranty terms yet. Only the owner or accountant can add them."
            }
            action={
              policies.length ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClearFilters}
                >
                  Clear filters
                </Button>
              ) : books ? (
                <Button type="button" onClick={onNewPolicy}>
                  New warranty terms
                </Button>
              ) : undefined
            }
          />
        )}
      </QueryGate>
    </div>
  )
}

export function WarrantyWorkspace({
  initialTab,
}: {
  initialTab?: WarrantyTab
} = {}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const books = user ? isBooksRole(user.role) : false
  const [activeTab, setActiveTab] = useState<WarrantyTab>(
    initialTab ?? "claims"
  )
  const [search, setSearch] = useState("")
  const [settledClaimSearch, setSettledClaimSearch] = useState("")
  const [status, setStatus] = useState("all")
  const [policyOpen, setPolicyOpen] = useState(false)
  const [claimOpen, setClaimOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)
  const [statusClaimId, setStatusClaimId] = useState("")
  const policies = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
  })
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSettledClaimSearch(search.trim()),
      250
    )
    return () => window.clearTimeout(timeout)
  }, [search])
  const [settledDeviceSearch, setSettledDeviceSearch] = useState("")
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSettledDeviceSearch(search.trim()),
      250
    )
    return () => window.clearTimeout(timeout)
  }, [search])
  const claimFilter = `${settledClaimSearch}|${status}`
  const claims = useInfiniteQuery({
    queryKey: keys.claimPages(claimFilter),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: WarrantyClaimPage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchWarrantyClaimPage({
        search: settledClaimSearch || undefined,
        status: status === "all" ? undefined : status,
        cursor: pageParam,
      }),
    enabled: activeTab === "claims",
  })
  const claimRecords = useMemo(
    () =>
      claims.data?.pages.flatMap((page: WarrantyClaimPage) => page.items) ?? [],
    [claims.data]
  )
  const warrantyPages = useInfiniteQuery({
    queryKey: keys.warrantyPages({
      scope: "devices",
      search: settledDeviceSearch,
      status,
    }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: WarrantySnapshotPage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchWarrantySnapshotPage({
        search: settledDeviceSearch || undefined,
        status: status === "all" ? undefined : status,
        cursor: pageParam,
      }),
    enabled: activeTab === "devices",
  })
  const warrantyRows = useMemo(
    () =>
      warrantyPages.data?.pages.flatMap(
        (page: WarrantySnapshotPage) => page.items
      ) ?? [],
    [warrantyPages.data]
  )
  const openStatus = (claimId: string) => {
    setStatusClaimId(claimId)
    setStatusOpen(true)
  }
  const searchConfig =
    activeTab === "claims"
      ? {
          id: "claim-search",
          label: "Search claim notes",
          placeholder: "Search IMEI, serial, scope, note or status…",
        }
      : activeTab === "devices"
        ? {
            id: "device-warranty-search",
            label: "Search device warranties",
            placeholder: "Search IMEI, serial, scope or coverage…",
          }
        : {
            id: "policy-search",
            label: "Search warranty terms",
            placeholder: "Search name, coverage or status…",
          }
  const statusOptions =
    activeTab === "claims"
      ? CLAIM_STATUSES
      : activeTab === "devices"
        ? WARRANTY_SNAPSHOT_STATUSES
        : [
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]
  const statusLabel =
    activeTab === "claims"
      ? "Filter claim status"
      : activeTab === "devices"
        ? "Filter device warranty status"
        : "Filter warranty terms status"
  const clearFilters = () => {
    setSearch("")
    setStatus("all")
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Warranties"
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
        }
        trailing={
          <div className="relative z-10 ms-auto flex shrink-0 items-center gap-2">
            {books ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      aria-label="More warranty actions"
                      className="w-9 max-md:w-11 md:w-9"
                    />
                  }
                >
                  <HugeiconsIcon
                    icon={MoreVerticalIcon}
                    className="size-5"
                    aria-hidden="true"
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={() => setPolicyOpen(true)}>
                      New warranty terms
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Button
              type="button"
              aria-label="Record claim note"
              onClick={() => setClaimOpen(true)}
            >
              <span className="md:hidden">New</span>
              <span className="hidden md:inline">Record claim note</span>
            </Button>
          </div>
        }
      />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_7rem] items-center gap-2 lg:grid-cols-[minmax(0,1fr)_auto_10rem] lg:gap-3">
        <div className="col-span-2 min-w-0 lg:col-span-1">
          <SearchField
            id={searchConfig.id}
            label={searchConfig.label}
            placeholder={searchConfig.placeholder}
            value={search}
            onChange={setSearch}
          />
        </div>
        <Tabs
          value={activeTab}
          className="min-w-0"
          onValueChange={(value) => {
            setActiveTab(value as WarrantyTab)
            clearFilters()
          }}
        >
          <TabsList
            aria-label="Warranty workspace"
            variant="narrow"
            className="w-full max-w-full lg:w-fit"
          >
            <TabsTrigger
              value="claims"
              aria-label="Claim notes"
              className="min-w-0 xl:flex-none"
            >
              <span className="xl:hidden">Claims</span>
              <span className="hidden xl:inline">Claim notes</span>
            </TabsTrigger>
            <TabsTrigger
              value="devices"
              aria-label="Device warranties"
              className="min-w-0 xl:flex-none"
            >
              <span className="xl:hidden">Devices</span>
              <span className="hidden xl:inline">Device warranties</span>
            </TabsTrigger>
            <TabsTrigger value="policies" className="min-w-0 xl:flex-none">
              Warranty terms
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Field key={activeTab} className="min-w-0">
          <FieldLabel htmlFor={`${activeTab}-status`} className="sr-only">
            {statusLabel}
          </FieldLabel>
          <AppSelect
            id={`${activeTab}-status`}
            value={status}
            onChange={setStatus}
            placeholder="Status"

            options={[{ value: "all", label: "All" }, ...statusOptions]}
          />
        </Field>
      </div>
      {activeTab === "claims" ? (
        <>
          <ClaimsReader
            records={claimRecords}
            search={search}
            status={status}
            onClearFilters={clearFilters}
            isPending={claims.isPending || search.trim() !== settledClaimSearch}
            error={claims.isFetchNextPageError ? null : claims.error}
            isRetrying={claims.isFetching}
            onRetry={() => void claims.refetch()}
            onOpenStatus={openStatus}
          />
          <LoadMoreRecords
            hasMore={Boolean(claims.hasNextPage)}
            pending={claims.isFetchingNextPage}
            onLoad={() => void claims.fetchNextPage()}
            label="Load more claims"
            pendingLabel="Loading claims…"
          />
          {claims.isFetchNextPageError ? (
            <p role="alert" className="text-sm text-destructive">
              More claims could not be loaded. Use Load more claims to retry.
            </p>
          ) : null}
        </>
      ) : null}
      {activeTab === "devices" ? (
        <DeviceWarranties
          rows={warrantyRows}
          isFiltered={settledDeviceSearch !== "" || status !== "all"}
          onClearFilters={clearFilters}
          isPending={warrantyPages.isPending}
          searchSettling={search.trim() !== settledDeviceSearch}
          error={
            warrantyPages.isFetchNextPageError ? null : warrantyPages.error
          }
          isRetrying={warrantyPages.isFetching}
          onRetry={() => void warrantyPages.refetch()}
          hasMore={Boolean(warrantyPages.hasNextPage)}
          pendingMore={warrantyPages.isFetchingNextPage}
          moreError={warrantyPages.isFetchNextPageError}
          onLoadMore={() => void warrantyPages.fetchNextPage()}
        />
      ) : null}
      {activeTab === "policies" ? (
        <PoliciesList
          policies={policies.data ?? []}
          books={books}
          search={search}
          status={status}
          onClearFilters={clearFilters}
          isPending={policies.isPending}
          error={policies.error}
          isRetrying={policies.isFetching}
          onRetry={() => void policies.refetch()}
          onNewPolicy={() => setPolicyOpen(true)}
        />
      ) : null}
      {books ? (
        <PolicySheet
          open={policyOpen}
          onOpenChange={setPolicyOpen}
          onSaved={async () => {
            void queryClient.invalidateQueries({ queryKey: keys.warranties })
          }}
        />
      ) : null}
      <ClaimNoteSheet
        open={claimOpen}
        onOpenChange={setClaimOpen}
        onSaved={async () => {
          void queryClient.invalidateQueries({ queryKey: keys.claims })
        }}
      />
      {statusOpen ? (
        <ClaimStatusSheet
          key={statusClaimId}
          open
          onOpenChange={setStatusOpen}
          claims={claimRecords.map((record) => record.claim)}
          claimId={statusClaimId}
          onSaved={async () => {
            void queryClient.invalidateQueries({ queryKey: keys.claims })
          }}
        />
      ) : null}
    </div>
  )
}

function PolicySheet({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const businessAction = useBusinessAction()

  const [name, setName] = useState("")
  const [days, setDays] = useState("")
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const dirty = Boolean(name.trim() || days.trim() || text.trim())
  const numericDays = days.trim() ? Number(days) : null
  const valid =
    Boolean(name.trim() && text.trim()) &&
    (numericDays === null || (Number.isInteger(numericDays) && numericDays > 0))
  const reset = () => {
    setName("")
    setDays("")
    setText("")
    setError(null)
  }
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
      title="New warranty terms"
      description="Only the owner or accountant can add these. Coverage text is the shop's own wording, not legal advice."
      dirty={dirty}
      pending={pending}
      onDiscard={reset}
      footer={
        <Button
          type="button"
          disabled={pending || !valid}
          onClick={async () => {
            setPending(true)
            setError(null)
            try {
              await businessAction(() =>
                createWarrantyPolicy({
                  name: name.trim(),
                  duration_days: numericDays,
                  coverage_text: text.trim(),
                })
              )
              toast.success("Warranty terms saved")
              await onSaved()
              reset()
              onOpenChange(false)
            } catch (caught) {
              setError(errorMessage(caught))
            } finally {
              setPending(false)
            }
          }}
        >
          {pending ? (
            <>
              <Spinner data-icon="inline-start" /> Saving…
            </>
          ) : (
            "Save warranty terms"
          )}
        </Button>
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="wp-name">Name</FieldLabel>
          <Input
            id="wp-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="wp-days">Duration days</FieldLabel>
          <Input
            id="wp-days"
            inputMode="numeric"
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="wp-text">Coverage text</FieldLabel>
          <Textarea
            id="wp-text"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <FieldDescription>
            Claims are notes. This is not a repair job or legal advice.
          </FieldDescription>
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}

function ClaimNoteSheet({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const businessAction = useBusinessAction()

  const [step, setStep] = useState<"details" | "review">("details")
  const [warrantyId, setWarrantyId] = useState("")
  const [notes, setNotes] = useState("")
  const [sheetSearch, setSheetSearch] = useState("")
  const [settledSheetSearch, setSettledSheetSearch] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [savedClaim, setSavedClaim] = useState<WarrantyClaim | null>(null)
  const [selectedRow, setSelectedRow] =
    useState<WarrantySnapshotPageRecord | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSettledSheetSearch(sheetSearch.trim()),
      250
    )
    return () => window.clearTimeout(timeout)
  }, [sheetSearch])
  const activePages = useInfiniteQuery({
    queryKey: keys.warrantyPages({
      scope: "claim",
      search: settledSheetSearch,
      status: "active",
    }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: WarrantySnapshotPage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchWarrantySnapshotPage({
        search: settledSheetSearch || undefined,
        status: "active",
        cursor: pageParam,
      }),
    enabled: open,
  })
  const activeRows = useMemo(
    () =>
      activePages.data?.pages.flatMap(
        (page: WarrantySnapshotPage) => page.items
      ) ?? [],
    [activePages.data]
  )
  const loading = activePages.isPending
  const loadError = activePages.isFetchNextPageError ? null : activePages.error
  const selectedSnapshot = selectedRow?.snapshot ?? null
  const selectedDevice = selectedRow?.device ?? null
  const dirty = !savedClaim && Boolean(warrantyId || notes.trim())
  const valid = Boolean(selectedRow && notes.trim())
  const selectWarranty = (id: string) => {
    // BaseUI resets its value when the selected item unmounts from a
    // changing option list; that reset is never an explicit user choice.
    // Selection changes only via option pick; clearing happens on reset.
    if (!id) return
    setWarrantyId(id)
    setSelectedRow(
      activeRows.find((row) => row.snapshot.id === id) ??
        (selectedRow?.snapshot.id === id ? selectedRow : null)
    )
  }
  const warrantyOptions = useMemo(() => {
    const rows =
      selectedRow &&
      !activeRows.some((row) => row.snapshot.id === selectedRow.snapshot.id)
        ? [selectedRow, ...activeRows]
        : activeRows
    return rows.map((row) => ({
      value: row.snapshot.id,
      label: `${deviceLabel(row.device)} · ${formatDate(row.snapshot.starts_on)}`,
    }))
  }, [activeRows, selectedRow])
  useEffect(() => {
    if (open && !savedClaim) headingRef.current?.focus()
  }, [open, savedClaim, step])
  const reset = () => {
    setStep("details")
    setWarrantyId("")
    setSelectedRow(null)
    setNotes("")
    setSheetSearch("")
    setSettledSheetSearch("")
    setError(null)
    setSavedClaim(null)
  }
  const footer = savedClaim ? (
    <Button type="button" onClick={() => onOpenChange(false)}>
      Done
    </Button>
  ) : step === "details" ? (
    <Button
      type="button"
      disabled={pending || !valid}
      onClick={() => {
        setError(null)
        setStep("review")
      }}
    >
      Review claim
    </Button>
  ) : (
    <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => setStep("details")}
      >
        Back
      </Button>
      <Button
        type="button"
        disabled={pending || !valid}
        onClick={async () => {
          const target = selectedRow
          if (!target || !notes.trim()) {
            setError("Choose an active warranty before saving the note.")
            return
          }
          setPending(true)
          setError(null)
          try {
            const created = await businessAction(() =>
              createWarrantyClaim({
                warranty_id: target.snapshot.id,
                notes: notes.trim(),
              })
            )
            await onSaved()
            setWarrantyId("")
            setSelectedRow(null)
            setNotes("")
            setStep("details")
            setSavedClaim(created)
            toast.success("Claim note saved")
          } catch (caught) {
            setError(errorMessage(caught))
          } finally {
            setPending(false)
          }
        }}
      >
        {pending ? (
          <>
            <Spinner data-icon="inline-start" /> Saving…
          </>
        ) : (
          "Save claim"
        )}
      </Button>
    </div>
  )
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) reset()
        onOpenChange(next)
      }}
      title="Record claim note"
      description="Save a note against the warranty of a sold device."
      dirty={dirty}
      pending={pending}
      onDiscard={reset}
      initialFocusRef={headingRef}
      footer={footer}
    >
      {savedClaim ? (
        <Alert>
          <AlertTitle>Claim note saved</AlertTitle>
          <AlertDescription>
            The note was recorded as {staffLabel(savedClaim.status)}.
          </AlertDescription>
        </Alert>
      ) : step === "details" ? (
        <div className="flex flex-col gap-5">
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              Step 1 of 2
            </p>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="mt-1 font-heading text-lg font-semibold outline-none"
            >
              Claim details
            </h2>
          </div>
          <FieldGroup>
            {loading ? (
              <p className="text-sm text-muted-foreground">
                Loading active warranties…
              </p>
            ) : loadError ? (
              <ErrorAlert
                error={loadError}
                title="Could not load active warranties"
                onRetry={() => void activePages.refetch()}
              />
            ) : null}
            <SearchField
              id="cl-warranty-search"
              label="Search active warranties"
              placeholder="Search IMEI, serial, scope or coverage…"
              value={sheetSearch}
              onChange={setSheetSearch}
            />
            <Field>
              <FieldLabel htmlFor="cl-warranty">Device warranty</FieldLabel>
              <AppSelect
                id="cl-warranty"
                value={warrantyId}
                onChange={selectWarranty}
                placeholder="Active warranty"
                options={warrantyOptions}
              />
              <FieldDescription>
                Only active warranties can receive a new claim note.
              </FieldDescription>
            </Field>
            <LoadMoreRecords
              hasMore={Boolean(activePages.hasNextPage)}
              pending={activePages.isFetchingNextPage}
              onLoad={() => void activePages.fetchNextPage()}
              label="Load more warranties"
              pendingLabel="Loading warranties…"
            />
            {activePages.isFetchNextPageError ? (
              <p role="alert" className="text-sm text-destructive">
                More warranties could not be loaded. Use Load more warranties to
                retry.
              </p>
            ) : null}
            <Field>
              <FieldLabel htmlFor="cl-notes">Claim note</FieldLabel>
              <Textarea
                id="cl-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Describe the customer-reported issue or conversation."
              />
              <FieldDescription>
                Notes do not create a repair job or decide what the customer is
                owed by law.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              Step 2 of 2
            </p>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="mt-1 font-heading text-lg font-semibold outline-none"
            >
              Review claim note
            </h2>
          </div>
          {selectedSnapshot ? (
            <RecordPanel
              padding="default"
              className="flex flex-col"
              spacing="default"
            >
              <div>
                <p className="text-sm text-muted-foreground">Device</p>
                <p className="mt-1 font-medium break-words">
                  <bdi>{deviceLabel(selectedDevice)}</bdi>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-muted-foreground">Warranty</p>
                <WarrantyStatusBadge value={selectedSnapshot.status} />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Saved coverage</p>
                <p className="mt-1 text-sm whitespace-pre-wrap">
                  {selectedSnapshot.coverage_text.trim() ||
                    "No saved coverage text"}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Claim note</p>
                <p className="mt-1 text-sm whitespace-pre-wrap">
                  {notes.trim()}
                </p>
              </div>
            </RecordPanel>
          ) : (
            <Alert variant="destructive">
              <AlertTitle>Active warranty unavailable</AlertTitle>
              <AlertDescription>
                Go back and choose an active warranty.
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </FormSheet>
  )
}

function ClaimStatusSheet({
  open,
  onOpenChange,
  claims,
  claimId,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  claims: WarrantyClaim[]
  claimId: string
  onSaved: () => Promise<void>
}) {
  const businessAction = useBusinessAction()

  const selected = claims.find((claim) => claim.id === claimId) ?? null
  const [status, setStatus] = useState<ClaimStatus>(() =>
    selected && isClaimStatus(selected.status) ? selected.status : "noted"
  )
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [saved, setSaved] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const close = () => {
    setError(null)
    setSaved(false)
    onOpenChange(false)
  }
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title="Update claim status"
      description="Claim status is separate from the warranty status."
      dirty={Boolean(selected && !saved && status !== selected.status)}
      pending={pending}
      initialFocusRef={headingRef}
      footer={
        saved ? (
          <Button type="button" onClick={close}>
            Done
          </Button>
        ) : (
          <Button
            type="button"
            disabled={
              pending ||
              !selected ||
              !isClaimStatus(status) ||
              status === selected.status
            }
            onClick={async () => {
              const currentClaim = claims.find((claim) => claim.id === claimId)
              if (!currentClaim || !isClaimStatus(status)) {
                setError(
                  "The selected claim is no longer available. Close and try again."
                )
                return
              }
              setPending(true)
              setError(null)
              try {
                await businessAction(() =>
                  patchWarrantyClaim(currentClaim.id, {
                    expected_version: currentClaim.version ?? 1,
                    status,
                  })
                )
                await onSaved()
                setSaved(true)
                toast.success("Claim status updated")
              } catch (caught) {
                setError(errorMessage(caught))
              } finally {
                setPending(false)
              }
            }}
          >
            {pending ? (
              <>
                <Spinner data-icon="inline-start" /> Saving…
              </>
            ) : (
              "Update claim"
            )}
          </Button>
        )
      }
    >
      <h2 ref={headingRef} tabIndex={-1} className="sr-only outline-none">
        Claim status details
      </h2>
      {saved ? (
        <Alert>
          <AlertTitle>Claim status updated</AlertTitle>
          <AlertDescription>
            This claim is now {staffLabel(status)}. The warranty itself was not
            changed.
          </AlertDescription>
        </Alert>
      ) : selected ? (
        <FieldGroup>
          <RecordPanel
            padding="default"
            className="flex flex-col"
            spacing="tight"
          >
            <p className="text-sm whitespace-pre-wrap">
              {selected.notes.trim() || "No note recorded"}
            </p>
            <CopyableId value={selected.id} label="Support reference" />
          </RecordPanel>
          <Field>
            <FieldLabel htmlFor="cl-status">Claim status</FieldLabel>
            <AppSelect
              id="cl-status"
              value={status}
              onChange={(value) => {
                if (isClaimStatus(value)) setStatus(value)
              }}
              placeholder="Claim status"
              options={CLAIM_STATUSES}
            />
            <FieldDescription>
              Open, reviewed and closed describe the claim note only.
            </FieldDescription>
          </Field>
        </FieldGroup>
      ) : (
        <Alert variant="destructive">
          <AlertTitle>Claim unavailable</AlertTitle>
          <AlertDescription>
            This claim could not be found in the current result set.
          </AlertDescription>
        </Alert>
      )}
      {error ? (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </FormSheet>
  )
}
