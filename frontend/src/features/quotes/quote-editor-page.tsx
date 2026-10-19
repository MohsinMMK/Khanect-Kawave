import { useCallback, useEffect, useRef, useState } from "react"
import {
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { AutosaveIndicator } from "@/components/autosave-indicator"
import { DatePickerField } from "@/components/date-picker-field"
import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { DocumentEditorLayout } from "@/components/document-editor-layout"
import { QuoteStatusBadge } from "@/components/document-status-badges"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { TaskActionBar } from "@/components/task-action-bar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Kbd } from "@/components/ui/kbd"
import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { qatarToday } from "@/lib/qatar"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { DocumentTotals } from "@/features/sales-documents/document-totals"
import { DraftDocumentPaper } from "@/features/sales-documents/draft-document-paper"
import { currentPaperPresentation } from "@/features/sales-documents/document-branding"
import { useDocumentSettingsActionGroup } from "@/features/sales-documents/document-settings-action"
import { ItemSearchField } from "@/features/sales-documents/item-search-field"
import { canKeepScanFocus } from "@/features/sales-documents/item-search-focus"
import {
  LineItemsTable,
  type LineItemRow,
} from "@/features/sales-documents/line-items-table"
import { EditorShortcutsHelp } from "@/features/sales-documents/editor-shortcuts-help"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { useEditorShortcuts } from "@/features/sales-documents/use-editor-shortcuts"
import type { ResolvedItem } from "@/features/sales-documents/use-item-lookup"
import {
  autosaveRecovery,
  useAutosave,
  type AutosaveStatus,
} from "@/hooks/use-autosave"
import { autosaveNeedsLeaveGuard, useLeaveGuard } from "@/hooks/use-leave-guard"
import {
  createSalesWork,
  fetchDevice,
  fetchSalesWorkItem,
  fetchSettings,
  fetchWarrantyPolicies,
  resolvePrice,
  updateSalesWork,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import type { DeviceView, SalesWorkItem, SalesWorkKind } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { QuoteCommandDialog } from "./quote-command-dialog"
import {
  useQuoteRevisionCommand,
  type QuoteCommandAction,
} from "./use-quote-revision-command"
import {
  addResolvedLine,
  applyCustomerPrices,
  deviceIdsNeedingIdentifiers,
  editorDraftFromWork,
  editorDraftTotal,
  editorLineAmount,
  editorLineError,
  editorPaperRows,
  emptyEditorDraft,
  lineUnitPriceEditable,
  linesFollowingCustomerPrice,
  newDocumentTitle,
  quoteDraftPayload,
  withCurrentPrices,
  withDeviceIdentifiers,
  withEnteredPrice,
  type CustomerPriceResult,
  type QuoteDraftPayload,
  type QuoteEditorDraft,
} from "./quote-editor-model"
import { quotePath, quotePrimaryAction } from "./quote-lifecycle"
import {
  QUOTE_DUPLICATE_NO_ITEMS,
  QUOTE_DUPLICATE_ONLY_DEVICES,
  useDuplicateQuote,
} from "./quote-duplicate"
import { draftValid } from "./quote-lines"
import {
  defaultQuoteOffer,
  offerDayLabel,
  currentValidUntil,
  offerExpiry,
  type QuoteOffer,
} from "./quote-offer"
import { QuoteAcceptanceDialog, QuoteConfirmDialog } from "./quote-transitions"
import { useQuoteTransition } from "./use-quote-transition"
import { useQuoteCatalog } from "./use-quote-catalog"
import { quoteCapabilities } from "./use-quote-revision"

const KIND_OPTIONS: { value: SalesWorkKind; label: string }[] = [
  { value: "quotation", label: "Quote" },
  { value: "sales_order", label: "Sales order" },
]

/** Refreshes the Quotes register: its pages and its stage totals. */
function refreshSalesWorkRegister(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({
      queryKey: businessQueryKey(["sales-work", "pages"]),
    }),
    queryClient.invalidateQueries({
      queryKey: businessQueryKey(["sales-work", "summary"]),
    }),
  ])
}

/**
 * One-shot scan focus and any edits made during the first save, handed to
 * the created record's editor and deleted on mount. Focus is handed off
 * even when the saved content already matches the current draft.
 */
const createdDraftHandoffs = new Map<
  string,
  { draft?: QuoteEditorDraft; focusItemSearch: boolean }
>()

function draftBlock(status: AutosaveStatus) {
  return status === "incomplete"
    ? "incomplete"
    : status === "conflict"
      ? "conflict"
      : status === "failed"
        ? "failed"
        : null
}

