import { useState } from "react"

import { FormSheet } from "@/components/form-sheet"
import type { Product } from "@/lib/types"

import {
  type AddItemRequest,
  type NewItemKind,
  type SavedItem,
} from "./add-item-model"
import { useAddItem } from "./use-add-item"

/**
 * Add item on its own, over another task (a purchase being entered): the
 * same add form in the same record sheet, closing once the item is chosen.
 */
export function AddItemSheet({
  open,
  onOpenChange,
  purpose = "catalog",
  initialProductId,
  initialBrand = null,
  initialKind,
  onOpenModelFamily,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  purpose?: "catalog" | "purchase"
  /** Fixes the product, e.g. Add item from a product row. */
  initialProductId?: string
  /** Starts a new product under this product's brand. */
  initialBrand?: Product | null
  initialKind?: Exclude<NewItemKind, "service">
  onOpenModelFamily?: () => void
  onSaved?: (saved: SavedItem) => void
}) {
  // Callers mount a fresh sheet (a new React key) for each New item.
  const [request] = useState<AddItemRequest>(() => ({
    key: 0,
    productId: initialProductId,
    brand: initialBrand,
    kind: initialKind,
  }))
  const add = useAddItem({
    active: open,
    purpose,
    request,
    onOpenModelFamily,
    onSaved: (saved) => {
      onSaved?.(saved)
      if (purpose === "catalog") onOpenChange(false)
    },
    onDone: () => onOpenChange(false),
  })
  return (
    <FormSheet
      {...add.sheet}
      motion="layered"
      open={open}
      onOpenChange={onOpenChange}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
    >
      {add.body}
    </FormSheet>
  )
}
