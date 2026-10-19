import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { SmartPhone01Icon } from "@hugeicons/core-free-icons"

import { CopyableId } from "@/components/copyable-id"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  StaleRecordAlert,
} from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { fetchDevice, fetchProducts, fetchVariants } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"

import { catalogIdentity, hasDeviceActions } from "./device-identity"
import { deviceStatusLabel } from "./device-register-search"
import {
  DEVICE_LAYOUT_STORAGE_KEY,
  DeviceActionChips,
  DeviceDetails,
  DeviceDialogs,
  DeviceHeaderActions,
  DeviceSections,
  type DeviceDialog,
} from "./device-side-sheet"

/**
 * A device's full page (`/devices/<id>`), the Full page layout of the
 * device sheet, laid out like the customer's (`RecordPage`): the item name,
 * status, any one-tap action and every detail in the left column; Warranty as
 * a tab on the right. Back returns to where the page was opened from, or to
 * the register when the page was opened directly. Choosing Drawer goes back
 * to the register with the sheet open.
 */
export function DevicePage({ deviceId }: { deviceId: string }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const canBooks = user ? isBooksRole(user.role) : false
  const sheetLayout = useSheetLayout(DEVICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const [dialog, setDialog] = useState<DeviceDialog | null>(null)
  const device = useQuery({
    queryKey: keys.device(deviceId),
    queryFn: () => fetchDevice(deviceId),
  })
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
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
  const shown = device.data
  const identity = shown
    ? catalogIdentity(shown, variantsById, productsById)
    : null
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/devices" })
  })

  return (
    <RecordPage
      label="Device"
      onBack={goBack}
      headerActions={
        shown ? (
          <DeviceHeaderActions
            device={shown}
            name={identity?.context ? identity.name : undefined}
            canBooks={canBooks}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout === "drawer")
                void navigate({
                  to: "/devices",
                  search: { device: deviceId },
                  replace: true,
                })
            }}
            onCorrect={() => setDialog("correct")}
            onWriteOff={() => setDialog("write-off")}
          />
        ) : undefined
      }
      aside={
        shown ? (
          <DeviceSections
            key={shown.id}
            device={shown}
            sku={identity?.context ?? ""}
            canBooks={canBooks}
            layout="page"
          />
        ) : undefined
      }
    >
      <QueryGate
        isPending={!shown && device.isPending}
        error={shown ? null : device.error}
        onRetry={() => void device.refetch()}
        isRetrying={device.isFetching}
        recovery="This device could not be loaded. Check the connection and try again."
      >
        {shown ? (
          <>
            <RecordPageIdentity
              leading={
                <IconTile size="hero">
                  <HugeiconsIcon icon={SmartPhone01Icon} aria-hidden="true" />
                </IconTile>
              }
              title={<bdi dir="auto">{identity?.name ?? "Device"}</bdi>}
              description={deviceStatusLabel(shown.status)}
            >
              {canBooks && hasDeviceActions(shown) ? (
                <DeviceActionChips
                  device={shown}
                  onOpenDialog={setDialog}
                  rows
                />
              ) : null}
            </RecordPageIdentity>
            <RecordPageDetails>
              <StaleRecordAlert query={device} noun="device" />
              <DeviceDetails
                device={shown}
                sku={identity?.context ?? ""}
                canBooks={canBooks}
              />
              <div className="flex flex-wrap items-center gap-2">
                <CopyableId value={shown.id} label="Support reference" />
              </div>
            </RecordPageDetails>
            {canBooks ? (
              <DeviceDialogs
                device={shown}
                dialog={dialog}
                onDialogChange={setDialog}
              />
            ) : null}
          </>
        ) : null}
      </QueryGate>
    </RecordPage>
  )
}