/**
 * Document editor for a new or draft quotation, sales order or held cart:
 * customer → lines → memo beside a live draft paper. A new draft is created
 * on its first complete discrete change (or Save draft) and then autosaved
 * with its expected version; a conflict is reviewed explicitly. A quote's
 * validity, terms and reference are entered here and fixed when it is sent.
 * Nothing here reserves stock or posts accounting.
 */
export function QuoteEditorPage({
  work,
  initialKind = "quotation",
  initialCustomerId = null,
}: {
  /** The saved draft, or null for a new one. */
  work: SalesWorkItem | null
  initialKind?: SalesWorkKind
  initialCustomerId?: string | null
}) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const caps = quoteCapabilities(user, books)
  // Keeping a price that differs from the current one follows the
  // per-person price permission.
  const canOverridePrice = can(user, "price_override")
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const catalog = useQuoteCatalog()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const settingsActions = useDocumentSettingsActionGroup()
  const kindOptions =
    work?.kind === "held_cart"
      ? [...KIND_OPTIONS, { value: "held_cart" as const, label: "Held sale" }]
      : KIND_OPTIONS
  const [mountedWork] = useState(work)
  const [handoff] = useState(() =>
    work ? createdDraftHandoffs.get(work.id) : undefined
  )
  const [draft, setDraft] = useState<QuoteEditorDraft>(() => {
    if (!work) return emptyEditorDraft(initialKind, initialCustomerId)
    return handoff?.draft ?? editorDraftFromWork(work)
  })
  useEffect(() => {
    if (work) createdDraftHandoffs.delete(work.id)
  }, [work])
  const latestDraft = useRef(draft)
  useEffect(() => {
    latestDraft.current = draft
  })
  // Offer fields not set on the draft follow the current settings; a Valid
  // until day that has already ended counts as not set.
  const offerDefaults = defaultQuoteOffer(settings.data)
  const offer: QuoteOffer = {
    validUntil:
      currentValidUntil(draft.valid_until) ?? offerDefaults.validUntil,
    terms: draft.terms ?? offerDefaults.terms,
    reference: draft.customer_reference ?? "",
  }
  /** Offer edits are saved with the draft, like the memo. */
  function editOffer(patch: Partial<QuoteOffer>) {
    const current = latestDraft.current
    commit(
      {
        ...current,
        ...(patch.validUntil !== undefined
          ? { valid_until: patch.validUntil || null }
          : {}),
        ...(patch.terms !== undefined ? { terms: patch.terms } : {}),
        ...(patch.reference !== undefined
          ? { customer_reference: patch.reference || null }
          : {}),
      },
      false
    )
  }
  // Warranty terms for device lines (same picker as the invoice editor). The
  // choice is carried into the invoice made from the quote, where it prints
  // on each device line; the quote document itself does not print it.
  const hasDevice = draft.lines.some((line) => line.kind === "device")
  const warrantiesEnabled =
    settings.data?.capabilities?.warranties !== false && hasDevice
  const warranties = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
    enabled: warrantiesEnabled,
  })
  const [actionError, setActionError] = useState<unknown>(null)
  const [preparing, setPreparing] = useState(false)
  const [freshWork, setFreshWork] = useState<SalesWorkItem | null>(null)
  const [dialog, setDialog] = useState<
    "legacy-issue" | "accept-order" | "cancel" | "conflict" | null
  >(null)
  const [commandAction, setCommandAction] = useState<QuoteCommandAction | null>(
    null
  )
  const [notice, setNotice] = useState("")
  const [moreOpen, setMoreOpen] = useState(false)
  // Set once a lifecycle command succeeds: autosave and the leave guard stop
  // so the editor unmounts into the record page without a trailing save.
  const [leaving, setLeaving] = useState(false)
  const command = useQuoteRevisionCommand(work?.id ?? "new")
  const transition = useQuoteTransition()

  const payload = quoteDraftPayload(draft)
  const valid = draftValid(draft.lines, catalog.stockCatalog)
  const [savedPayload] = useState<QuoteDraftPayload>(() =>
    quoteDraftPayload(
      mountedWork
        ? editorDraftFromWork(mountedWork)
        : emptyEditorDraft(initialKind, initialCustomerId)
    )
  )
  const autosave = useAutosave<QuoteDraftPayload>({
    value: payload,
    savedValue: savedPayload,
    savedVersion: mountedWork?.version ?? 0,
    enabled: Boolean(work) && valid && !leaving && !transition.pending,
    draftKey: work?.id ?? "new",
    save: async ({ value, expectedVersion }) => {
      if (!work) throw new Error("Save the draft before autosaving.")
      const updated = await updateSalesWork(work.id, {
        ...value,
        expected_version: expectedVersion,
      })
      queryClient.setQueryData(keys.salesWorkItem(updated.id), updated)
      void refreshSalesWorkRegister(queryClient)
      return { version: updated.version }
    },
  })

  // First save of a new draft.
  const createKey = useIdempotencyKey("sales-work")
  const createdPath = useRef<string | null>(null)
  const create = useMutation({
    mutationFn: ({
      body,
    }: {
      body: QuoteDraftPayload
      fromItemSearch: boolean
    }) => createSalesWork({ ...body, idempotency_key: createKey.key }),
    onSuccess: (item, { body: sent, fromItemSearch }) => {
      createKey.rotate()
      queryClient.setQueryData(keys.salesWorkItem(item.id), item)
      void refreshSalesWorkRegister(queryClient)
      const current = latestDraft.current
      createdDraftHandoffs.set(item.id, {
        draft:
          JSON.stringify(quoteDraftPayload(current)) !== JSON.stringify(sent)
            ? current
            : undefined,
        focusItemSearch:
          fromItemSearch &&
          canKeepScanFocus(
            searchRegion.current?.querySelector<HTMLInputElement>(
              "input[role='combobox']"
            ) ?? null
          ),
      })
      createdPath.current = `/quotes/${item.id}`
      toast.success(`Draft saved — it’s ${item.work_number} in Quotes`, {
        description: "Changes now save automatically.",
      })
      void navigate({
        to: "/quotes/$workId",
        params: { workId: item.id },
        replace: true,
      })
    },
  })

  function createIfReady(next: QuoteEditorDraft, fromItemSearch = false) {
    if (work || create.isPending || create.isSuccess) return
    if (!draftValid(next.lines, catalog.stockCatalog)) return
    create.mutate({ body: quoteDraftPayload(next), fromItemSearch })
  }

  /** Applies an edit; discrete edits may create a new draft. */
  function commit(
    edited: QuoteEditorDraft,
    discrete: boolean,
    fromItemSearch = false
  ) {
    // Staff who cannot override prices can only save current prices.
    const priced = withCurrentPrices(edited.lines, canOverridePrice)
    const lines = priced.adopted ? priced.lines : edited.lines
    // Warranty applies only to device lines: when the last one goes, the
    // picker hides and the choice is cleared rather than kept unseen.
    const keepsWarranty =
      edited.warranty_policy_id === null ||
      lines.some((line) => line.kind === "device")
    const next =
      priced.adopted || !keepsWarranty
        ? {
            ...edited,
            lines,
            ...(keepsWarranty ? {} : { warranty_policy_id: null }),
          }
        : edited
    if (priced.adopted)
      setNotice(
        priced.adopted === 1
          ? "1 line now uses the current price. Only staff allowed to change prices can keep a different price."
          : `${priced.adopted} lines now use the current price. Only staff allowed to change prices can keep a different price.`
      )
    // Kept current now, not after the next render: a fast first save reads
    // it to hand any later edits to the created record's editor.
    latestDraft.current = next
    setDraft(next)
    if (discrete) createIfReady(next, fromItemSearch)
  }

  // A customer or type preselected from a link is not an edit; an offer
  // detail (Valid until, terms, reference) typed in is.
  const hasContent =
    Boolean(
      draft.lines.length ||
      draft.party_id ||
      draft.memo.trim() ||
      draft.valid_until ||
      draft.terms?.trim() ||
      draft.customer_reference?.trim()
    ) && JSON.stringify(payload) !== JSON.stringify(savedPayload)
  const leaveGuard = useLeaveGuard({
    when:
      !leaving &&
      (work
        ? autosaveNeedsLeaveGuard(autosave.status)
        : hasContent && !create.isSuccess),
    allows: useCallback(
      (pathname: string) => pathname === createdPath.current,
      []
    ),
  })

  // Customer repricing is fenced: only the latest choice applies, and nothing
  // applies after unmount or a business/session switch.
  const customerSequence = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function changeCustomer(partyId: string | null) {
    const sequence = customerSequence.current + 1
    customerSequence.current = sequence
    const scope = sessionRuntime.capture()
    const isCurrent = () => {
      if (!mounted.current || customerSequence.current !== sequence)
        return false
      try {
        scope.assertCurrent()
        return true
      } catch {
        return false
      }
    }
    const requested = linesFollowingCustomerPrice(
      latestDraft.current.lines,
      canOverridePrice
    ).flatMap((line) =>
      line.price_ref ? [[line, line.price_ref] as const] : []
    )
    let results = new Map<string, CustomerPriceResult>()
    if (requested.length) {
      try {
        const resolved = await Promise.all(
          requested.map(async ([line, ref]) => ({
            basis: line,
            resolved: await resolvePrice(
              ref.kind,
              ref.id,
              partyId ?? undefined
            ),
          }))
        )
        results = new Map(
          resolved.map((result) => [result.basis.local_id, result])
        )
      } catch (error) {
        if (!isCurrent()) return
        setActionError(error)
      }
    }
    if (!isCurrent()) return
    const current = latestDraft.current
    commit(
      {
        ...current,
        party_id: partyId,
        lines: applyCustomerPrices(current.lines, results),
      },
      true
    )
  }

  function addItem(item: ResolvedItem) {
    commit(
      {
        ...latestDraft.current,
        lines: addResolvedLine(latestDraft.current.lines, item),
      },
      true,
      true
    )
  }

  function patchLine(
    key: string,
    patch: (
      line: QuoteEditorDraft["lines"][number]
    ) => QuoteEditorDraft["lines"][number],
    discrete = false
  ) {
    commit(
      {
        ...draft,
        lines: draft.lines.map((line) =>
          line.local_id === key ? patch(line) : line
        ),
      },
      discrete
    )
  }

  // Saved device lines carry only the device id: read each unit's IMEI or
  // serial so they look like units added by scan.
  const savedDevices = useQueries({
    queries: deviceIdsNeedingIdentifiers(draft.lines).map((id) => ({
      queryKey: keys.device(id),
      queryFn: () => fetchDevice(id),
      staleTime: 60_000,
    })),
  })
  const deviceById = new Map<string, DeviceView>(
    savedDevices.flatMap((query) =>
      query.data ? [[query.data.id, query.data] as const] : []
    )
  )
  const displayLines = withDeviceIdentifiers(draft.lines, deviceById)

  const rows: LineItemRow[] = displayLines.map((line) => {
    const profile =
      line.kind === "accessory"
        ? (catalog.unitProfiles.data ?? []).find(
            (entry) => entry.variant_id === line.variant_id
          )
        : undefined
    const packs =
      canOverridePrice && profile
        ? profile.packs
            .filter((pack) => pack.is_active)
            .map((pack) => ({
              value: pack.id,
              label: `${pack.name} (${pack.symbol})`,
            }))
        : []
    const baseSymbol = line.variant_id
      ? (catalog.variantById.get(line.variant_id)?.base_unit_symbol ??
        profile?.base_unit_symbol ??
        null)
      : null
    return {
      key: line.local_id,
      kind:
        line.kind === "device"
          ? "device"
          : line.kind === "service"
            ? "service"
            : "variant",
      title: line.title,
      identifiers: line.identifiers,
      quantity: line.quantity ?? "1",
      unitLabel: line.pack_version_id
        ? line.unit_symbol
        : (baseSymbol ?? line.unit_symbol),
      // The pack select's base choice names the base unit, not the pack.
      baseUnitLabel:
        line.kind === "accessory"
          ? (baseSymbol ?? (line.pack_version_id ? null : line.unit_symbol))
          : null,
      packOptions: packs,
      packValue: line.pack_version_id ?? "",
      unitPrice: line.unit_price,
      priceEditable: lineUnitPriceEditable(line, canOverridePrice),
      amount: editorLineAmount(line),
      error: editorLineError(line, catalog.stockCatalog),
      needsConfirmation: false,
    }
  })
  const total = editorDraftTotal(draft.lines)
  // The memo lives behind "More details": collapsed until it holds a value
  // or a server validation error names it.
  const memoHasValue = draft.memo.trim() !== ""
  const memoHasError = [actionError, create.error, autosave.error].some(
    (error) =>
      error instanceof ApiRequestError && Boolean(error.fieldErrors["memo"])
  )
  const memoExpanded = moreOpen || memoHasValue || memoHasError
  // Latch: once the section opens for a value or error it stays open until
  // the user closes it, so clearing the memo never collapses it mid-edit.
  const memoNeedsLatch = memoHasValue || memoHasError
  /* oxlint-disable react/set-state-in-effect -- latch More details open once a value or error reveals it */
  useEffect(() => {
    if (memoNeedsLatch) setMoreOpen(true)
  }, [memoNeedsLatch])
  /* oxlint-enable react/set-state-in-effect */

  // The paper stays a calm placeholder until the minimum worth previewing
  // exists: a customer and at least one line.
  const previewReady = Boolean(draft.party_id) && draft.lines.length > 0
  const parties = catalog.parties.data ?? []
  const customer = draft.party_id
    ? parties.find((party) => party.id === draft.party_id)
    : undefined

  // Lifecycle: one primary action for the saved draft.
  const serverWork = work
  const path = serverWork
    ? quotePath(serverWork, { status: "skipped" }, caps)
    : "legacy"
  const primary = serverWork
    ? quotePrimaryAction({
        work: serverWork,
        path,
        revision: { status: "skipped" },
        caps,
        draftBlock: draftBlock(autosave.status),
      })
    : null
  const busy =
    preparing || transition.pending || command.pending || create.isPending
  // Detailed quotes carry an offer; sales orders and legacy issue do not.
  const showOffer = draft.kind === "quotation" && caps.issueRevision
  const offerExpiresAt = offerExpiry(offer.validUntil)

  /** Saves pending edits, then reloads the record for current tokens. */
  async function prepareAction(open: (fresh: SalesWorkItem) => void) {
    if (!work || busy) return
    setPreparing(true)
    setActionError(null)
    try {
      await autosave.flush()
      const fresh = await fetchSalesWorkItem(work.id)
      queryClient.setQueryData(keys.salesWorkItem(fresh.id), fresh)
      if (fresh.status !== "draft") return
      if (fresh.has_availability_changes) {
        setNotice(
          "Current availability changed. Review the lines, then try again."
        )
        return
      }
      setFreshWork(fresh)
      open(fresh)
    } catch (error) {
      setActionError(error)
    } finally {
      setPreparing(false)
    }
  }

  function runPrimary() {
    if (!primary || primary.disabledReason) return
    transition.reset()
    if (primary.id === "issue")
      void prepareAction(() =>
        path === "detailed"
          ? setCommandAction("issue")
          : setDialog("legacy-issue")
      )
    else if (primary.id === "accept-order")
      void prepareAction(() => setDialog("accept-order"))
  }

  async function refreshConditions() {
    if (!work) return
    try {
      const fresh = await fetchSalesWorkItem(work.id)
      queryClient.setQueryData(keys.salesWorkItem(fresh.id), fresh)
      setNotice("")
    } catch (error) {
      setActionError(error)
    }
  }

  async function resolveConflict(keepMine: boolean) {
    if (!work) return
    try {
      const latest = await fetchSalesWorkItem(work.id)
      queryClient.setQueryData(keys.salesWorkItem(latest.id), latest)
      setDialog(null)
      if (latest.status !== "draft") return
      const serverDraft = editorDraftFromWork(latest)
      autosave.rebase(quoteDraftPayload(serverDraft), latest.version)
      if (keepMine) void autosave.flush().catch(() => undefined)
      else setDraft(serverDraft)
    } catch (error) {
      setActionError(error)
    }
  }

  const duplicate = useDuplicateQuote()
  const [duplicatePreparing, setDuplicatePreparing] = useState(false)
  async function duplicateDraft() {
    if (!work || duplicate.pending || duplicatePreparing) return
    setDuplicatePreparing(true)
    setActionError(null)
    try {
      // An incomplete draft cannot be saved: the copy uses the saved version.
      if (!autosave.incomplete) await autosave.flush()
      duplicate.duplicate(work.id)
    } catch (error) {
      setActionError(error)
    } finally {
      setDuplicatePreparing(false)
    }
  }
  const duplicateReason = !draft.lines.length
    ? QUOTE_DUPLICATE_NO_ITEMS
    : draft.lines.some((line) => line.kind !== "device")
      ? undefined
      : QUOTE_DUPLICATE_ONLY_DEVICES

  // Keyboard: / or Ctrl/Cmd+K find an item, Ctrl/Cmd+Enter runs the primary
  // action (Save draft before the first save), Ctrl/Cmd+S saves now.
  const searchRegion = useRef<HTMLDivElement>(null)
  useEditorShortcuts({
    searchRegion,
    enabled: dialog === null && commandAction === null,
    primaryEnabled: work
      ? Boolean(primary && !primary.disabledReason && !busy)
      : valid && !create.isPending,
    onPrimary: () => (work ? runPrimary() : createIfReady(latestDraft.current)),
    onSave: () => {
      if (work) void autosave.flush().catch(() => undefined)
      else createIfReady(latestDraft.current)
    },
  })

  const statusForIndicator: AutosaveStatus = work
    ? autosave.status
    : create.isPending
      ? "saving"
      : create.isError
        ? "failed"
        : valid
          ? "unsaved"
          : "incomplete"
  const title = work ? work.work_number : newDocumentTitle(draft.kind)
  const primaryButton = work ? (
    primary ? (
      <Button
        size="header-action"
        disabled={busy || Boolean(primary.disabledReason)}
        aria-describedby={
          primary.disabledReason ? "quote-primary-reason" : undefined
        }
        onClick={runPrimary}
      >
        {preparing ? <Spinner data-icon="inline-start" /> : null}
        {primary.label}
      </Button>
    ) : null
  ) : (
    <Button
      size="header-action"
      disabled={!valid || create.isPending}
      onClick={() => createIfReady(draft)}
    >
      {create.isPending ? "Saving…" : "Save draft"}
    </Button>
  )

  const header = (
    <WorkspaceToolbar
      leading={
        <Link
          to="/quotes"
          aria-label="Back to quotes"
          className={cn(
            buttonVariants({ variant: "ghost", size: "icon" }),
            "shrink-0"
          )}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </Link>
      }
      title={title}
      titleProps={{ compact: true }}
      metaOnPhone
      meta={
        <>
          {work ? <QuoteStatusBadge status={work.status} /> : null}
          <AutosaveIndicator
            status={statusForIndicator}
            onRetry={() =>
              work
                ? void autosave.flush().catch(() => undefined)
                : createIfReady(draft)
            }
            onReview={() => setDialog("conflict")}
          />
        </>
      }
      actions={
        <>
          <EditorShortcutsHelp
            primaryLabel={
              work ? (primary?.label ?? "Primary action") : "Save draft"
            }
          />
          {work || settingsActions ? (
            <DocumentActionsMenu
              disabled={busy || duplicate.pending || duplicatePreparing}
              compactOnPhone
              groups={[
                {
                  id: "record",
                  actions: !work
                    ? []
                    : [
                        {
                          id: "duplicate",
                          label: "Duplicate quote",
                          disabledReason: duplicateReason,
                          onSelect: () => void duplicateDraft(),
                        },
                        {
                          id: "reload",
                          label: "Check current prices and stock",
                          onSelect: () => void refreshConditions(),
                        },
                        {
                          id: "cancel",
                          label: "Discard draft",
                          variant: "destructive",
                          onSelect: () => {
                            transition.reset()
                            setDialog("cancel")
                          },
                        },
                      ],
                },
                ...(settingsActions ? [settingsActions] : []),
              ]}
            />
          ) : null}
          <span className="max-md:hidden">{primaryButton}</span>
        </>
      }
    />
  )

  const form = (
    <div
      className="flex min-w-0 flex-col gap-6 pb-4"
      onBlur={() => createIfReady(latestDraft.current)}
    >
      {primary?.disabledReason ? (
        <p id="quote-primary-reason" className="text-sm text-muted-foreground">
          {primary.label}: {primary.disabledReason}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <ErrorAlert error={actionError} title="Could not continue" />
      ) : null}
      {create.error ? (
        <ErrorAlert
          error={create.error}
          title="Could not save draft"
          onRetry={() => createIfReady(draft)}
        />
      ) : null}
      {work && autosave.status === "failed" && autosave.error ? (
        <ErrorAlert
          error={autosave.error}
          title="Latest changes not saved"
          recovery={autosaveRecovery(autosave.retryRepeats)}
          onRetry={() => void autosave.flush().catch(() => undefined)}
        />
      ) : null}
      {work?.has_availability_changes || work?.has_price_changes ? (
        <Alert variant="warning">
          <AlertTitle>Prices or stock changed</AlertTitle>
          <AlertDescription>
            {work.has_availability_changes
              ? "Some lines are not available now. Check them before sending or accepting."
              : canOverridePrice
                ? "Some saved prices differ from current prices; acceptance asks which to keep."
                : "Some saved prices differ from current prices. Editing this draft moves them to the current price; only staff allowed to change prices can keep a saved price."}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void refreshConditions()}
            >
              Check current prices and stock
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {catalog.variants.error ||
      catalog.products.error ||
      catalog.unitProfiles.error ? (
        <ErrorAlert
          error={
            catalog.variants.error ||
            catalog.products.error ||
            catalog.unitProfiles.error
          }
          title="Catalog choices unavailable"
          onRetry={catalog.refreshCatalogChoices}
        />
      ) : null}
      <FieldGroup density="form-compact">
        <CustomerCombobox
          value={draft.party_id}
          onChange={(partyId) => void changeCustomer(partyId)}
          parties={parties}
          canAdd={can(user, "party_write")}
        />
        <Field>
          <FieldLabel htmlFor="quote-kind">Type</FieldLabel>
          <AppSelect
            id="quote-kind"
            value={draft.kind}
            placeholder="Type"
            options={kindOptions}
            onChange={(value) => {
              const kind = kindOptions.find(
                (option) => option.value === value
              )?.value
              if (kind) commit({ ...draft, kind }, true)
            }}
          />
        </Field>
        {showOffer ? (
          <>
            <DatePickerField
              id="quote-valid-until"
              label="Valid until"
              value={offer.validUntil}
              clearable={false}
              minDate={qatarToday()}
              placeholder="Choose a date"
              onChange={(validUntil) => editOffer({ validUntil })}
            />
            <Field>
              <FieldLabel htmlFor="quote-reference">Reference</FieldLabel>
              <Input
                id="quote-reference"
                value={offer.reference}
                maxLength={200}
                autoComplete="off"
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.preventDefault()
                }}
                onChange={(event) =>
                  editOffer({ reference: event.target.value })
                }
              />
            </Field>
          </>
        ) : null}
        <div ref={searchRegion} className="contents">
          <ItemSearchField
            autoFocusOnMount={handoff?.focusItemSearch ?? false}
            customerId={draft.party_id}
            existingDeviceIds={draft.lines.flatMap((line) =>
              line.device_id ? [line.device_id] : []
            )}
            onResolved={addItem}
          />
        </div>
      </FieldGroup>
      <LineItemsTable
        rows={rows}
        emptyHint={
          <span className="max-md:hidden">
            Press <Kbd>/</Kbd> to search.
          </span>
        }
        onQuantityChange={(key, quantity) =>
          patchLine(key, (line) => ({ ...line, quantity }))
        }
        onUnitPriceChange={(key, price) =>
          patchLine(key, (line) =>
            lineUnitPriceEditable(line, canOverridePrice)
              ? withEnteredPrice(line, price)
              : line
          )
        }
        onPackChange={
          canOverridePrice
            ? (key, packVersionId) =>
                patchLine(
                  key,
                  (line) => {
                    const pack = (catalog.unitProfiles.data ?? [])
                      .find((profile) => profile.variant_id === line.variant_id)
                      ?.packs.find((item) => item.id === packVersionId)
                    return {
                      ...line,
                      pack_version_id: packVersionId || null,
                      unit_symbol: pack?.symbol ?? null,
                      price_overridden: Boolean(packVersionId),
                    }
                  },
                  true
                )
            : undefined
        }
        onRemove={(key) =>
          commit(
            {
              ...draft,
              lines: draft.lines.filter((line) => line.local_id !== key),
            },
            true
          )
        }
      />
      {rows.some((row) => row.error?.includes("no longer for sale")) ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={catalog.refreshCatalogChoices}
          disabled={
            catalog.variants.isFetching ||
            catalog.products.isFetching ||
            catalog.unitProfiles.isFetching
          }
        >
          Refresh catalog choices
        </Button>
      ) : null}
      <DocumentTotals subtotal={total} total={total} />
      {showOffer ? (
        <Field>
          <FieldLabel htmlFor="quote-terms">Terms</FieldLabel>
          <Textarea
            id="quote-terms"
            value={offer.terms}
            maxLength={4000}
            onChange={(event) => editOffer({ terms: event.target.value })}
          />
        </Field>
      ) : null}
      {warrantiesEnabled ? (
        <Field>
          <FieldLabel htmlFor="quote-warranty">Warranty terms</FieldLabel>
          <AppSelect
            id="quote-warranty"
            value={draft.warranty_policy_id ?? ""}
            onChange={(value) =>
              commit({ ...draft, warranty_policy_id: value || null }, true)
            }
            placeholder="Default warranty terms"
            clearLabel={
              draft.warranty_policy_id
                ? "Use default warranty terms"
                : undefined
            }
            options={(warranties.data ?? []).map((policy) => ({
              value: policy.id,
              label: policy.name,
            }))}
          />
          {warranties.error ? (
            <ErrorAlert
              error={warranties.error}
              title="Warranty terms could not load"
              onRetry={() => void warranties.refetch()}
              isRetrying={warranties.isFetching}
            />
          ) : null}
        </Field>
      ) : null}
      <Collapsible open={memoExpanded} onOpenChange={setMoreOpen}>
        <CollapsibleTrigger
          render={<Button type="button" variant="ghost" size="sm" />}
        >
          More details
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-3">
          <Field>
            <FieldLabel htmlFor="quote-memo">Internal memo</FieldLabel>
            <Textarea
              id="quote-memo"
              aria-describedby="quote-memo-description"
              value={draft.memo}
              maxLength={500}
              onChange={(event) =>
                commit({ ...draft, memo: event.target.value }, false)
              }
            />
            <FieldDescription id="quote-memo-description">
              Not printed.
            </FieldDescription>
          </Field>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )

  const preview = previewReady ? (
    <PaperPreview label="Quote preview">
      <DraftDocumentPaper
        kind="quotation"
        draftNumber={work?.work_number}
        issuerName={settings.data?.shop_name || "Your shop"}
        customer={customer ? { name: customer.display_name } : null}
        lines={editorPaperRows(displayLines)}
        totals={total ? { subtotal: total, discount: "0.00", total } : null}
        expectedTermsDays={
          customer ? customer.effective_customer_payment_terms_days : null
        }
        {...(showOffer
          ? {
              reference: offer.reference,
              notes: offer.terms,
              footnote: offerExpiresAt
                ? `Valid until ${offerDayLabel(offerExpiresAt)}.`
                : undefined,
            }
          : {})}
        presentation={currentPaperPresentation(settings.data)}
      />
    </PaperPreview>
  ) : (
    <div role="region" aria-label="Quote preview">
      <Empty kind="nothing-yet">
        <EmptyHeader>
          <EmptyTitle>No preview yet</EmptyTitle>
          <EmptyDescription>
            Add a customer and an item to see the quote.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  )

  const actionBar = (
    <div className="md:hidden">
      <TaskActionBar layout="paired">
        <span className="flex flex-col px-2 text-sm">
          <span className="text-xs text-muted-foreground">Total</span>
          {total ? <MoneyText value={total} /> : "—"}
        </span>
        {primaryButton}
      </TaskActionBar>
    </div>
  )

  const conflictWork = freshWork ?? work
  return (
    <>
      <DocumentEditorLayout
        header={header}
        form={form}
        preview={preview}
        actionBar={actionBar}
      />
      <LeaveGuardDialog guard={leaveGuard} />
      <Dialog
        open={dialog === "conflict"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>This draft changed elsewhere</DialogTitle>
            <DialogDescription>
              Someone saved a newer version. Reload it and keep your edits on
              top, or discard your edits and use the saved version.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => void resolveConflict(false)}
            >
              Discard mine
            </Button>
            <Button onClick={() => void resolveConflict(true)}>
              Reload and keep my edits
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {conflictWork ? (
        <>
          <QuoteConfirmDialog
            open={dialog === "legacy-issue"}
            onOpenChange={(open) => setDialog(open ? "legacy-issue" : null)}
            title="Send quote?"
            description={conflictWork.work_number}
            confirmLabel="Send quote"
            transition={transition}
            onConfirm={() =>
              transition.run(conflictWork, { action: "issue" }, () => {
                setDialog(null)
                setLeaving(true)
                void navigate({
                  to: "/quotes/$workId",
                  params: { workId: conflictWork.id },
                  search: { done: "issued" },
                  replace: true,
                })
              })
            }
          />
          <QuoteConfirmDialog
            open={dialog === "cancel"}
            onOpenChange={(open) => setDialog(open ? "cancel" : null)}
            title={`Discard draft ${conflictWork.work_number}?`}
            description="Discarding closes this draft. It can't be sent, accepted or invoiced afterwards."
            confirmLabel="Discard draft"
            destructive
            transition={transition}
            onConfirm={() =>
              transition.run(
                queryClient.getQueryData<SalesWorkItem>(
                  keys.salesWorkItem(conflictWork.id)
                ) ?? conflictWork,
                { action: "cancel" },
                () => setDialog(null)
              )
            }
          />
          <QuoteAcceptanceDialog
            open={dialog === "accept-order"}
            onOpenChange={(open) => setDialog(open ? "accept-order" : null)}
            work={conflictWork}
            transition={transition}
            title={`Accept ${conflictWork.work_number}`}
            onAccepted={() => {
              setLeaving(true)
              void navigate({
                to: "/quotes/$workId",
                params: { workId: conflictWork.id },
                search: { done: "accepted" },
                replace: true,
              })
            }}
          />
          <QuoteCommandDialog
            work={conflictWork}
            offer={offer}
            quote={undefined}
            action={commandAction}
            onActionChange={setCommandAction}
            command={command}
            onChanged={async () => {
              const latest = await fetchSalesWorkItem(conflictWork.id)
              queryClient.setQueryData(keys.salesWorkItem(latest.id), latest)
              await refreshSalesWorkRegister(queryClient)
              if (work?.status === "draft" && latest.status !== "draft") {
                setLeaving(true)
                void navigate({
                  to: "/quotes/$workId",
                  params: { workId: latest.id },
                  search: {
                    done: latest.status === "accepted" ? "accepted" : "issued",
                  },
                  replace: true,
                })
              }
            }}
            refetchRevision={async () => ({ error: null })}
            onNotice={setNotice}
          />
        </>
      ) : null}
    </>
  )
}
