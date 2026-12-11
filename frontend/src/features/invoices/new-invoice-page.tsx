import { useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { LoadingBlock } from "@/components/query-state"
import { fetchSettings } from "@/lib/api"
import { keys } from "@/lib/query-keys"

import { emptyInvoiceEditorState } from "./invoice-editor-model"
import { InvoiceEditorPage } from "./invoice-editor-page"

/**
 * `/invoices/new`: a new invoice starts with the default customer notes from
 * Invoices & quotes settings (only a new invoice; reloaded or duplicated
 * drafts keep what they saved). Settings are normally cached; if they cannot
 * load, the editor opens without defaults.
 */
export function NewInvoicePage({
  customer,
  item = null,
  memo = null,
}: {
  customer: string | null
  /** Item code to start the first line with (New invoice on an item). */
  item?: string | null
  /** The internal note to start with (New invoice's "What's this for?"). */
  memo?: string | null
}) {
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  if (settings.isPending)
    return <LoadingBlock label="Loading invoice defaults" />
  return (
    <NewInvoiceEditor
      key={customer ?? ""}
      customer={customer}
      item={item}
      memo={memo}
      defaultNotes={settings.data?.invoice_default_notes ?? null}
    />
  )
}

function NewInvoiceEditor({
  customer,
  item,
  memo,
  defaultNotes,
}: {
  customer: string | null
  item: string | null
  memo: string | null
  defaultNotes: string | null
}) {
  // Freeze the starting state: a later settings refresh never rewrites notes.
  const [initialState] = useState(() => {
    const state = emptyInvoiceEditorState(customer, defaultNotes)
    // The internal note holds up to 500 characters.
    return memo ? { ...state, memo: memo.slice(0, 500) } : state
  })
  return (
    <InvoiceEditorPage
      draft={null}
      initialState={initialState}
      startItemCode={item ?? undefined}
    />
  )
}
