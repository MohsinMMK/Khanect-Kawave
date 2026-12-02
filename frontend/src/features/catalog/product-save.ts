import { useQueryClient, type QueryClient } from "@tanstack/react-query"

import { updateProduct } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { CatalogAttribute, Product } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import { attributeError } from "./catalog-attribute-validation"

/** The most specifications one product keeps. */
export const MAX_SPECIFICATIONS = 20

/**
 * Puts the saved product in the catalog's product list at once, so the
 * next save starts from it even before (or without) the refetch.
 */
function keepSavedProduct(client: QueryClient, saved: Product) {
  client.setQueryData<Product[]>(keys.products, (current) =>
    current?.map((product) => (product.id === saved.id ? saved : product))
  )
}

/**
 * Refreshes the catalog after a save. The save already succeeded and the
 * saved product is in the cache, so a failed refresh is not a failed save.
 */
async function refreshCatalog(client: QueryClient) {
  try {
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.products }),
      // The till names and filters items by their model.
      client.invalidateQueries({ queryKey: keys.sellVariants }),
      // A lookup on another record may show the model's name.
      client.invalidateQueries({ queryKey: keys.allCustomProperties }),
    ])
  } catch {
    // The next refetch (focus, reconnect, another save) catches up.
  }
}

/** Saves one changed product field and refreshes the catalog. */
export function useProductSave(productId: string | undefined) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  return async (patch: Parameters<typeof updateProduct>[1]) => {
    if (!productId) return
    const saved = await businessAction(() => updateProduct(productId, patch))
    keepSavedProduct(client, saved)
    await refreshCatalog(client)
  }
}

/**
 * Saves a change to a product's specifications. The server takes the whole
 * list, so each save starts from the latest product in the cache at send
 * time (not the list the cell rendered with), and saves run one after
 * another for the product: editing one specification and then the next
 * never sends a list that has lost the first edit.
 */
export function useProductSpecificationSave(
  product: Pick<Product, "id" | "attributes"> | undefined
) {
  const client = useQueryClient()
  const productId = product?.id ?? ""
  const shown = product?.attributes
  const mutation = useBusinessMutation({
    scope: { id: `product-specifications:${productId}` },
    mutationFn: async (
      change: (current: readonly CatalogAttribute[]) => CatalogAttribute[]
    ) => {
      const latest =
        client
          .getQueryData<Product[]>(keys.products)
          ?.find((entry) => entry.id === productId)?.attributes ??
        shown ??
        []
      const attributes = change(latest)
      const issue = attributeError(attributes)
      if (issue) throw new Error(issue)
      const saved = await updateProduct(productId, { attributes })
      keepSavedProduct(client, saved)
      return saved
    },
    onSuccess: () => refreshCatalog(client),
  })
  return async (
    change: (current: readonly CatalogAttribute[]) => CatalogAttribute[]
  ) => {
    if (!productId) return
    await mutation.mutateAsync(change)
  }
}
