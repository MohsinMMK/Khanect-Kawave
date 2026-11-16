/**
 * One primary action per quote lifecycle state, plus the Actions menu
 * entries. Pure: the pages decide how each action runs. Unavailable actions
 * keep a visible reason instead of disappearing (see DocumentActionsMenu).
 */
import {
  Cancel01Icon,
  FileDownloadIcon,
  FileValidationIcon,
  Invoice01Icon,
  Invoice02Icon,
  Link01Icon,
  PencilEdit01Icon,
  RefreshIcon,
  SentIcon,
  ShoppingCartCheck01Icon,
  ThumbsUpIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import type { SalesWorkItem } from "@/lib/types"

/**
 * How a quotation is issued and accepted:
 * - `detailed`: a frozen revision (issue/approve/send/PDF endpoints).
 * - `legacy`: the original issue/accept endpoints, no frozen revision.
 * - `unknown`: the revision could not be read; act only after Reload.
 */
type QuotePath = "detailed" | "legacy" | "unknown"

/** Result of reading the current quote revision. */
export type RevisionRead =
  | {
      status: "loaded"
      state: string
      /** The revision's valid-until instant; past it no link can be made. */
      expiresAt?: string
    }
  | { status: "missing" }
  | { status: "pending" }
  | { status: "error" }
  | { status: "skipped" }

export type QuoteCapabilities = {
  /** Owner or accountant: acceptance, revision and stock holds. */
  books: boolean
  /** `sales_document_read`: may read frozen revisions. */
  readRevision: boolean
  /** `sales_document_issue`: issues frozen detailed revisions. */
  issueRevision: boolean
  /** `delivery_request`: sends approval links and reads delivery history. */
  send: boolean
  /** The server cannot email documents now: Send approval link is hidden. */
  deliveryOff?: boolean
  /** `document_export`: downloads verified PDFs. */
  exportPdf: boolean
}

export type QuoteActionId =
  | "issue"
  | "send"
  | "share"
  | "record-acceptance"
  | "accept-order"
  | "convert"
  | "invoice-remaining"
  | "revise"
  | "download-pdf"
  | "reload"
  | "cancel"

export type QuoteAction = {
  id: QuoteActionId
  label: string
  /** When present the action is shown disabled with this reason. */
  disabledReason?: string
  destructive?: boolean
}

/** Each action's icon in the Actions and More menus. */
export const QUOTE_ACTION_ICONS: Record<QuoteActionId, IconSvgElement> = {
  issue: FileValidationIcon,
  send: SentIcon,
  share: Link01Icon,
  "record-acceptance": ThumbsUpIcon,
  "accept-order": ShoppingCartCheck01Icon,
  convert: Invoice01Icon,
  "invoice-remaining": Invoice02Icon,
  revise: PencilEdit01Icon,
  "download-pdf": FileDownloadIcon,
  reload: RefreshIcon,
  cancel: Cancel01Icon,
}

/** Editor save state that blocks issuing or accepting a draft. */
type DraftSaveBlock = "incomplete" | "conflict" | "failed" | null

type WorkFacts = Pick<
  SalesWorkItem,
  "kind" | "status" | "has_availability_changes"
>

const BOOKS_ONLY = "Owners and accountants mark quotes as accepted."
const REFRESH_FIRST = "Check current prices and stock first."
const REVISE_BOOKS_ONLY = "Owners and accountants edit sent quotes."
const EXPIRED_SHARE =
  "This quote has expired. Edit it with a new valid-until date first."

/** True once a loaded revision's valid-until instant has passed. */
export function revisionExpired(revision: RevisionRead, now: number): boolean {
  if (revision.status !== "loaded" || !revision.expiresAt) return false
  const expires = Date.parse(revision.expiresAt)
  return Number.isFinite(expires) && expires <= now
}

export function quotePath(
  work: Pick<SalesWorkItem, "kind" | "status">,
  revision: RevisionRead,
  caps: Pick<QuoteCapabilities, "issueRevision">
): QuotePath {
  if (work.kind !== "quotation") return "legacy"
  if (work.status === "draft") return caps.issueRevision ? "detailed" : "legacy"
  if (revision.status === "loaded") return "detailed"
  if (revision.status === "missing") return "legacy"
  if (revision.status === "skipped")
    return caps.issueRevision ? "unknown" : "legacy"
  return "unknown"
}

function draftBlockReason(block: DraftSaveBlock): string | undefined {
  if (block === "incomplete") return "Complete every line first."
  if (block === "conflict") return "Review the change made elsewhere first."
  if (block === "failed") return "Save the latest changes first."
  return undefined
}

/** The one header action for this state, or null when none applies. */
export function quotePrimaryAction({
  work,
  path,
  revision,
  caps,
  draftBlock = null,
}: {
  work: WorkFacts
  path: QuotePath
  revision: RevisionRead
  caps: QuoteCapabilities
  draftBlock?: DraftSaveBlock
}): QuoteAction | null {
  const availabilityBlock = work.has_availability_changes
    ? REFRESH_FIRST
    : undefined
  if (work.status === "draft") {
    if (work.kind === "quotation")
      return {
        id: "issue",
        label: "Send quote",
        disabledReason: draftBlockReason(draftBlock) ?? availabilityBlock,
      }
    if (work.kind === "sales_order" && caps.books)
      return {
        id: "accept-order",
        label: "Mark as accepted",
        disabledReason: draftBlockReason(draftBlock) ?? availabilityBlock,
      }
    return null
  }
  if (work.status === "issued" && work.kind === "quotation") {
    if (path === "unknown") return null
    if (path === "detailed") {
      // A customer decline leaves the work issued; staff revise for a new offer.
      if (revision.status === "loaded" && revision.state === "declined")
        return caps.books ? { id: "revise", label: "Edit quote" } : null
      if (revision.status !== "loaded" || revision.state !== "pending")
        return null
      if (caps.send && !caps.deliveryOff)
        return { id: "send", label: "Send approval link" }
      return caps.books
        ? { id: "record-acceptance", label: "Mark as accepted" }
        : null
    }
    return caps.books
      ? {
          id: "record-acceptance",
          label: "Mark as accepted",
          disabledReason: availabilityBlock,
        }
      : null
  }
  if (work.status === "accepted")
    return { id: "convert", label: "Convert to invoice" }
  if (work.status === "partially_fulfilled")
    return { id: "invoice-remaining", label: "Invoice remaining" }
  return null
}

/** Secondary actions for the Actions menu, in display order. */
export function quoteMenuActions({
  work,
  path,
  revision,
  caps,
  primary,
  now = Date.now(),
}: {
  work: WorkFacts
  path: QuotePath
  revision: RevisionRead
  caps: QuoteCapabilities
  primary: QuoteAction | null
  /** The instant compared with the revision's valid-until date. */
  now?: number
}): QuoteAction[] {
  const actions: QuoteAction[] = []
  const pendingRevision =
    revision.status === "loaded" && revision.state === "pending"
  if (
    work.status === "issued" &&
    work.kind === "quotation" &&
    path === "detailed" &&
    pendingRevision
  ) {
    // A view-only link for WhatsApp or copying; it never accepts. The
    // server refuses one past the valid-until date, so it says why.
    if (caps.send && caps.issueRevision)
      actions.push({
        id: "share",
        label: "Share link…",
        disabledReason: revisionExpired(revision, now)
          ? EXPIRED_SHARE
          : undefined,
      })
    actions.push({
      id: "record-acceptance",
      label: "Mark as accepted",
      disabledReason: caps.books ? undefined : BOOKS_ONLY,
    })
    actions.push({
      id: "revise",
      label: "Edit quote",
      disabledReason: caps.books ? undefined : REVISE_BOOKS_ONLY,
    })
  }
  if (
    work.status === "issued" &&
    work.kind === "quotation" &&
    path === "detailed" &&
    revision.status === "loaded" &&
    revision.state === "declined"
  )
    actions.push({
      id: "revise",
      label: "Edit quote",
      disabledReason: caps.books ? undefined : REVISE_BOOKS_ONLY,
    })
  if (
    work.status === "issued" &&
    work.kind === "quotation" &&
    path === "legacy" &&
    !caps.books
  )
    actions.push({
      id: "record-acceptance",
      label: "Mark as accepted",
      disabledReason: BOOKS_ONLY,
    })
  if (revision.status === "loaded")
    actions.push({
      id: "download-pdf",
      label: "Download PDF…",
      disabledReason: caps.exportPdf
        ? undefined
        : "Your role cannot export documents.",
    })
  actions.push({ id: "reload", label: "Reload" })
  // Once part of an order is invoiced the server refuses to cancel it, so
  // Cancel is only offered before the first invoice.
  if (
    work.status !== "fulfilled" &&
    work.status !== "partially_fulfilled" &&
    work.status !== "cancelled"
  )
    actions.push({
      id: "cancel",
      label: `Cancel ${cancelNoun(work.kind)}`,
      destructive: true,
    })
  return actions.filter((action) => action.id !== primary?.id)
}

/** Short noun for the cancel action: "Cancel quote", "Cancel order". */
export function cancelNoun(kind: SalesWorkItem["kind"]): string {
  return kind === "quotation"
    ? "quote"
    : kind === "held_cart"
      ? "held sale"
      : "order"
}

/** Notice shown instead of a primary action when the path is unknown. */
export function quotePathNotice(
  work: Pick<SalesWorkItem, "kind" | "status">,
  path: QuotePath,
  revision: RevisionRead
): string | null {
  return work.kind === "quotation" &&
    work.status === "issued" &&
    path === "unknown" &&
    revision.status !== "pending"
    ? "Quote could not be loaded — Reload"
    : null
}
