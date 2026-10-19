import type { RecordPeekTarget } from "@/components/record-peek-model"
import { DRAWER_ONLY_LAYOUT } from "@/components/record-sheet-model"
import { CustomerSideSheet } from "@/features/parties/customer-side-sheet"
import { SupplierSideSheet } from "@/features/parties/supplier-side-sheet"
import { DeviceSideSheet } from "@/features/devices/device-side-sheet"
import { useAuth } from "@/lib/auth"
import { isBooksRole } from "@/lib/roles"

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

/** The device drawer, with the books actions for owners and accountants. */
function DevicePeek({
  deviceId,
  onClose,
}: {
  deviceId: string | undefined
  onClose: () => void
}) {
  const { user } = useAuth()
  return (
    <DeviceSideSheet
      deviceId={deviceId}
      row={undefined}
      canBooks={user ? isBooksRole(user.role) : false}
      sheetLayout={DRAWER_ONLY_LAYOUT}
      onClose={onClose}
    />
  )
}
