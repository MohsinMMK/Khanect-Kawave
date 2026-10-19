import { useQuery } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"

import type { RecordPeekTarget } from "@/components/record-peek-model"
import { DRAWER_ONLY_LAYOUT } from "@/components/record-sheet-model"
import { CustomerSideSheet } from "@/features/parties/customer-side-sheet"
import { SupplierSideSheet } from "@/features/parties/supplier-side-sheet"
import { DeviceSideSheet } from "@/features/devices/device-side-sheet"
import { catalogIdentity } from "@/features/devices/device-identity"
import { fetchProducts, fetchVariants } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { DeviceView } from "@/lib/types"

/**
 * The drawers the sidebar opens over the current page. Each stays mounted
 * while closed so it slides away instead of vanishing.
 */
export function RecordPeekSheets({
  target,
  onClose,
}: {
  target: RecordPeekTarget | null
  onClose: () => void
}) {
  const shown = (kind: RecordPeekTarget["kind"]) =>
    target?.kind === kind ? target.id : undefined
  return (
    <>
      <CustomerSideSheet
        partyId={shown("customer")}
        row={undefined}
        sheetLayout={DRAWER_ONLY_LAYOUT}
        onClose={onClose}
      />
      <SupplierSideSheet
        partyId={shown("supplier")}
        row={undefined}
        sheetLayout={DRAWER_ONLY_LAYOUT}
        onClose={onClose}
      />
      <DevicePeek deviceId={shown("device")} onClose={onClose} />
    </>
  )
}

/** A device names itself by its catalog item, so it reads the catalog once. */
function DevicePeek({
  deviceId,
  onClose,
}: {
  deviceId: string | undefined
  onClose: () => void
}) {
  const { user } = useAuth()
  const enabled = Boolean(deviceId)
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled,
  })
  const productsById = useMemo(
    () =>
      new Map((products.data ?? []).map((product) => [product.id, product])),
    [products.data]
  )
  const variantsById = useMemo(
    () =>
      new Map((variants.data ?? []).map((variant) => [variant.id, variant])),
    [variants.data]
  )
  const identify = useCallback(
    (device: DeviceView) => catalogIdentity(device, variantsById, productsById),
    [variantsById, productsById]
  )
  return (
    <DeviceSideSheet
      deviceId={deviceId}
      row={undefined}
      identify={identify}
      canBooks={user ? isBooksRole(user.role) : false}
      sheetLayout={DRAWER_ONLY_LAYOUT}
      onClose={onClose}
    />
  )
}
