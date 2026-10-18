import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { AutosaveIndicator } from "@/components/autosave-indicator"
import { DocumentActionsMenu } from "@/components/document-actions-menu"
import { DocumentEditorLayout } from "@/components/document-editor-layout"
import { LeaveGuardDialog } from "@/components/leave-guard-dialog"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { TaskActionBar } from "@/components/task-action-bar"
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
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { DocumentTotals } from "@/features/sales-documents/document-totals"
import { partyContact } from "@/features/sales-documents/customer-contact"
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
import { repriceLinesForCustomer } from "@/features/sell/sale-item-lookup"
import { hasLineDiscounts, type CartLine } from "@/features/sell/sale-lines"
import { useSaleTotals } from "@/features/sell/use-sale-totals"
import {
  autosaveRecovery,
  useAutosave,
  type AutosaveStatus,
} from "@/hooks/use-autosave"
import { autosaveNeedsLeaveGuard, useLeaveGuard } from "@/hooks/use-leave-guard"
import {
  fetchParties,
  fetchSettings,
  fetchVariantUnitProfiles,
  fetchWarrantyPolicies,
  resolvePrice,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  createInvoiceDraft,
  discardInvoiceDraft,
  fetchInvoiceDraft,
  isInvoiceDraftChanged,
  isInvoiceDraftClosed,
  updateInvoiceDraft,
  type InvoiceDraftContent,
  type InvoiceDraftView,
} from "@/lib/invoice-drafts"
import { moneyEqual, parseStaffMoney, subMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { businessQueryKey } from "@/lib/session-runtime"
import { fetchTransactionDateReadiness } from "@/lib/transaction-date-api"
import type { DocumentView } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { cn } from "@/lib/utils"
import { InvoiceCustomerDetails } from "./invoice-customer-details"
import { InvoiceDraftClosed } from "./invoice-draft-closed"
import {
  createdInvoiceDraftHandoffs,
  editorStateFromDraft,
  loadDraftCatalog,
} from "./invoice-draft-handoff"
import {
  addInvoiceLine,
  applyRepricedLine,
  confirmInvoiceLinePrice,
  CUSTOMER_NOTES_MAX_LENGTH,
  CUSTOMER_REFERENCE_MAX_LENGTH,
  CUSTOMER_TERMS,
  defaultInvoiceNotes,
  invoiceCartLines,
  invoiceDeviceIds,
  invoiceDraftContent,
  invoiceLineAmount,
  invoiceLineBaseError,
  invoiceLineDiscountError,
  invoiceLineDiscountLabel,
  invoiceLineError,
  invoiceLineRepriceable,
  invoicePaperRows,
  invoiceRepriceShape,
  MEMO_MAX_LENGTH,
  singleLine,
  withBaseUnitPrice,
  withEnteredInvoicePrice,
  withInvoicePack,
  type InvoiceEditorLine,
  type InvoiceEditorState,
} from "./invoice-editor-model"
import { duplicateInvoiceFromDraft } from "./invoice-duplicate"
import { invoiceDraftsLink } from "./invoice-links"
import { InvoiceReviewSheet } from "./invoice-review-sheet"
import { InvoiceTermsField } from "./invoice-terms-field"
import { invoiceTermsError, plannedInvoiceTerms } from "./invoice-terms"
import { useDuplicateInvoiceDraft } from "./use-duplicate-invoice"

const NO_CART_LINES: CartLine[] = []

/**
 * Draft-content field names held behind "More details". A server validation
 * error naming any of them opens the section so the problem is visible.
 */
const MORE_DETAILS_ERROR_FIELDS = [
  "discount",
  "discount_amount",
  "manual_discount_reason",
  "warranty_policy_id",
  "customer_reference",
  "customer_notes",
  "memo",
]

/** Promotion amount between gross and net, when both are known. */
function promotionDiscount(
  gross: string | null,
  net: string | null
): string | null {
  if (!gross || !net) return null
  try {
    return subMoney(gross, net)
  } catch {
    return null
  }
}

/**
 * Why the invoice cannot be reviewed yet, or null when it can. Every rule
 * is rechecked by the server when the invoice is posted.
 */
function reviewBlock({
  saved,
  lines,
  autosaveStatus,
  customerPending,
  termsError,
}: {
  saved: boolean
  lines: readonly InvoiceEditorLine[]
  autosaveStatus: AutosaveStatus
  customerPending: boolean
  termsError: string | null
}): string | null {
  if (!lines.length) return "Add at least one item."
  if (!saved) return "Saving the draft…"
  if (customerPending) return "Updating prices for the customer…"
  if (lines.some((line) => invoiceLineError(line)))
    return "Fix the lines that need attention."
  if (lines.some((line) => line.price_needs_confirmation))
    return "Confirm the changed prices."
  if (termsError) return "Fix the payment terms."
  if (autosaveStatus === "conflict")
    return "This draft changed elsewhere. Review it first."
  if (autosaveStatus === "failed")
    return "The latest changes are not saved. Try again first."
  return null
}

/**
 * Full-page invoice editor: customer → lines → reference and notes → internal
 * memo, beside a live draft paper. The draft is created on the first
 * discrete change (choosing a customer or adding an item), then autosaved
 * with its expected version. Review invoice opens a guided sheet for payment
 * and date; only Post invoice there posts stock and accounting.
 */
export function InvoiceEditorPage({
  draft,
  initialState,
  savedContent,
  focusItemSearch = false,
}: {
  /** The saved draft, or null on `/invoices/new`. */
  draft: InvoiceDraftView | null
  initialState: InvoiceEditorState
  /** Content saved as `draft.version`; defaults to the initial state. */
  savedContent?: InvoiceDraftContent
  focusItemSearch?: boolean
}) {
  const { user } = useAuth()
  // Price changes, packs and promotion replacement follow the per-person
  // price permission.
  const canOverridePrice = can(user, "price_override")
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const settingsActions = useDocumentSettingsActionGroup()
  const defaultNotes = defaultInvoiceNotes(settings.data?.invoice_default_notes)
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const [state, setState] = useState(initialState)
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  })
  const [actionError, setActionError] = useState<unknown>(null)
  // The review sheet's definite posting rejection, kept so a field error
  // naming a More details field opens the section for correction.
  const [postError, setPostError] = useState<unknown>(null)
  const [lineMessage, setLineMessage] = useState("")
  const [customerPending, setCustomerPending] = useState(false)
  const customerSequence = useRef(0)
  const [dialog, setDialog] = useState<"conflict" | "discard" | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewVersion, setReviewVersion] = useState<number | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [posted, setPosted] = useState<DocumentView | null>(null)
  const [closed, setClosed] = useState<{
    view: InvoiceDraftView | null
  } | null>(null)
  const [leaving, setLeaving] = useState(false)
  // Posting found a newer saved version than the one reviewed: the autosave
  // version is stale until the conflict is reviewed.
  const [postedVersionStale, setPostedVersionStale] = useState(false)
  const versionRef = useRef(draft?.version ?? 0)

  const hasDevice = state.lines.some((line) => line.kind === "device")
  const warrantiesEnabled =
    settings.data?.capabilities?.warranties !== false && hasDevice
  const warranties = useQuery({
    queryKey: keys.warranties,
    queryFn: fetchWarrantyPolicies,
    enabled: warrantiesEnabled,
  })

  // Autosave of a saved draft (paused while reviewing or once closed).
  const content = invoiceDraftContent(state)
  const [baseline] = useState<InvoiceDraftContent>(
    () => savedContent ?? invoiceDraftContent(initialState)
  )
  const autosave = useAutosave<InvoiceDraftContent>({
    value: content,
    savedValue: baseline,
    savedVersion: draft?.version ?? 0,
    enabled: Boolean(draft) && !reviewOpen && !posted && !closed && !leaving,
    draftKey: draft?.id ?? "new",
    save: async ({ value, expectedVersion }) => {
      if (!draft) throw new Error("Save the draft before autosaving.")
      const updated = await updateInvoiceDraft(draft.id, {
        expected_version: expectedVersion,
        content: value,
      })
      versionRef.current = updated.version
      queryClient.setQueryData(keys.invoiceDraft(updated.id), updated)
      void queryClient.invalidateQueries({ queryKey: keys.invoiceDraftPages })
      return { version: updated.version }
    },
  })

  const saveStatus: AutosaveStatus = postedVersionStale
    ? "conflict"
    : autosave.status

  // A posted or discarded draft can no longer be saved: show it as closed.
  const closedError = isInvoiceDraftClosed(autosave.error)
  const closedDraft = useQuery({
    queryKey: businessQueryKey(["invoice-drafts", "closed", draft?.id ?? ""]),
    queryFn: () => fetchInvoiceDraft(draft?.id ?? ""),
    enabled: Boolean(closedError && draft),
    retry: false,
  })

  // First save of a new draft: one attempt, resent unchanged after a failure.
  const createKey = useIdempotencyKey("invoice-draft")
  const createAttempt = useRef<{
    key: string
    content: InvoiceDraftContent
    fromItemSearch: boolean
  } | null>(null)
  const createdPath = useRef<string | null>(null)
  const create = useMutation({
    mutationFn: (attempt: {
      key: string
      content: InvoiceDraftContent
      fromItemSearch: boolean
    }) =>
      createInvoiceDraft({
        idempotency_key: attempt.key,
        content: attempt.content,
      }),
    onSuccess: (view, attempt) => {
      createAttempt.current = null
      createKey.rotate()
      queryClient.setQueryData(keys.invoiceDraft(view.id), view)
      void queryClient.invalidateQueries({ queryKey: keys.invoiceDraftPages })
      createdInvoiceDraftHandoffs.set(view.id, {
        state: latest.current,
        savedContent: attempt.content,
        focusItemSearch:
          attempt.fromItemSearch &&
          canKeepScanFocus(
            searchRegion.current?.querySelector<HTMLInputElement>(
              "input[role='combobox']"
            ) ?? null
          ),
      })
      createdPath.current = `/invoices/drafts/${view.id}`
      toast.success("Draft saved — it’s in Invoices › Drafts", {
        description: "Changes now save automatically.",
      })
      void navigate({
        to: "/invoices/drafts/$draftId",
        params: { draftId: view.id },
        replace: true,
      })
    },
  })

  function createIfReady(next: InvoiceEditorState, fromItemSearch = false) {
    if (draft || create.isPending || create.isSuccess) return
    if (!next.party_id && !next.lines.length) return
    createAttempt.current ??= {
      key: createKey.key,
      content: invoiceDraftContent(next),
      fromItemSearch,
    }
    create.mutate(createAttempt.current)
  }

  /** Applies an edit; discrete edits may create the draft. */
  function commit(
    next: InvoiceEditorState,
    discrete: boolean,
    fromItemSearch = false
  ) {
    latest.current = next
    setState(next)
    if (discrete) createIfReady(next, fromItemSearch)
  }

  function patch(fields: Partial<InvoiceEditorState>) {
    commit({ ...latest.current, ...fields }, false)
  }

  function patchLine(
    key: string,
    change: (line: InvoiceEditorLine) => InvoiceEditorLine,
    discrete = false
  ) {
    commit(
      {
        ...latest.current,
        lines: latest.current.lines.map((line) =>
          line.key === key ? change(line) : line
        ),
      },
      discrete
    )
  }

  // A customer preselected from a link is not an edit: only changes count.
  const hasContent =
    Boolean(
      state.lines.length ||
      state.party_id ||
      state.memo.trim() ||
      state.customer_reference.trim() ||
      state.customer_notes.trim()
    ) && JSON.stringify(content) !== JSON.stringify(baseline)
  const leaveGuard = useLeaveGuard({
    when:
      posted || closed || closedError || leaving
        ? false
        : draft
          ? reviewOpen || autosaveNeedsLeaveGuard(saveStatus)
          : hasContent && !create.isSuccess,
    allows: useCallback(
      (pathname: string) => pathname === createdPath.current,
      []
    ),
  })

  async function changeCustomer(partyId: string | null) {
    const sequence = customerSequence.current + 1
    customerSequence.current = sequence
    setActionError(null)
    // Terms changed for one customer do not carry over to another.
    const terms =
      partyId === latest.current.party_id
        ? latest.current.terms
        : CUSTOMER_TERMS
    const targets = latest.current.lines.filter(invoiceLineRepriceable)
    if (!targets.length) {
      commit({ ...latest.current, party_id: partyId, terms }, true)
      return
    }
    setCustomerPending(true)
    try {
      const repriced = await repriceLinesForCustomer(
        targets.map(invoiceRepriceShape),
        partyId ?? ""
      )
      if (customerSequence.current !== sequence) return
      const byKey = new Map(repriced.map((line) => [line.key, line]))
      commit(
        {
          ...latest.current,
          party_id: partyId,
          terms,
          lines: latest.current.lines.map((line) => {
            const next = byKey.get(line.key)
            return next ? applyRepricedLine(line, next) : line
          }),
        },
        true
      )
    } catch (error) {
      if (customerSequence.current !== sequence) return
      setActionError(
        error instanceof ApiRequestError
          ? error
          : new Error("Could not refresh customer pricing")
      )
    } finally {
      if (customerSequence.current === sequence) setCustomerPending(false)
    }
  }

  function addItem(item: ResolvedItem) {
    const profile =
      item.kind === "variant"
        ? (unitProfiles.data ?? []).find(
            (entry) => entry.variant_id === item.id
          )
        : undefined
    const result = addInvoiceLine(
      latest.current.lines,
      item,
      profile?.stock_precision_class ?? null
    )
    setLineMessage(result.message ?? "")
    commit({ ...latest.current, lines: result.lines }, true, true)
  }

  /**
   * Chooses an active pack or the base unit. A line reloaded with a pack has
   * no base-unit price yet, so clearing its pack reads the saved price.
   */
  function changePack(key: string, packVersionId: string) {
    const current = latest.current.lines.find((line) => line.key === key)
    if (!current) return
    const pack = (unitProfiles.data ?? [])
      .find((profile) => profile.variant_id === current.variant_id)
      ?.packs.find((item) => item.id === packVersionId && item.is_active)
    const next = withInvoicePack(
      current,
      pack ? { id: pack.id, symbol: pack.symbol } : null
    )
    patchLine(key, () => next, true)
    if (next.pack_version_id || next.price_source || !next.variant_id) return
    const partyId = latest.current.party_id
    resolvePrice("variant", next.variant_id, partyId ?? undefined)
      .then((resolved) => {
        if (latest.current.party_id !== partyId) return
        patchLine(key, (line) => withBaseUnitPrice(line, resolved))
      })
      .catch(() => {
        /* The price stays editable; staff enter it. */
      })
  }

  // Live totals through the shared sale totals (gross, discounts, net).
  // Line discounts and the manual discount are sent to the preview, which
  // reports that they replace automatic promotions (never stacked).
  const cartLines = useMemo(() => invoiceCartLines(state.lines), [state.lines])
  const totals = useSaleTotals({
    lines: cartLines ?? NO_CART_LINES,
    partyId: state.party_id ?? "",
    discount: state.discount,
    previewManualDiscount: true,
  })
  const complete = Boolean(cartLines && cartLines.length)
  const gross = complete ? totals.draftGross : null
  const net = complete ? totals.draftNet : null
  const manualDiscount = parseStaffMoney(state.discount.trim() || "0.00")
  const manualDiscountActive = Boolean(
    manualDiscount && !moneyEqual(manualDiscount, "0.00")
  )
  const lineDiscountActive = Boolean(cartLines && hasLineDiscounts(cartLines))
  const staffDiscountActive = manualDiscountActive || lineDiscountActive
  // Every discount between gross and net (promotions or staff discounts).
  const totalDiscount = promotionDiscount(gross, net)
  const totalsPending =
    complete &&
    (!totals.cartSettled ||
      (totals.promotionPreview.isFetching && !staffDiscountActive))
  const replacedBy = staffDiscountActive
    ? totals.promotionPreview.data?.promotions_replaced_by
    : null
  const replacedPromotion = totals.promotionPreview.data?.discount

  const partyList = parties.data ?? []
  const customer = state.party_id
    ? partyList.find((party) => party.id === state.party_id)
    : undefined

  // Planned invoice date for the due date: the server's Qatar business date.
  const readiness = useQuery({
    queryKey: keys.transactionDate,
    queryFn: fetchTransactionDateReadiness,
    enabled: Boolean(state.party_id),
  })
  const businessDate = readiness.data?.today ?? null
  const plannedTerms = customer
    ? plannedInvoiceTerms(
        customer.effective_customer_payment_terms_days,
        state.terms,
        businessDate
      )
    : null
  const termsError = state.party_id
    ? invoiceTermsError(state.terms, businessDate)
    : null

  const block = reviewBlock({
    saved: Boolean(draft),
    lines: state.lines,
    autosaveStatus: saveStatus,
    customerPending,
    termsError,
  })
  const busy = preparing || create.isPending || customerPending

  // "More details" stays collapsed until staff need it: it opens itself when
  // any held field has a value or a server validation error names it. A
  // non-empty prefilled default note counts as a value because it will print.
  const discountEntry = state.discount.trim()
  const moreDetailsHasValue =
    (discountEntry !== "" &&
      discountEntry !== "0" &&
      discountEntry !== "0.00") ||
    state.manual_discount_reason.trim() !== "" ||
    state.warranty_policy_id !== "" ||
    state.customer_reference.trim() !== "" ||
    state.customer_notes.trim() !== "" ||
    state.memo.trim() !== ""
  const moreDetailsHasError = [
    actionError,
    create.error,
    autosave.error,
    postError,
  ].some(
    (error) =>
      error instanceof ApiRequestError &&
      MORE_DETAILS_ERROR_FIELDS.some((field) => error.fieldErrors[field])
  )
  const [moreOpen, setMoreOpen] = useState(false)
  const moreExpanded = moreOpen || moreDetailsHasValue || moreDetailsHasError
  // Latch: once the section opens for a value or error it stays open until
  // the user closes it, so clearing a field never collapses it mid-edit.
  const moreNeedsLatch = moreDetailsHasValue || moreDetailsHasError
  /* oxlint-disable react/set-state-in-effect -- latch More details open once a value or error reveals it */
  useEffect(() => {
    if (moreNeedsLatch) setMoreOpen(true)
  }, [moreNeedsLatch])
  /* oxlint-enable react/set-state-in-effect */

  // The paper stays a calm placeholder until the minimum worth previewing
  // exists: a chosen customer or at least one line (walk-in invoices too).
  const previewReady = state.lines.length > 0 || Boolean(customer)

  async function openReview() {
    if (!draft || block || busy) return
    setPreparing(true)
    setActionError(null)
    setPostError(null)
    try {
      const version = await autosave.flush()
      versionRef.current = version
      setReviewVersion(version)
      setReviewOpen(true)
    } catch (error) {
      setActionError(error)
    } finally {
      setPreparing(false)
    }
  }

  async function resolveConflict(keepMine: boolean) {
    if (!draft) return
    try {
      const fresh = await fetchInvoiceDraft(draft.id)
      queryClient.setQueryData(keys.invoiceDraft(fresh.id), fresh)
      setDialog(null)
      if (fresh.status !== "open") {
        setClosed({ view: fresh })
        return
      }
      setPostedVersionStale(false)
      versionRef.current = fresh.version
      if (keepMine) {
        autosave.rebase(fresh.content, fresh.version)
        void autosave.flush().catch(() => undefined)
        return
      }
      const serverState = await editorStateFromDraft(
        fresh,
        await loadDraftCatalog(queryClient)
      )
      autosave.rebase(invoiceDraftContent(serverState), fresh.version)
      latest.current = serverState
      setState(serverState)
    } catch (error) {
      setActionError(error)
    }
  }

  const discard = useMutation({
    mutationFn: async () => {
      if (!draft) return
      const version = await autosave.flush().catch(() => versionRef.current)
      await discardInvoiceDraft(draft.id, version)
    },
    onSuccess: () => {
      setDialog(null)
      setLeaving(true)
      toast.success("Draft discarded")
      void queryClient.invalidateQueries({ queryKey: keys.invoiceDraftPages })
      void navigate({ ...invoiceDraftsLink(), replace: true })
    },
    onError: (error) => {
      if (!isInvoiceDraftClosed(error) || !draft) return
      setDialog(null)
      void fetchInvoiceDraft(draft.id)
        .then((view) => setClosed({ view }))
        .catch(() => setClosed({ view: null }))
    },
  })

  // Duplicate draft: save pending edits first, then copy the saved content.
  const duplicate = useDuplicateInvoiceDraft()
  const [duplicatePreparing, setDuplicatePreparing] = useState(false)
  async function duplicateDraft() {
    if (!draft || duplicate.pending || duplicatePreparing) return
    setDuplicatePreparing(true)
    setActionError(null)
    try {
      const version = await autosave.flush()
      duplicate.duplicate(duplicateInvoiceFromDraft(latestContent()), {
        source: `${draft.id}:${version}`,
        label: "this draft",
      })
    } catch (error) {
      setActionError(error)
    } finally {
      setDuplicatePreparing(false)
    }
  }
  function latestContent() {
    return invoiceDraftContent(latest.current)
  }

  // Keyboard: / or Ctrl/Cmd+K find an item, Ctrl/Cmd+Enter reviews,
  // Ctrl/Cmd+S saves now.
  const searchRegion = useRef<HTMLDivElement>(null)
  useEditorShortcuts({
    searchRegion,
    enabled: !reviewOpen && !posted && !closed && !closedError && !leaving,
    primaryEnabled: Boolean(draft) && !block && !busy && !reviewOpen,
    onPrimary: () => void openReview(),
    onSave: () => {
      if (draft) void autosave.flush().catch(() => undefined)
      else createIfReady(latest.current)
    },
  })

  if (closed || closedError)
    return (
      <InvoiceDraftClosed draft={closed?.view ?? closedDraft.data ?? null} />
    )

  const indicatorStatus: AutosaveStatus = reviewOpen
    ? "saved"
    : draft
      ? saveStatus
      : create.isPending
        ? "saving"
        : create.isError
          ? "failed"
          : hasContent
            ? "unsaved"
            : "incomplete"

  const rows: LineItemRow[] = state.lines.map((line) => {
    const profile =
      line.kind === "accessory"
        ? (unitProfiles.data ?? []).find(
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
    return {
      key: line.key,
      kind:
        line.kind === "device"
          ? "device"
          : line.kind === "service"
            ? "service"
            : "variant",
      title: line.title,
      identifiers: line.identifiers,
      quantity: line.kind === "accessory" ? line.quantity : "1",
      // An invoice sells a device or service once: only accessories vary.
      quantityEditable: line.kind === "accessory",
      unitLabel:
        line.kind === "accessory"
          ? (line.pack_symbol ?? line.base_unit_symbol)
          : null,
      baseUnitLabel:
        line.kind === "accessory"
          ? (line.base_unit_symbol ?? profile?.base_unit_symbol ?? null)
          : null,
      packOptions: packs,
      packValue: line.pack_version_id ?? "",
      unitPrice: line.unit_price,
      priceEditable:
        !line.attention &&
        (canOverridePrice ||
          (!line.pack_version_id && !line.price_source?.price) ||
          false),
      amount: invoiceLineAmount(line),
      error: invoiceLineBaseError(line),
      needsConfirmation: line.price_needs_confirmation,
      discount: {
        mode: line.discount_mode,
        value: line.discount_value,
        label: invoiceLineDiscountLabel(line),
        error: invoiceLineDiscountError(line),
      },
    }
  })

  const primaryButton = (
    <Button
      size="header-action"
      disabled={Boolean(block) || busy || reviewOpen}
      aria-describedby={block ? "invoice-review-reason" : undefined}
      onClick={() => void openReview()}
    >
      {preparing ? <Spinner data-icon="inline-start" /> : null}
      Review invoice
    </Button>
  )

  const header = (
    <WorkspaceToolbar
      leading={
        <Link
          {...(draft ? invoiceDraftsLink() : { to: "/invoices" as const })}
          aria-label="Back to invoices"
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
      title={draft ? "Invoice draft" : "New invoice"}
      titleProps={{ compact: true }}
      metaOnPhone
      meta={
        <AutosaveIndicator
          status={indicatorStatus}
          onRetry={() =>
            draft
              ? void autosave.flush().catch(() => undefined)
              : createIfReady(latest.current)
          }
          onReview={() => setDialog("conflict")}
        />
      }
      actions={
        <>
          <EditorShortcutsHelp primaryLabel="Review invoice" />
          {draft || settingsActions ? (
            <DocumentActionsMenu
              disabled={
                busy ||
                discard.isPending ||
                duplicate.pending ||
                duplicatePreparing
              }
              compactOnPhone
              groups={[
                {
                  id: "draft",
                  actions: !draft
                    ? []
                    : [
                        {
                          id: "duplicate",
                          label: "Duplicate draft",
                          onSelect: () => void duplicateDraft(),
                          disabledReason: !state.lines.some(
                            (line) => line.kind !== "device"
                          )
                            ? "Only device lines — a device is sold once"
                            : duplicate.pending || duplicatePreparing
                              ? "Creating the new draft…"
                              : undefined,
                        },
                        {
                          id: "discard",
                          label: "Discard draft",
                          variant: "destructive",
                          onSelect: () => setDialog("discard"),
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
    <fieldset
      disabled={reviewOpen || discard.isPending}
      className="flex min-w-0 flex-col gap-6 pb-4"
    >
      <legend className="sr-only">Invoice details</legend>
      {block && state.lines.length ? (
        <p id="invoice-review-reason" className="text-sm text-muted-foreground">
          Review invoice: {block}
        </p>
      ) : null}
      {actionError ? (
        <ErrorAlert error={actionError} title="Could not continue" />
      ) : null}
      {create.error ? (
        <ErrorAlert
          error={create.error}
          title="Could not save draft"
          recovery="Your entries are kept. Try again — the draft won't be saved twice."
          onRetry={() => createIfReady(latest.current)}
        />
      ) : null}
      {draft && saveStatus === "failed" && autosave.error ? (
        <ErrorAlert
          error={autosave.error}
          title="Latest changes not saved"
          recovery={autosaveRecovery(autosave.retryRepeats)}
          onRetry={() => void autosave.flush().catch(() => undefined)}
        />
      ) : null}
      {postError ? (
        <ErrorAlert error={postError} title="Could not save invoice" />
      ) : null}
      <FieldGroup density="form-compact">
        <CustomerCombobox
          value={state.party_id}
          onChange={(partyId) => void changeCustomer(partyId)}
          parties={partyList}
          disabled={customerPending}
          canAdd={can(user, "party_write")}
        />
        {customerPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            Updating prices for the customer…
          </p>
        ) : null}
        {customer ? (
          <InvoiceCustomerDetails
            party={customer}
            canEdit={can(user, "party_write")}
          />
        ) : null}
        {customer ? (
          <InvoiceTermsField
            customerTermsDays={customer.effective_customer_payment_terms_days}
            invoiceDate={businessDate}
            value={state.terms}
            onChange={(terms) => patch({ terms })}
            disabled={customerPending}
          />
        ) : null}
        <div ref={searchRegion} className="contents">
          <ItemSearchField
            autoFocusOnMount={focusItemSearch}
            customerId={state.party_id}
            existingDeviceIds={invoiceDeviceIds(state.lines)}
            onResolved={addItem}
            disabled={customerPending}
          />
        </div>
        <p role="status" className="text-xs font-medium text-primary">
          {lineMessage}
        </p>
      </FieldGroup>
      <LineItemsTable
        rows={rows}
        emptyHint={
          <span className="max-md:hidden">
            Press <Kbd>/</Kbd> to search.
          </span>
        }
        disabled={customerPending}
        onQuantityChange={(key, quantity) =>
          patchLine(key, (line) => ({ ...line, quantity }))
        }
        onUnitPriceChange={(key, price) =>
          patchLine(key, (line) => withEnteredInvoicePrice(line, price))
        }
        onConfirmPrice={(key) => patchLine(key, confirmInvoiceLinePrice)}
        onDiscountChange={(key, discount) =>
          patchLine(key, (line) => ({
            ...line,
            discount_mode: discount.mode,
            discount_value: discount.value,
          }))
        }
        onPackChange={canOverridePrice ? changePack : undefined}
        onRemove={(key) =>
          commit(
            {
              ...latest.current,
              lines: latest.current.lines.filter((line) => line.key !== key),
            },
            true
          )
        }
      />
      <DocumentTotals
        subtotal={gross}
        lineDiscounts={complete ? totals.lineDiscount : null}
        discount={
          manualDiscountActive
            ? manualDiscount
            : staffDiscountActive
              ? null
              : totalDiscount
        }
        discountLabel={
          manualDiscountActive ? "Document discount" : "Promotions"
        }
        total={net}
        pending={totalsPending}
        note="Estimate only. The saved invoice has the final amounts."
      />
      {replacedBy ? (
        <p role="status" className="text-sm text-muted-foreground">
          Automatic promotions are replaced by your discounts
          {replacedPromotion && !moneyEqual(replacedPromotion, "0.00")
            ? ` (they would have given QAR ${replacedPromotion})`
            : ""}
          . They never stack.
        </p>
      ) : null}
      {complete && totals.promotionPreview.isError && !staffDiscountActive ? (
        <ErrorAlert
          error={totals.promotionPreview.error}
          title="Promotions unavailable"
          onRetry={() => void totals.promotionPreview.refetch()}
        />
      ) : null}
      <Collapsible open={moreExpanded} onOpenChange={setMoreOpen}>
        <CollapsibleTrigger
          render={<Button type="button" variant="ghost" size="sm" />}
        >
          More details
        </CollapsibleTrigger>
        <CollapsibleContent>
          <FieldGroup density="form-compact">
            <Field>
              <FieldLabel htmlFor="invoice-discount">
                Manual discount (QAR)
              </FieldLabel>
              <Input
                id="invoice-discount"
                value={state.discount}
                inputMode="decimal"
                autoComplete="off"
                onChange={(event) => patch({ discount: event.target.value })}
              />
              <FieldDescription>
                Eligible promotions apply automatically. A manual discount or
                line discounts replace them; they never stack.
              </FieldDescription>
            </Field>
            {canOverridePrice && manualDiscountActive && !lineDiscountActive ? (
              <Field>
                <FieldLabel htmlFor="invoice-discount-reason">
                  Promotion replacement reason
                </FieldLabel>
                <Input
                  id="invoice-discount-reason"
                  value={state.manual_discount_reason}
                  maxLength={500}
                  autoComplete="off"
                  onChange={(event) =>
                    patch({ manual_discount_reason: event.target.value })
                  }
                />
                <FieldDescription>
                  Required only when replacing an automatic promotion.
                </FieldDescription>
              </Field>
            ) : null}
            {warrantiesEnabled ? (
              <Field>
                <FieldLabel htmlFor="invoice-warranty">
                  Warranty terms
                </FieldLabel>
                <AppSelect
                  id="invoice-warranty"
                  value={state.warranty_policy_id}
                  onChange={(value) => patch({ warranty_policy_id: value })}
                  placeholder="Default warranty terms"
                  clearLabel={
                    state.warranty_policy_id
                      ? "Use default warranty terms"
                      : undefined
                  }
                  options={(warranties.data ?? []).map((policy) => ({
                    value: policy.id,
                    label: policy.name,
                  }))}
                />
                <FieldDescription>
                  Saved with each sold device when the invoice is saved.
                </FieldDescription>
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="invoice-reference">
                Customer reference
              </FieldLabel>
              <Input
                id="invoice-reference"
                value={state.customer_reference}
                maxLength={CUSTOMER_REFERENCE_MAX_LENGTH}
                autoComplete="off"
                dir="auto"
                onChange={(event) =>
                  patch({ customer_reference: singleLine(event.target.value) })
                }
              />
              <FieldDescription>
                Printed on the invoice. Optional.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="invoice-notes">
                Notes shown to customer
              </FieldLabel>
              <Textarea
                id="invoice-notes"
                value={state.customer_notes}
                maxLength={CUSTOMER_NOTES_MAX_LENGTH}
                dir="auto"
                onChange={(event) =>
                  patch({ customer_notes: event.target.value })
                }
              />
              <FieldDescription>
                {defaultNotes && state.customer_notes.trim() === defaultNotes
                  ? "Default notes from Invoices & quotes settings. Edit or clear them for this invoice; they print exactly as written."
                  : "Printed on the invoice exactly as written."}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="invoice-memo">Internal memo</FieldLabel>
              <Textarea
                id="invoice-memo"
                value={state.memo}
                maxLength={MEMO_MAX_LENGTH}
                dir="auto"
                onChange={(event) => patch({ memo: event.target.value })}
              />
              <FieldDescription>
                Staff only. Never printed on the invoice.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CollapsibleContent>
      </Collapsible>
      <p className="text-sm text-muted-foreground">
        Saving a draft does not reserve stock or move money. Prices, stock and
        credit are checked again when you save the invoice.
      </p>
    </fieldset>
  )

  const preview = previewReady ? (
    <PaperPreview label="Invoice preview">
      <DraftDocumentPaper
        kind="invoice"
        issuerName={settings.data?.shop_name || "Your shop"}
        customer={
          customer
            ? { name: customer.display_name, contact: partyContact(customer) }
            : null
        }
        lines={invoicePaperRows(state.lines)}
        totals={
          gross && net
            ? {
                subtotal: gross,
                discount: totalDiscount ?? "0.00",
                total: net,
              }
            : null
        }
        reference={state.customer_reference}
        notes={state.customer_notes}
        expectedTermsDays={plannedTerms ? plannedTerms.days : null}
        expectedDueOn={plannedTerms?.dueOn ?? null}
        presentation={currentPaperPresentation(settings.data)}
      />
    </PaperPreview>
  ) : (
    <div role="region" aria-label="Invoice preview">
      <Empty kind="nothing-yet">
        <EmptyHeader>
          <EmptyTitle>No preview yet</EmptyTitle>
          <EmptyDescription>
            Choose a customer or add an item to see the invoice.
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
          {net ? <MoneyText value={net} /> : "—"}
        </span>
        {primaryButton}
      </TaskActionBar>
    </div>
  )

  return (
    <>
      <DocumentEditorLayout
        header={header}
        form={form}
        preview={preview}
        actionBar={actionBar}
      />
      <LeaveGuardDialog guard={leaveGuard} />
      {draft ? (
        <InvoiceReviewSheet
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          draftLink={
            reviewVersion !== null
              ? { id: draft.id, version: reviewVersion }
              : null
          }
          state={state}
          lines={cartLines ?? NO_CART_LINES}
          customerLabel={customer?.display_name}
          customerHasOverdue={Boolean(customer?.has_overdue_receivables)}
          customerTermsDays={
            customer ? customer.effective_customer_payment_terms_days : null
          }
          totals={{
            draftGross: gross,
            draftNet: net,
            lineDiscount: totals.lineDiscount,
            cartSettled: totals.cartSettled,
            promotionToken: totals.promotionPreview.data?.token,
            promotionPending: totals.promotionPreview.isPending,
            promotionError: totals.promotionPreview.isError,
          }}
          onPosted={(document) => {
            setPostError(null)
            setPosted(document)
            queryClient.setQueryData(
              keys.invoiceDraft(draft.id),
              (current: InvoiceDraftView | undefined) =>
                current
                  ? {
                      ...current,
                      status: "consumed" as const,
                      consumed_document_id: document.id,
                      consumed_document_number: document.doc_number,
                    }
                  : current
            )
            void Promise.all([
              queryClient.invalidateQueries({
                queryKey: keys.invoiceDraftPages,
              }),
              queryClient.invalidateQueries({
                queryKey: businessQueryKey(["documents"]),
              }),
            ])
          }}
          onRejected={(error) => {
            // Another save made the reviewed version stale: review the
            // conflict (keep or discard local edits) before posting again.
            if (isInvoiceDraftChanged(error)) {
              setReviewOpen(false)
              setPostedVersionStale(true)
              setDialog("conflict")
              return
            }
            if (isInvoiceDraftClosed(error)) {
              void fetchInvoiceDraft(draft.id)
                .then((view) => {
                  if (view.status !== "open") {
                    setReviewOpen(false)
                    setClosed({ view })
                  }
                })
                .catch(() => undefined)
              return
            }
            // A rejection that names an editor field goes back to the editor,
            // beside the fields it names; anything else (period, credit,
            // promotion) stays in the review sheet, which shows the error.
            if (
              error instanceof ApiRequestError &&
              MORE_DETAILS_ERROR_FIELDS.some(
                (field) => error.fieldErrors[field]
              )
            ) {
              setReviewOpen(false)
              setPostError(error)
            }
          }}
          onClose={() => {
            setLeaving(true)
            setReviewOpen(false)
            void navigate({ to: "/invoices", replace: true })
          }}
        />
      ) : null}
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
      <AlertDialog
        open={dialog === "discard"}
        onOpenChange={(open) => {
          if (!open && !discard.isPending) setDialog(null)
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              The draft is closed for everyone and leaves the Drafts list. No
              invoice has been saved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {discard.error && !isInvoiceDraftClosed(discard.error) ? (
            <ErrorAlert error={discard.error} title="Draft not discarded" />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={discard.isPending}>
              Keep draft
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={discard.isPending}
              onClick={() => discard.mutate()}
            >
              {discard.isPending ? "Discarding…" : "Discard draft"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
