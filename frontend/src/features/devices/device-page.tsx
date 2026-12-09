import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router"

import { CopyableId } from "@/components/copyable-id"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordPage, StaleRecordAlert } from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { DatabasePageBody } from "@/components/ui/database"
import { fetchDevice } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { isNotFound } from "@/lib/http"
import { MissingPinOffer } from "@/components/missing-pin-offer"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"

import { catalogIdentity, deviceHref } from "./device-identity"
import {
  DEVICE_LAYOUT_STORAGE_KEY,
  DeviceActionsMenu,
  DeviceDetails,
  DeviceDialogs,
  DevicePeekPage,
  DeviceSections,
  type DeviceDialog,
} from "./device-side-sheet"

/**
 * A device's full page (`/devices/<id>`), the Full page layout of its peek
 * (`RecordPage`), like the customer's: the left column is the peek's own
 * page (the photo and name, the one-tap action, the properties) with the
 * numbers, notes and cost under it; Warranty is a tab on the right. Back
 * returns to where the page was opened from, or to the register when the
 * page was opened directly. Choosing Drawer goes back to the register with
 * the peek open: through history when the page came from the register, so
 * its search and view come back.
 */
export function DevicePage({ deviceId }: { deviceId: string }) {
  const navigate = useNavigate()
  const router = useRouter()
  const canGoBack = useCanGoBack()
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
  const shown = device.data
  const identity = shown ? catalogIdentity(shown) : null
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/devices" })
  })

  /**
   * Drawer: steps back to where this page was opened from, then opens the
   * peek on the register, which takes this page's place in history. Opened
   * from a link (nothing to go back to), the page becomes the register.
   */
  function switchToDrawer() {
    if (!canGoBack) {
      void navigate({
        to: "/devices",
        search: { device: deviceId },
        replace: true,
      })
      return
    }
    const stop = router.history.subscribe(({ action, location }) => {
      if (action.type !== "BACK" && action.type !== "GO") return
      stop()
      if (location.pathname.replace(/\/+$/, "") === "/devices")
        void navigate({
          from: "/devices/",
          to: "/devices",
          search: (previous) => ({ ...previous, device: deviceId }),
        })
      else void navigate({ to: "/devices", search: { device: deviceId } })
    })
    router.history.back()
  }

  return (
    <RecordPage
      label="Device"
      onBack={goBack}
      headerActions={
        shown ? (
          <DeviceActionsMenu
            place="page"
            device={shown}
            name={identity?.context ? identity.name : undefined}
            canBooks={canBooks}
            layout="page"
            showLayout={sheetLayout.showMenu}
            onLayoutChange={(layout) => {
              sheetLayout.setLayout(layout)
              if (layout === "drawer") switchToDrawer()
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
            canBooks={canBooks}
            layout="page"
          />
        ) : undefined
      }
    >
      <DatabasePageBody>
        {!shown && isNotFound(device.error) ? (
          // A device the shop does not have cannot appear by trying again.
          <>
            <ErrorAlert
              error={device.error}
              title="Device not found"
              recovery="This device could not be found. Search for it by IMEI or serial number in Devices."
            />
            <MissingPinOffer href={deviceHref(deviceId)} />
          </>
        ) : (
          <QueryGate
            isPending={!shown && device.isPending}
            error={shown ? null : device.error}
            onRetry={() => void device.refetch()}
            isRetrying={device.isFetching}
            recovery="This device could not be loaded. Check the connection and try again."
          >
            {shown ? (
              <>
                {/* The photo hero names the device, so no name band repeats
                    it (owner decision N8); the heading is for screen readers. */}
                <h1 className="sr-only">
                  <bdi dir="auto">{identity?.name ?? "Device"}</bdi>
                </h1>
                <div className="flex min-w-0 flex-col gap-6">
                  <DevicePeekPage
                    key={shown.id}
                    device={shown}
                    canBooks={canBooks}
                    stale={<StaleRecordAlert query={device} noun="device" />}
                    onOpenDialog={setDialog}
                  />
                  <DeviceDetails device={shown} canBooks={canBooks} />
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyableId value={shown.id} label="Support reference" />
                  </div>
                </div>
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
        )}
      </DatabasePageBody>
    </RecordPage>
  )
}
