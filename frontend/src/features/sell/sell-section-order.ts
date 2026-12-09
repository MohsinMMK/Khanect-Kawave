import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useMemo, useRef } from "react"
import { toast } from "@/lib/toast"

import { useNavMemory } from "@/components/nav-memory"
import {
  fetchCatalogCategories,
  fetchSellVariants,
  reorderCatalogCategories,
} from "@/lib/api"
import { errorMessage } from "@/components/form-utils"
import { keys } from "@/lib/query-keys"
import type { CatalogCategory, SellVariant } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  arrangedMenuOrder,
  catalogSections,
  movedTo,
  NO_SECTION,
  type SellCatalogSection,
} from "./sell-catalog"

/**
 * The shop's sections as Sell lists them, with the active sections that sell
 * nothing yet added after the rest, so a section just added shows before its
 * first item. Inactive sections never show.
 */
export function withEmptySections(
  sections: readonly SellCatalogSection[],
  categories: readonly CatalogCategory[] | undefined
): SellCatalogSection[] {
  if (!categories) return [...sections]
  const known = new Set(sections.map((section) => section.id))
  const empty = categories
    .filter((category) => category.is_active && !known.has(category.id))
    .sort(
      (left, right) =>
        (left.sort_order ?? 0) - (right.sort_order ?? 0) ||
        left.name.localeCompare(right.name)
    )
    .map((category): SellCatalogSection => ({
      id: category.id,
      name: category.name,
      icon: category.icon ?? null,
      colour: category.colour ?? null,
      count: 0,
    }))
  // Other (items with no section) still closes the list.
  const other = sections.filter((section) => section.id === NO_SECTION)
  return [
    ...sections.filter((section) => section.id !== NO_SECTION),
    ...empty,
    ...other,
  ]
}

/**
 * The Sell sections shared by Home's sidebar and the Sell page's section
 * tabs (owner decisions, 4 and 5 Dec 2026): the shop's menu order, which
 * catalog editors change for everyone, and the sections each person hides
 * for themselves (kept per person and shop in nav memory). The open section
 * always shows, even when hidden, so it can be shown again.
 *
 * `canEdit` (catalog edit) also lists the sections that sell nothing yet, so
 * a new section can be opened and filled.
 */
export function useSellSections({
  openSection,
  canEdit,
  orderFailed,
}: {
  /** The section the Sell page shows, or null away from it. */
  openSection: string | null | undefined
  canEdit: boolean
  /** The toast when a new order is not saved, in the caller's language. */
  orderFailed: string
}) {
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const memory = useNavMemory()
  // Orders still saving: a failed one puts the menu back only when it is
  // the last, so it does not undo a later move that is still on its way.
  const saving = useRef(0)
  const variants = useQuery({
    queryKey: keys.sellVariants,
    queryFn: fetchSellVariants,
    enabled: false,
  })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: canEdit,
  })
  const sections = useMemo(
    () =>
      withEmptySections(
        catalogSections(variants.data ?? []),
        canEdit ? categories.data : undefined
      ),
    [variants.data, categories.data, canEdit]
  )
  const hiddenSet = new Set(memory.hiddenSell)
  const shown = sections.filter(
    (section) => !hiddenSet.has(section.id) || openSection === section.id
  )
  const hidden = sections.filter(
    (section) => hiddenSet.has(section.id) && openSection !== section.id
  )
  // Only sections with items move: an empty one waits after the rest, and
  // Other always closes the list.
  const movable = shown
    .filter((section) => section.id !== NO_SECTION && section.count > 0)
    .map((section) => section.id)

  /**
   * Saves the shop's menu with the shown sections in this order, and says
   * whether it saved; a failure has already told the person and put the
   * menu back.
   */
  async function arrange(order: string[]): Promise<boolean> {
    const before = queryClient.getQueryData<SellVariant[]>(keys.sellVariants)
    const known = sections
      .map((section) => section.id)
      .filter((id) => id !== NO_SECTION)
    const places = new Map(
      arrangedMenuOrder(known, order).map((id, place) => [id, place])
    )
    // Show the new order at once; the shop's whole menu is saved below.
    queryClient.setQueryData<SellVariant[]>(keys.sellVariants, (items) =>
      items?.map((item) =>
        item.category_id && places.has(item.category_id)
          ? { ...item, category_sort_order: places.get(item.category_id) }
          : item
      )
    )
    saving.current += 1
    try {
      const all = await queryClient.fetchQuery({
        queryKey: keys.catalogCategories,
        queryFn: fetchCatalogCategories,
        staleTime: 0,
      })
      const full = [...all]
        .sort(
          (left, right) =>
            (left.sort_order ?? 0) - (right.sort_order ?? 0) ||
            left.name.localeCompare(right.name)
        )
        .map((category) => category.id)
      await businessAction(() =>
        reorderCatalogCategories(arrangedMenuOrder(full, order))
      )
      void queryClient.invalidateQueries({ queryKey: keys.catalogCategories })
      void queryClient.invalidateQueries({ queryKey: keys.sellVariants })
      return true
    } catch (error) {
      if (saving.current === 1)
        queryClient.setQueryData(keys.sellVariants, before)
      void queryClient.invalidateQueries({ queryKey: keys.sellVariants })
      toast.error(errorMessage(error, orderFailed))
      return false
    } finally {
      saving.current -= 1
    }
  }

  /** Moves a section one place earlier (-1) or later (1) in the shop's menu. */
  function move(id: string, by: -1 | 1) {
    const from = movable.indexOf(id)
    const to = from + by
    if (from < 0 || to < 0 || to >= movable.length) return
    void arrange(movedTo(movable, from, to))
  }

  return {
    loaded: variants.data !== undefined,
    sections,
    shown,
    hidden,
    movable,
    isHidden: (id: string) => hiddenSet.has(id),
    setHidden: memory.setSellHidden,
    arrange,
    move,
  }
}

export type SellSections = ReturnType<typeof useSellSections>
