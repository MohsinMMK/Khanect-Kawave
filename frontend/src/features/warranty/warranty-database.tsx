import { useMemo, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Agreement01Icon,
  Calendar03Icon,
  CalendarRemove01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  HourglassIcon,
  Invoice01Icon,
  Note01Icon,
  Shield01Icon,
  SmartPhone01Icon,
  TextIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { statusOptions } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { fetchWarrantyClaim, patchWarrantyClaim } from "@/lib/api"
import { formatShopDay } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { WarrantyPolicy, WarrantySnapshotPageRecord } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  CLAIM_STATUSES,
  WARRANTY_SNAPSHOT_STATUSES,
  formatDate,
  isClaimStatus,
  primaryDeviceLabel,
  warrantyStatusLabel,
  type ClaimRecord,
  type ClaimStatus,
} from "./warranty-shared-model"

/*
 * The three Warranties registers as shared databases (DESIGN.md "Database
 * views"): Claim notes, Device warranties and Warranty terms, each with its
 * columns, Status filter, Status board and the views it starts with.
 *
 * - A claim note's status and note change in place, as its page always
 *   allowed; a closed claim note cannot be reopened. The other cells show
 *   the warranty saved at sale.
 * - A device warranty is saved with its sale, so every cell only shows.
 * - Warranty terms are added in Settings and never change here.
 *
 * Claim notes and device warranties filter by status and search on the
 * server, which lists them newest first and cannot sort: the shared engine
 * sorts the loaded rows by each column's type, and rules on columns other
 * than Status narrow the loaded rows only. Terms are all loaded, so the
 * engine filters, searches and sorts them in the browser.
 */

export type ClaimRow = ClaimRecord & { id: string }
export type DeviceRow = WarrantySnapshotPageRecord & { id: string }
export type TermRow = WarrantyPolicy

export const CLAIM_VIEWS_STORAGE_KEY = "kawave.warranty-claims.views.v1"
export const DEVICE_WARRANTY_VIEWS_STORAGE_KEY =
  "kawave.device-warranties.views.v1"
export const WARRANTY_TERMS_VIEWS_STORAGE_KEY = "kawave.warranty-terms.views.v1"

/* Shared ------------------------------------------------------------------- */

function registerTile(icon: typeof Note01Icon) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

function titleCell(icon: typeof Note01Icon, value: string, label: string) {
  return (wrapped: boolean) => (
    <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
      {registerTile(icon)}
      <DatabaseTextCell title value={value} label={label} wrapped={wrapped} />
    </span>
  )
}

function readText(value: string, wrapped: boolean) {
  return (
    <DatabaseReadCell wrapped={wrapped}>
      <bdi>{value}</bdi>
    </DatabaseReadCell>
  )
}

/** The one status a view asks for, if it is one of `options`. */
export function viewStatus(
  view: Pick<DatabaseView, "filters">,
  options: readonly DatabaseOption[]
): string | undefined {
  const chosen = view.filters.status?.[0]
  return options.find((option) => option.value === chosen)?.value
}

function statusFilter(options: readonly DatabaseOption[]): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      options,
    },
  ]
}

/* Claim notes ---------------------------------------------------------------- */

export const CLAIM_STATUS_OPTIONS: readonly DatabaseOption[] = statusOptions(
  "claim",
  CLAIM_STATUSES.map((status) => status.value),
  claimStatusLabel
)

/** A saved warranty's status: active in the success tone, the rest muted. */
export const SNAPSHOT_STATUS_OPTIONS: readonly DatabaseOption[] =
  WARRANTY_SNAPSHOT_STATUSES.map((status) => ({
    value: status.value,
    label: status.label,
    tone: status.value === "active" ? "success" : "secondary",
  }))

function claimStatusLabel(status: string) {
  return (
    CLAIM_STATUSES.find((option) => option.value === status)?.label ??
    staffLabel(status)
  )
}

const CLAIM_SECONDARY = ["updated"]
const CLAIM_CARD_HIDDEN = [
  ...CLAIM_SECONDARY,
  "note",
  "status",
  "warranty",
  "ends",
  "recorded",
]

