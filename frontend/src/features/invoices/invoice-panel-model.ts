import { useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { documentBalancesQueryKey } from "@/features/documents/document-query-keys"
import { fetchDocument, fetchSettings } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isCancelledDocument } from "@/lib/document-status"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { documentPrintPreferenceScope } from "@/lib/document-print-preferences"
import { keys } from "@/lib/query-keys"
import type {
  DocumentPaymentState,
  DocumentSummary,
  DocumentView,
} from "@/lib/types"
import {
  draftChanged,
  draftFromDocument,
  type CorrectionDraft,
  type CorrectionField,
} from "./invoice-correction-model"
import { deriveInvoicePaymentState, invoiceReceivable } from "./invoice-terms"
import { shopToday } from "@/lib/shop-time"

/*
 * The state and reads an invoice shares between its sheet over the register
 * (`invoice-side-panel.tsx`) and its full page (`invoice-page.tsx`).
 */

/** The sheet's Drawer or Full page choice, shared with the full page. */
export const INVOICE_LAYOUT_STORAGE_KEY = "kawave.invoices.sheet-layout"

export type InvoiceSection = "details" | "preview" | "items" | "activity"

/** A dialog or sheet opened over the record from a chip or the More menu. */
export type PanelDialog =
  | "email"
  | "remind"
  | "share"
  | "whatsapp"
  | "payment"
  | "reverse"

/** What the record shows for one visit: tab, open dialog, open Activity forms. */
type PanelUi = {
  section: InvoiceSection
  dialog: PanelDialog | null
  /** A new delivery or pickup record is open under Activity. */
  recording: boolean
  /** A new credit note is open under Activity. */
  crediting: boolean
}

export type PanelUiControl = {
  ui: PanelUi
  update: (change: Partial<PanelUi>) => void
}

const PANEL_UI_START: PanelUi = {
  section: "details",
  dialog: null,
  recording: false,
  crediting: false,
}

/**
 * The record's tab, open dialog and open Activity forms for one visit:
 * another invoice, or the same one opened again, starts on Details (on the
 * full page, Preview).
 */
export function usePanelUi(
  documentId: string | undefined,
  visit: number
): PanelUiControl {
  const [state, setState] = useState<{
    documentId: string | undefined
    visit: number
    ui: PanelUi
  } | null>(null)
  const current =
    state && state.documentId === documentId && state.visit === visit
      ? state.ui
      : PANEL_UI_START
  return {
    ui: current,
    update(change) {
      setState((previous) => ({
        documentId,
        visit,
        ui: {
          ...(previous &&
          previous.documentId === documentId &&
          previous.visit === visit
            ? previous.ui
            : PANEL_UI_START),
          ...change,
        },
      }))
    },
  }
}

export type Correction = {
  draft: CorrectionDraft | null
  /** The fields the owner changed by hand this visit. */
  touched: ReadonlySet<CorrectionField>
  /**
   * Applies the owner's change to one field. The first change starts the
   * draft from the invoice as it reads now.
   */
  change: (
    document: DocumentView,
    field: CorrectionField,
    change: (
      draft: CorrectionDraft,
      touched: ReadonlySet<CorrectionField>
    ) => Partial<CorrectionDraft>
  ) => void
  cancel: () => void
}

const NOTHING_TOUCHED: ReadonlySet<CorrectionField> = new Set()

/**
 * The owner's unsaved edit of the open invoice. It belongs to one visit of
 * the record: another invoice, or the same one opened again, starts clean.
 */
export function useCorrection(
  documentId: string | undefined,
  visit: number
): Correction {
  const [state, setState] = useState<{
    documentId: string
    visit: number
    draft: CorrectionDraft
    touched: ReadonlySet<CorrectionField>
  } | null>(null)
  const current =
    state && state.documentId === documentId && state.visit === visit
      ? state
      : null
  return {
    draft: current?.draft ?? null,
    touched: current?.touched ?? NOTHING_TOUCHED,
    change(document, field, change) {
      setState((previous) => {
        const same =
          previous &&
          previous.documentId === document.id &&
          previous.visit === visit
        const draft = same ? previous.draft : draftFromDocument(document)
        const touched = same ? previous.touched : NOTHING_TOUCHED
        return {
          documentId: document.id,
          visit,
          draft: { ...draft, ...change(draft, touched) },
          touched: new Set([...touched, field]),
        }
      })
    },
    cancel() {
      setState(null)
    },
  }
}

/** The owner's open edit differs from the saved invoice, so leaving asks first. */
export function correctionChanged(
  correction: Correction,
  document: DocumentView | undefined
): boolean {
  return Boolean(
    correction.draft && document && draftChanged(document, correction.draft)
  )
}

export function registerPartyName(row: DocumentSummary) {
  return row.party_name ?? "Walk-in customer"
}

export function usePanelDocument(documentId: string) {
  return useQuery({
    queryKey: keys.document(documentId),
    queryFn: () => fetchDocument(documentId),
  })
}

/**
 * Payment facts: the document's live balances when they are loaded (the
 * panel's More menu and activity read them, an opened link or the full page
 * fetches them), otherwise the register row's server values. Live balances
 * win, so the chips, the More menu and the Take payment amount agree when
 * the row is older.
 */
export function usePanelPayment(
  documentId: string,
  row: DocumentSummary | undefined,
  document: DocumentView | undefined
) {
  const sale = (row?.doc_type ?? document?.doc_type) === "sale"
  const balances = useQuery({
    queryKey: documentBalancesQueryKey(documentId),
    queryFn: ({ signal }) => fetchDocumentBalances(documentId, signal),
    retry: false,
    enabled: sale && !row,
  })
  if (row && !(balances.data && document)) {
    // A cancel seen on the loaded document wins over an older row.
    const cancelled = isCancelledDocument(row) || isCancelledDocument(document)
    return {
      state: cancelled ? ("not_applicable" as const) : row.payment_state,
      outstanding: cancelled ? null : row.outstanding_amount,
      // A saved correction can move the due date before the row refreshes.
      dueOn: document?.render_document?.terms.due_on ?? row.due_on,
    }
  }
  if (!document || !sale)
    return { state: undefined, outstanding: null, dueOn: null }
  const dueOn = document.render_document?.terms.due_on ?? row?.due_on ?? null
  const reversed = isCancelledDocument(document) || isCancelledDocument(row)
  const state = deriveInvoicePaymentState({
    reversed,
    total: document.render_document?.amounts.total ?? "0.00",
    originalOnAccount: document.original_on_account,
    balances: balances.data,
    dueOn,
    today: shopToday(),
  })
  const receivable = balances.data ? invoiceReceivable(balances.data) : null
  return {
    state: (state ?? undefined) as DocumentPaymentState | undefined,
    outstanding: reversed ? null : (receivable?.outstanding ?? null),
    dueOn,
  }
}

/**
 * The shop's print style (business defaults) and this person's saved print
 * choice, read for Preview, Print / PDF and Email.
 */
export function usePrintSetup() {
  const { user } = useAuth()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const defaults =
    settings.data?.document_template_default &&
    settings.data.document_paper_default
      ? {
          template: settings.data.document_template_default,
          paper: settings.data.document_paper_default,
        }
      : undefined
  const preferenceScope = documentPrintPreferenceScope(user)
  return { settings, defaults, preferenceScope }
}
