import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { fetchSalesWorkItem } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { SalesWorkFulfillmentResult, SalesWorkItem } from "@/lib/types"
import {
  quoteMenuActions,
  quotePath,
  quotePathNotice,
  quotePrimaryAction,
  type QuoteActionId,
} from "./quote-lifecycle"
import { useDuplicateQuote } from "./quote-duplicate"
import { quoteCapabilities, useQuoteRevision } from "./use-quote-revision"
import {
  useQuoteRevisionCommand,
  type QuoteCommandAction,
} from "./use-quote-revision-command"
import { useQuoteTransition } from "./use-quote-transition"

type QuoteRecordDialog = "accept" | "cancel" | "pdf" | "convert" | "share"

/** Stands in while only the register row is loaded; reads no revision. */
const NOT_LOADED = { kind: "held_cart", status: "draft" } as const

/**
 * The saved quote's actions, shared by the quote page and the register's
 * record sheet: the one primary action for its state, the menu, and the
 * dialog each opens. `work` is the loaded record; until it loads there are
 * no actions. `onAction` runs before an action opens its dialog.
 */
export function useQuoteRecordActions(
  workId: string,
  work: SalesWorkItem | undefined,
  onAction?: (id: QuoteActionId) => void
) {
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const caps = quoteCapabilities(user, books)
  const queryClient = useQueryClient()
  const revision = useQuoteRevision(
    work ?? { id: workId, ...NOT_LOADED },
    caps.readRevision && Boolean(work)
  )
  const path = work ? quotePath(work, revision.read, caps) : "unknown"
  const primary = work
    ? quotePrimaryAction({ work, path, revision: revision.read, caps })
    : null
  const menu = work
    ? quoteMenuActions({ work, path, revision: revision.read, caps, primary })
    : []
  const pathNotice = work ? quotePathNotice(work, path, revision.read) : null
  const transition = useQuoteTransition()
  const command = useQuoteRevisionCommand(workId)
  const duplicate = useDuplicateQuote()
  const [commandAction, setCommandAction] = useState<QuoteCommandAction | null>(
    null
  )
  const [dialog, setDialog] = useState<QuoteRecordDialog | null>(null)
  const [notice, setNotice] = useState("")
  const [reloadError, setReloadError] = useState<unknown>(null)
  const [reloading, setReloading] = useState(false)
  const busy =
    transition.pending || command.pending || reloading || duplicate.pending

  async function reloadWork() {
    const latest = await fetchSalesWorkItem(workId)
    queryClient.setQueryData(keys.salesWorkItem(latest.id), latest)
  }

  async function reload() {
    setReloading(true)
    setReloadError(null)
    try {
      await reloadWork()
      if (revision.read.status !== "skipped") await revision.query.refetch()
      setNotice("")
    } catch (error) {
      setReloadError(error)
    } finally {
      setReloading(false)
    }
  }

  function runAction(id: QuoteActionId) {
    if (transition.isLocked() || command.pending) return
    onAction?.(id)
    if (id === "send") setCommandAction("send")
    else if (id === "record-acceptance") {
      if (path === "detailed") setCommandAction("accept")
      else {
        transition.reset()
        setDialog("accept")
      }
    } else if (id === "revise") setCommandAction("revise")
    else if (id === "convert" || id === "invoice-remaining")
      setDialog("convert")
    else if (id === "download-pdf") setDialog("pdf")
    else if (id === "share") setDialog("share")
    else if (id === "reload") void reload()
    else if (id === "cancel") {
      transition.reset()
      setDialog("cancel")
    }
  }

  /**
   * The conversion posted a sale, so everything a posting changes refreshes
   * (stock, invoices, till, customer balance, Home), not only the orders.
   */
  async function posted(result: SalesWorkFulfillmentResult) {
    queryClient.setQueryData(keys.salesWorkItem(workId), result.work_item)
    const refreshed = await refreshAfterPosting(queryClient)
    if (!refreshed)
      toast.warning("Invoice saved. Reload the page to see the latest details.")
  }

  async function changed() {
    await reloadWork()
    await queryClient.invalidateQueries({ queryKey: keys.salesWork })
  }

  return {
    books,
    caps,
    revision,
    quote: revision.quote,
    path,
    primary,
    menu,
    pathNotice,
    transition,
    command,
    duplicate,
    commandAction,
    setCommandAction,
    dialog,
    setDialog,
    notice,
    setNotice,
    reloadError,
    setReloadError,
    busy,
    reload,
    reloadWork,
    runAction,
    posted,
    changed,
  }
}

export type QuoteRecordActions = ReturnType<typeof useQuoteRecordActions>