export const DEFAULT_CLAIM_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All claim notes",
    layout: "table",
    hidden: CLAIM_SECONDARY,
  }),
  makeView({
    id: "open",
    name: "Open",
    layout: "table",
    filters: { status: ["open"] },
    hidden: CLAIM_SECONDARY,
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: CLAIM_CARD_HIDDEN,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: CLAIM_CARD_HIDDEN,
  }),
  makeView({
    id: "reviewed",
    name: "Reviewed",
    layout: "table",
    filters: { status: ["noted"] },
    hidden: CLAIM_SECONDARY,
  }),
  makeView({
    id: "closed",
    name: "Closed",
    layout: "table",
    filters: { status: ["closed"] },
    hidden: CLAIM_SECONDARY,
  }),
]

export function claimFilters(): DatabaseFilter[] {
  return statusFilter(CLAIM_STATUS_OPTIONS)
}

const CLAIM_CLOSED = "A closed claim note cannot be reopened."
const CLAIM_NOTE_MAX = 4000

type ClaimSaves = {
  saveStatus: (row: ClaimRow, next: string) => Promise<void>
  saveNote: (row: ClaimRow, next: string) => Promise<void>
}

/** A close waiting on "Close claim note?". */
type PendingClose = {
  row: ClaimRow
  confirm: () => void
  cancel: () => void
}

/**
 * Saving a claim note's status or note, the same request its page always
 * made: it changes the claim note only, never the warranty. A failed save
 * throws, so the cell or board shows why and puts the value back.
 *
 * Closing asks first, since a closed claim note cannot be reopened: the
 * cell or card waits on `closeDialog` (render it once beside the cells),
 * and Keep open puts the status back without saving. Every save sends the
 * version the row was loaded with; a row without one (an older list
 * answer) is read again first, and if the claim changed since, the save
 * stops so nobody's change is overwritten.
 */
export function useClaimSaves(): {
  saves: ClaimSaves
  closeDialog: ReactNode
} {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null)
  const saves = useMemo<ClaimSaves>(() => {
    async function loadedVersion(row: ClaimRow): Promise<number> {
      if (row.claim.version != null) return row.claim.version
      const latest = await businessAction(() =>
        fetchWarrantyClaim(row.claim.id)
      )
      if (
        latest.version == null ||
        latest.status !== row.claim.status ||
        latest.notes !== row.claim.notes
      ) {
        await queryClient.invalidateQueries({ queryKey: keys.claims })
        throw new Error(
          "This claim note changed since it was loaded. Check it and try again."
        )
      }
      return latest.version
    }
    async function patch(
      row: ClaimRow,
      change: { status?: ClaimStatus; notes?: string }
    ) {
      const expected_version = await loadedVersion(row)
      await businessAction(() =>
        patchWarrantyClaim(row.claim.id, { expected_version, ...change })
      )
      await queryClient.invalidateQueries({ queryKey: keys.claims })
    }
    function askToClose(row: ClaimRow) {
      return new Promise<void>((resolve, reject) => {
        // The dialog also reports closing after Close claim note, so only
        // the first answer counts.
        let answered = false
        setPendingClose({
          row,
          confirm: () => {
            if (answered) return
            answered = true
            setPendingClose(null)
            patch(row, { status: "closed" }).then(resolve, reject)
          },
          // Keep open: nothing saves and the old status shows again.
          cancel: () => {
            if (answered) return
            answered = true
            setPendingClose(null)
            resolve()
          },
        })
      })
    }
    return {
      saveStatus: async (row, next) => {
        if (next === row.claim.status) return
        if (row.claim.status === "closed") throw new Error(CLAIM_CLOSED)
        if (!isClaimStatus(next)) throw new Error("Choose a claim status.")
        if (next === "closed") return askToClose(row)
        await patch(row, { status: next })
      },
      saveNote: async (row, next) => {
        const notes = next.trim()
        if (!notes) throw new Error("Write the claim note.")
        if (notes.length > CLAIM_NOTE_MAX)
          throw new Error("Keep the claim note to 4,000 characters.")
        if (notes === row.claim.notes.trim()) return
        await patch(row, { notes })
      },
    }
  }, [businessAction, queryClient])
  const closeDialog = (
    <AlertDialog
      open={pendingClose !== null}
      onOpenChange={(open) => {
        if (!open) pendingClose?.cancel()
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Close claim note?</AlertDialogTitle>
          <AlertDialogDescription>
            {CLAIM_CLOSED} Its warranty does not change.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Keep open</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            onClick={() => pendingClose?.confirm()}
          >
            Close claim note
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return { saves, closeDialog }
}

export function claimGroups(saves: ClaimSaves): DatabaseGroup<ClaimRow>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: CLAIM_STATUS_OPTIONS,
      of: (row) => row.claim.status,
      move: (row, to) => saves.saveStatus(row, to),
    },
  ]
}

