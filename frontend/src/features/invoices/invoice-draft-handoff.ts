import type { QueryClient } from "@tanstack/react-query"

import {
  fetchProducts,
  fetchSellVariants,
  fetchServices,
  fetchVariantUnitProfiles,
  fetchVariants,
} from "@/lib/api"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import type { InvoiceDraftContent } from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"
import type {
  SellService,
  SellVariant,
  Variant,
  VariantUnitProfile,
} from "@/lib/types"
import type { InvoiceDraftView } from "@/lib/invoice-drafts"
import {
  hydrateInvoiceDraftLines,
  type DraftCatalog,
} from "./invoice-draft-hydration"
import {
  invoiceEditorFields,
  type InvoiceEditorState,
} from "./invoice-editor-model"

/**
 * The editor state of a draft created on `/invoices/new`, handed to the
 * saved draft's address so edits made while the first save was in flight
 * are kept (and autosaved) without reloading every line.
 */
export type CreatedDraftHandoff = {
  state: InvoiceEditorState
  /** Content the server saved as version 1. */
  savedContent: InvoiceDraftContent
  /** Continue scanning only for the add that created this draft. */
  focusItemSearch: boolean
}

export const createdInvoiceDraftHandoffs = new Map<
  string,
  CreatedDraftHandoff
>()

/**
 * Catalog lists used to rebuild saved lines, read from the caches shared
 * with Sell and item search. Missing unit profiles only drop pack names.
 */
export async function loadDraftCatalog(
  queryClient: QueryClient
): Promise<DraftCatalog> {
  const [variants, services, profiles, products, catalogVariants] =
    await Promise.all([
      queryClient.ensureQueryData<SellVariant[]>({
        queryKey: keys.sellVariants,
        queryFn: fetchSellVariants,
      }),
      queryClient.ensureQueryData<SellService[]>({
        queryKey: keys.sellServices,
        queryFn: fetchServices,
      }),
      queryClient
        .ensureQueryData<VariantUnitProfile[]>({
          queryKey: keys.catalogUnitProfiles,
          queryFn: fetchVariantUnitProfiles,
        })
        .catch(() => [] as VariantUnitProfile[]),
      // Product names only enrich titles; a failed read leaves variant names.
      queryClient
        .ensureQueryData({ queryKey: keys.products, queryFn: fetchProducts })
        .catch(() => []),
      queryClient
        .ensureQueryData<Variant[]>({
          queryKey: keys.variants,
          queryFn: () => fetchVariants(),
        })
        .catch(() => [] as Variant[]),
    ])
  const productNames = new Map(
    products.map((product) => [product.id, product.name] as const)
  )
  const variantTitles = new Map(
    catalogVariants.map(
      (variant) => [variant.id, variantTitle(variant, productNames)] as const
    )
  )
  return { variants, services, profiles, variantTitles }
}

/** Editor state rebuilt from a saved draft (titles and prices read again). */
export async function editorStateFromDraft(
  draft: InvoiceDraftView,
  catalog: DraftCatalog
): Promise<InvoiceEditorState> {
  const fields = invoiceEditorFields(draft.content, draft.party_id)
  return {
    ...fields,
    lines: await hydrateInvoiceDraftLines(
      draft.content.lines ?? [],
      fields.party_id,
      catalog
    ),
  }
}