/** The claim note's columns; status and note save in place. */
export function claimColumns(saves: ClaimSaves): DatabaseColumn<ClaimRow>[] {
  return [
    {
      id: "device",
      label: "Device",
      icon: Note01Icon,
      width: 260,
      title: true,
      type: "text",
      value: (row) => primaryDeviceLabel(row.device),
      cell: (row, wrapped) =>
        titleCell(
          Note01Icon,
          primaryDeviceLabel(row.device),
          "Device"
        )(wrapped),
    },
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 150,
      type: "status",
      options: CLAIM_STATUS_OPTIONS,
      // The list endpoint filters by one status (`claimQueryOf`).
      serverFilter: true,
      filter: "status",
      group: "status",
      hint: "A closed claim note cannot be reopened",
      value: (row) => row.claim.status,
      preview: (row) => claimStatusLabel(row.claim.status),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          value={row.claim.status}
          label="Status"
          options={CLAIM_STATUS_OPTIONS}
          readOnly={row.claim.status === "closed"}
          onSave={(next) => saves.saveStatus(row, next)}
          wrapped={wrapped}
          // Closed asks first, so the menu must not wait behind the question.
          closeOnChoose
        />
      ),
    },
    {
      id: "note",
      label: "Note",
      icon: TextIcon,
      width: 300,
      type: "text",
      value: (row) => row.claim.notes,
      cell: (row, wrapped) => (
        <DatabaseTextCell
          value={row.claim.notes}
          label="Note"
          placeholder="Write the claim note"
          onSave={(next) => saves.saveNote(row, next)}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "warranty",
      label: "Warranty",
      icon: Shield01Icon,
      width: 140,
      type: "status",
      options: SNAPSHOT_STATUS_OPTIONS,
      hint: "The warranty saved when the device was sold",
      value: (row) => row.snapshot?.status ?? null,
      preview: (row) =>
        row.snapshot ? warrantyStatusLabel(row.snapshot.status) : null,
      cell: (row, wrapped) =>
        row.snapshot ? (
          <DatabaseSelectCell
            readOnly
            value={row.snapshot.status}
            label="Warranty"
            options={SNAPSHOT_STATUS_OPTIONS}
            wrapped={wrapped}
          />
        ) : (
          <DatabaseReadCell wrapped={wrapped}>{null}</DatabaseReadCell>
        ),
    },
    {
      id: "ends",
      label: "Warranty ends",
      icon: CalendarRemove01Icon,
      width: 150,
      type: "date",
      sortable: true,
      value: (row) => row.snapshot?.ends_on ?? null,
      preview: (row) =>
        row.snapshot ? formatDate(row.snapshot.ends_on) : null,
      cell: (row, wrapped) =>
        readText(row.snapshot ? formatDate(row.snapshot.ends_on) : "", wrapped),
    },
    {
      id: "recorded",
      label: "Recorded",
      icon: Calendar03Icon,
      width: 150,
      type: "date",
      sortable: true,
      value: (row) => row.claim.created_at ?? null,
      preview: (row) => formatShopDay(row.claim.created_at),
      cell: (row, wrapped) =>
        readText(formatShopDay(row.claim.created_at), wrapped),
    },
    {
      id: "updated",
      label: "Last changed",
      icon: Clock01Icon,
      width: 150,
      type: "date",
      sortable: true,
      value: (row) => row.claim.updated_at ?? null,
      preview: (row) => formatShopDay(row.claim.updated_at),
      cell: (row, wrapped) =>
        readText(formatShopDay(row.claim.updated_at), wrapped),
    },
  ]
}

/** How a claim note reads on a card or a list row. */
export function claimFace(row: ClaimRow): DatabaseFace {
  return {
    title: primaryDeviceLabel(row.device),
    leading: registerTile(Note01Icon),
    subtitle: row.claim.notes.trim() || claimStatusLabel(row.claim.status),
    muted: row.claim.status === "closed",
  }
}

/** The name screen readers give a row ("Select IMEI 3569…, Open"). */
export function claimRowLabel(row: ClaimRow) {
  return `${primaryDeviceLabel(row.device)}, ${claimStatusLabel(row.claim.status)}`
}

/* Device warranties -------------------------------------------------------- */

const DEVICE_SECONDARY = ["starts"]
const DEVICE_CARD_HIDDEN = [
  ...DEVICE_SECONDARY,
  "ends",
  "status",
  "coverage",
  "sale",
]

export const DEFAULT_DEVICE_WARRANTY_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All device warranties",
    layout: "table",
    hidden: DEVICE_SECONDARY,
  }),
  makeView({
    id: "active",
    name: "Active",
    layout: "table",
    filters: { status: ["active"] },
    hidden: DEVICE_SECONDARY,
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: DEVICE_CARD_HIDDEN,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: DEVICE_CARD_HIDDEN,
  }),
  makeView({
    id: "expired",
    name: "Expired",
    layout: "table",
    filters: { status: ["expired"] },
    hidden: DEVICE_SECONDARY,
  }),
]

export function deviceWarrantyFilters(): DatabaseFilter[] {
  return statusFilter(SNAPSHOT_STATUS_OPTIONS)
}

const DEVICE_STATUS_LOCKED =
  "A device warranty is saved with its sale; its status follows its dates"

export function deviceWarrantyGroups(): DatabaseGroup<DeviceRow>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: SNAPSHOT_STATUS_OPTIONS,
      of: (row) => row.snapshot.status,
      locked: DEVICE_STATUS_LOCKED,
    },
  ]
}

function coverageText(text: string) {
  return text.trim() || "No saved coverage text"
}

function saleLink(saleId: string) {
  return (
    <Button
      variant="link"
      size="text-link"
      nativeButton={false}
      render={
        <Link to="/documents/$documentId" params={{ documentId: saleId }} />
      }
    >
      View sale
    </Button>
  )
}

/** The device warranty's columns; it is saved with its sale, so all show. */
export function deviceWarrantyColumns(): DatabaseColumn<DeviceRow>[] {
  return [
    {
      id: "device",
      label: "Device",
      icon: SmartPhone01Icon,
      width: 260,
      title: true,
      type: "text",
      value: (row) => primaryDeviceLabel(row.device),
      cell: (row, wrapped) =>
        titleCell(
          SmartPhone01Icon,
          primaryDeviceLabel(row.device),
          "Device"
        )(wrapped),
    },
    {
      id: "status",
      label: "Warranty",
      icon: Shield01Icon,
      width: 140,
      type: "status",
      options: SNAPSHOT_STATUS_OPTIONS,
      // The list endpoint filters by one status (`deviceQueryOf`).
      serverFilter: true,
      filter: "status",
      group: "status",
      hint: DEVICE_STATUS_LOCKED,
      value: (row) => row.snapshot.status,
      preview: (row) => warrantyStatusLabel(row.snapshot.status),
      cell: (row, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={row.snapshot.status}
          label="Warranty"
          options={SNAPSHOT_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "starts",
      label: "Starts",
      icon: Calendar03Icon,
      width: 150,
      type: "date",
      sortable: true,
      value: (row) => row.snapshot.starts_on,
      preview: (row) => formatDate(row.snapshot.starts_on),
      cell: (row, wrapped) =>
        readText(formatDate(row.snapshot.starts_on), wrapped),
    },
    {
      id: "ends",
      label: "Ends",
      icon: CalendarRemove01Icon,
      width: 150,
      type: "date",
      sortable: true,
      value: (row) => row.snapshot.ends_on,
      preview: (row) => formatDate(row.snapshot.ends_on),
      cell: (row, wrapped) =>
        readText(formatDate(row.snapshot.ends_on), wrapped),
    },
    {
      id: "coverage",
      label: "Coverage",
      icon: TextIcon,
      width: 300,
      type: "text",
      value: (row) => row.snapshot.coverage_text,
      preview: (row) => coverageText(row.snapshot.coverage_text),
      cell: (row, wrapped) =>
        readText(coverageText(row.snapshot.coverage_text), wrapped),
    },
    {
      id: "sale",
      label: "Sale",
      icon: Invoice01Icon,
      width: 130,
      // A link to the sale, not a value to filter or sort by.
      type: "identifier",
      noRules: true,
      value: (row) => row.snapshot.sale_document_id,
      preview: (row) =>
        row.snapshot.sale_document_id
          ? saleLink(row.snapshot.sale_document_id)
          : null,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.snapshot.sale_document_id
            ? saleLink(row.snapshot.sale_document_id)
            : null}
        </DatabaseReadCell>
      ),
    },
  ]
}

/** How a device warranty reads on a card or a list row. */
export function deviceWarrantyFace(row: DeviceRow): DatabaseFace {
  return {
    title: primaryDeviceLabel(row.device),
    leading: registerTile(SmartPhone01Icon),
    subtitle: `Ends ${formatDate(row.snapshot.ends_on)}`,
    muted: row.snapshot.status !== "active",
  }
}

export function deviceWarrantyRowLabel(row: DeviceRow) {
  return `${primaryDeviceLabel(row.device)}, ${warrantyStatusLabel(row.snapshot.status)} warranty`
}

/* Warranty terms ----------------------------------------------------------- */

const TERM_STATUS_OPTIONS: readonly DatabaseOption[] = [
  { value: "active", label: "Active", tone: "success" },
  { value: "inactive", label: "Inactive", tone: "secondary" },
]

const TERM_CARD_HIDDEN = ["duration", "status", "coverage"]

export const DEFAULT_TERM_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All warranty terms",
    layout: "table",
    sort: { column: "name", dir: "asc" },
  }),
  makeView({
    id: "active",
    name: "Active",
    layout: "table",
    filters: { status: ["active"] },
    sort: { column: "name", dir: "asc" },
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: TERM_CARD_HIDDEN,
    sort: { column: "name", dir: "asc" },
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: TERM_CARD_HIDDEN,
    sort: { column: "name", dir: "asc" },
  }),
  makeView({
    id: "inactive",
    name: "Inactive",
    layout: "table",
    filters: { status: ["inactive"] },
    sort: { column: "name", dir: "asc" },
  }),
]

export function termFilters(): DatabaseFilter[] {
  return statusFilter(TERM_STATUS_OPTIONS)
}

const TERM_LOCKED =
  "Warranty terms are added in Settings and do not change here"

function termStatus(term: TermRow) {
  return term.is_active ? "active" : "inactive"
}

export function termGroups(): DatabaseGroup<TermRow>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: TERM_STATUS_OPTIONS,
      of: termStatus,
      locked: TERM_LOCKED,
    },
  ]
}

function termDuration(term: TermRow) {
  return term.duration_days === null
    ? "No fixed duration"
    : `${term.duration_days} days`
}

function termCoverage(term: TermRow) {
  return term.coverage_text.trim() || "No coverage text recorded"
}

/** The terms' columns; terms never change here, so every cell shows. */
export function termColumns(): DatabaseColumn<TermRow>[] {
  return [
    {
      id: "name",
      label: "Name",
      icon: Agreement01Icon,
      width: 240,
      title: true,
      type: "text",
      sortable: true,
      value: (term) => term.name,
      cell: (term, wrapped) =>
        titleCell(Agreement01Icon, term.name, "Name")(wrapped),
    },
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      width: 140,
      type: "status",
      options: TERM_STATUS_OPTIONS,
      filter: "status",
      group: "status",
      hint: TERM_LOCKED,
      value: termStatus,
      preview: (term) => (term.is_active ? "Active" : "Inactive"),
      cell: (term, wrapped) => (
        <DatabaseSelectCell
          readOnly
          value={termStatus(term)}
          label="Status"
          options={TERM_STATUS_OPTIONS}
          wrapped={wrapped}
        />
      ),
    },
    {
      id: "duration",
      label: "Duration",
      icon: HourglassIcon,
      width: 160,
      // In days; a term with no fixed duration sorts last.
      type: "number",
      sortable: true,
      value: (term) => term.duration_days,
      preview: termDuration,
      cell: (term, wrapped) => readText(termDuration(term), wrapped),
    },
    {
      id: "coverage",
      label: "Coverage",
      icon: TextIcon,
      width: 320,
      type: "text",
      value: (term) => term.coverage_text,
      preview: termCoverage,
      cell: (term, wrapped) => readText(termCoverage(term), wrapped),
    },
  ]
}

/** Whether a term passes the view's Status chip. */
export function termInView(
  term: TermRow,
  view: Pick<DatabaseView, "filters">
): boolean {
  const status = viewStatus(view, TERM_STATUS_OPTIONS)
  return !status || termStatus(term) === status
}

/** The text the search reads: name, coverage, duration and status. */
export function termSearchText(term: TermRow): string {
  return [
    term.name,
    term.coverage_text,
    term.duration_days,
    term.is_active ? "active" : "inactive",
  ].join(" ")
}

/** How warranty terms read on a card or a list row. */
export function termFace(term: TermRow): DatabaseFace {
  return {
    title: term.name,
    leading: registerTile(Agreement01Icon),
    subtitle: termDuration(term),
    muted: !term.is_active,
  }
}

export function termRowLabel(term: TermRow) {
  return `${term.name}, ${term.is_active ? "Active" : "Inactive"}`
}
