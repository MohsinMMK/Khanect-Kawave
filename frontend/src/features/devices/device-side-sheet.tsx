import { useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BarCode02Icon,
  CheckmarkCircle02Icon,
  Coins01Icon,
  Copy01Icon,
  Edit02Icon,
  InformationCircleIcon,
  LabelIcon,
  Location01Icon,
  Money03Icon,
  Note01Icon,
  PackageOpenIcon,
  Shield01Icon,
  SmartPhone01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { IconTile } from "@/components/icon-tile"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordProfileColumns,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  useSheetLayout,
  type SheetLayout,
} from "@/components/record-sheet-model"
import { StatusDot } from "@/components/register-cells"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { fetchDevice } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import { deviceIdentityLabel, staffLabel } from "@/lib/staff-labels"
import type { DeviceView, IdentifierView } from "@/lib/types"

import {
  CorrectIdentifierSheet,
  ReleaseHoldDialog,
  WriteOffDialog,
} from "./device-actions"
import { deviceStatusLabel, deviceStatusTone } from "./device-register-search"

type DeviceSection = "details" | "warranty"

type DeviceAction = "correct" | "release"

/** The header's one-tap actions, in chip and + Action picker order. */
const DEVICE_ACTIONS: readonly RegisterViewDefinition<DeviceAction>[] = [
  {
    value: "correct",
    label: "Correct",
    description: "Correct an IMEI or serial number",
    icon: Edit02Icon,
  },
  {
    value: "release",
    label: "Release for sale",
    description: "Make a returned device available again",
    icon: CheckmarkCircle02Icon,
  },
]

const DEFAULT_DEVICE_ACTIONS: readonly DeviceAction[] = DEVICE_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.devices.sheet-actions"

const LAYOUT_STORAGE_KEY = "kawave.devices.sheet-layout"

type DeviceDialog = "correct" | "release" | "write-off"

function identifierLabels(identifiers: IdentifierView[]) {
  const imeiCount = identifiers.filter(
    (identifier) => identifier.identifier_type === "imei"
  ).length
  let imeiIndex = 0
  return identifiers.map((identifier) => {
    if (identifier.identifier_type === "imei") {
      imeiIndex += 1
      return imeiCount > 1 ? `IMEI ${imeiIndex}` : "IMEI"
    }
    const scope = identifier.manufacturer_scope
      ? ` (${identifier.manufacturer_scope})`
      : ""
    return `${staffLabel(identifier.identifier_type)}${scope}`
  })
}

async function copyIdentifier(label: string, value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(`${label} copied.`)
  } catch {
    toast.error("Could not copy. Select the number and copy it instead.")
  }
}

/**
 * Device profile over the register (`device=<id>`), laid out like the
 * customer sheet: the phone icon and item name in the header with the status
 * after it, then one-tap actions for the owner and accountant (correct an
 * IMEI or serial number, release a returned device for sale). Details hold
 * the IMEI and serial numbers, the item, condition, location and cost;
 * Warranty lists the device's warranties. The header switches between a
 * drawer and a full-width page that keeps the details on the left; phones
 * always get a tall bottom drawer. More pins the device to the sidebar,
 * opens its own page or writes it off.
 */
export function DeviceSideSheet({
  deviceId,
  row,
  identify,
  canBooks,
  onClose,
}: {
  deviceId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DeviceView | undefined
  /** The catalog name and item code of a device ("Unknown item" when missing). */
  identify: (device: DeviceView) => { name: string; context: string }
  /** Owner and accountant: costs and the correct, release and write-off actions. */
  canBooks: boolean
  onClose: () => void
}) {
  const open = Boolean(deviceId)
  // A closing sheet keeps what it showed until it has slid away.
  const [shownId, setShownId] = useState(deviceId)
  if (deviceId && deviceId !== shownId) setShownId(deviceId)
  const viewId = deviceId ?? shownId
  const sheetLayout = useSheetLayout(LAYOUT_STORAGE_KEY)
  const fullPage = sheetLayout.fullPage
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<DeviceDialog | null>(null)
  const device = useQuery({
    queryKey: keys.device(viewId ?? ""),
    queryFn: () => fetchDevice(viewId ?? ""),
    enabled: open && Boolean(viewId),
  })
  const shown: DeviceView | undefined =
    device.data ?? (row?.id === viewId ? row : undefined)
  const identity = shown ? identify(shown) : null

  async function refreshDevice() {
    if (!viewId) return
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.device(viewId) }),
      queryClient.invalidateQueries({ queryKey: keys.devices("pages") }),
    ])
  }

  function closeDialog(next: boolean) {
    if (!next) setDialog(null)
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={identity?.name ?? "Device"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={SmartPhone01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={shown ? deviceStatusLabel(shown.status) : undefined}
      headerRow={
        shown && canBooks ? (
          <DeviceActionChips
            device={shown}
            onCorrect={() => setDialog("correct")}
            onRelease={() => setDialog("release")}
          />
        ) : undefined
      }
      size={fullPage ? "full" : "profile"}
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        shown ? (
          <SheetHeaderActions
            device={shown}
            canBooks={canBooks}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
            onWriteOff={() => setDialog("write-off")}
          />
        ) : null
      }
      footer={null}
    >
      {viewId ? (
        <QueryGate
          isPending={!shown && device.isPending}
          error={shown ? null : device.error}
          onRetry={() => void device.refetch()}
          isRetrying={device.isFetching}
          recovery="This device could not be loaded. Check the connection and try again."
        >
          {shown ? (
            <div className="flex min-w-0 flex-col gap-4">
              {/* A failed refresh keeps the last known details, and says so. */}
              {device.isError ? (
                <ErrorAlert
                  error={device.error}
                  title="Device details may be out of date"
                  onRetry={() => void device.refetch()}
                  isRetrying={device.isFetching}
                  recovery="This device could not be refreshed. Check the connection and try again."
                />
              ) : null}
              <SheetBody
                key={shown.id}
                device={shown}
                sku={identity?.context ?? ""}
                canBooks={canBooks}
                fullPage={fullPage}
              />
            </div>
          ) : null}
        </QueryGate>
      ) : null}
      {shown && canBooks ? (
        <>
          <CorrectIdentifierSheet
            device={shown}
            open={dialog === "correct"}
            onOpenChange={closeDialog}
            onSaved={async () => {
              void refreshDevice()
              setDialog(null)
            }}
          />
          <ReleaseHoldDialog
            device={shown}
            open={dialog === "release"}
            onOpenChange={closeDialog}
            onSaved={async () => {
              void refreshDevice()
              setDialog(null)
            }}
          />
          <WriteOffDialog
            device={shown}
            open={dialog === "write-off"}
            onOpenChange={closeDialog}
            onSaved={async () => {
              void refreshDevice()
              setDialog(null)
            }}
          />
        </>
      ) : null}
    </FormSheet>
  )
}

/**
 * The header's second row: correct an IMEI or serial number, and release a
 * device that a customer returned. Release leaves its chip out unless the
 * device is awaiting inspection.
 */
function DeviceActionChips({
  device,
  onCorrect,
  onRelease,
}: {
  device: DeviceView
  onCorrect: () => void
  onRelease: () => void
}) {
  function chip(action: DeviceAction): ReactNode {
    switch (action) {
      case "correct":
        return device.identifiers.length > 0 ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Correct IMEI or serial number"
            onClick={onCorrect}
          >
            <ActionChipLabel icon={Edit02Icon} label="Correct" />
          </Button>
        ) : null
      case "release":
        return device.status === "return_hold" ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Release for sale"
            onClick={onRelease}
          >
            <ActionChipLabel
              icon={CheckmarkCircle02Icon}
              label="Release for sale"
            />
          </Button>
        ) : null
    }
  }

  return (
    <RecordActionChips
      label="Device actions"
      actions={DEVICE_ACTIONS}
      defaults={DEFAULT_DEVICE_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
    />
  )
}

/**
 * Header controls beside the close button: the Drawer or Full page switch
 * (tablets and desktops) and a More menu to pin the device, open its own
 * page or write it off.
 */
function SheetHeaderActions({
  device,
  canBooks,
  layout,
  showLayout,
  onLayoutChange,
  onWriteOff,
}: {
  device: DeviceView
  canBooks: boolean
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  onWriteOff: () => void
}) {
  // Opening a device remembers it in the sidebar's Recent list; More can
  // also pin it.
  const navEntry = {
    href: `/devices/${device.id}`,
    label: deviceIdentityLabel(device),
    kind: "device" as const,
  }
  useRecordRecent(navEntry)
  const navMemory = useNavMemory()
  const pinned = navMemory.isPinned(navEntry.href)

  return (
    <>
      {showLayout ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu label="More device actions">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() =>
              pinned ? navMemory.unpin(navEntry.href) : navMemory.pin(navEntry)
            }
          >
            {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <Link to="/devices/$deviceId" params={{ deviceId: device.id }} />
            }
          >
            Open profile page
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {canBooks ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={onWriteOff}>
                Write off
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </SheetMoreMenu>
    </>
  )
}

function SheetBody({
  device,
  sku,
  canBooks,
  fullPage,
}: {
  device: DeviceView
  sku: string
  canBooks: boolean
  fullPage: boolean
}) {
  const [section, setSection] = useState<DeviceSection>("details")
  // Details sit in the left column on the full page, so its tabs start at
  // Warranty.
  const shownSection: DeviceSection =
    fullPage && section === "details" ? "warranty" : section
  const details = (
    <DeviceDetails device={device} sku={sku} canBooks={canBooks} />
  )
  const warranties = device.warranties ?? []

  const tabs = (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as DeviceSection)}
      className="min-w-0"
    >
      <TabsList variant="bar" aria-label="Device sections">
        {fullPage ? null : (
          <TabsTrigger value="details">
            <HugeiconsIcon icon={SmartPhone01Icon} aria-hidden="true" />
            Details
          </TabsTrigger>
        )}
        <TabsTrigger value="warranty">
          <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" />
          Warranty
        </TabsTrigger>
      </TabsList>
      {fullPage ? null : (
        <TabsContent value="details" className="mt-2">
          {details}
        </TabsContent>
      )}
      <TabsContent value="warranty" className="mt-2">
        {warranties.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">No warranty yet.</p>
        ) : (
          <RecordSections>
            {warranties.map((warranty, index) => (
              <RecordSection
                key={warranty.id}
                title={
                  warranties.length > 1 ? `Warranty ${index + 1}` : "Warranty"
                }
              >
                <RecordRow icon={InformationCircleIcon} label="Status">
                  <StatusDot
                    tone={warranty.status === "active" ? "success" : "muted"}
                  >
                    {staffLabel(warranty.status)}
                  </StatusDot>
                </RecordRow>
                <RecordRow icon={Shield01Icon} label="Covered">
                  <span dir="ltr">
                    {formatBusinessDate(warranty.starts_on)} –{" "}
                    {formatBusinessDate(warranty.ends_on)}
                  </span>
                </RecordRow>
                <RecordRow icon={Note01Icon} label="Coverage">
                  {warranty.coverage_text.trim() ? (
                    warranty.coverage_text
                  ) : (
                    <NotAdded />
                  )}
                </RecordRow>
              </RecordSection>
            ))}
          </RecordSections>
        )}
      </TabsContent>
    </Tabs>
  )

  return fullPage ? (
    <RecordProfileColumns details={details}>{tabs}</RecordProfileColumns>
  ) : (
    tabs
  )
}

function DeviceDetails({
  device,
  sku,
  canBooks,
}: {
  device: DeviceView
  sku: string
  canBooks: boolean
}) {
  const labels = identifierLabels(device.identifiers)
  const hasLocation = Boolean(
    device.location_id || device.location_code || device.location_name
  )
  return (
    <RecordSections>
      <RecordSection title="IMEI and serial numbers">
        {device.identifiers.length === 0 ? (
          <RecordRow icon={BarCode02Icon} label="IMEI or serial">
            <NotAdded>Not recorded</NotAdded>
          </RecordRow>
        ) : (
          device.identifiers.map((identifier, index) => {
            const label = labels[index] ?? "IMEI or serial"
            return (
              <RecordRow
                key={identifier.id}
                icon={BarCode02Icon}
                label={label}
                actions={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Copy ${label}`}
                    onClick={() => void copyIdentifier(label, identifier.value)}
                  >
                    <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
                  </Button>
                }
              >
                <span dir="ltr" className="break-all tabular-nums">
                  {identifier.value}
                </span>
              </RecordRow>
            )
          })
        )}
      </RecordSection>
      <RecordSection title="Product details">
        <RecordRow icon={Tag01Icon} label="Item code">
          {sku ? (
            <bdi className="break-all">{sku}</bdi>
          ) : (
            <NotAdded>Unavailable</NotAdded>
          )}
        </RecordRow>
        <RecordRow icon={PackageOpenIcon} label="Condition">
          {staffLabel(device.condition_at_acquisition)}
        </RecordRow>
        <RecordRow icon={Location01Icon} label="Location">
          {hasLocation ? (
            locationLabel({
              id: device.location_id,
              code: device.location_code,
              name: device.location_name,
            })
          ) : (
            <NotAdded>Not recorded</NotAdded>
          )}
        </RecordRow>
        <RecordRow icon={LabelIcon} label="Status">
          <StatusDot tone={deviceStatusTone(device.status)}>
            {deviceStatusLabel(device.status)}
          </StatusDot>
        </RecordRow>
        {device.notes.trim() ? (
          <RecordRow icon={Note01Icon} label="Notes">
            {device.notes}
          </RecordRow>
        ) : null}
      </RecordSection>
      {canBooks ? (
        <RecordSection title="Inventory value">
          <RecordRow icon={Money03Icon} label="Current cost">
            {device.current_cost !== null ? (
              <MoneyText value={device.current_cost} />
            ) : (
              <NotAdded>Cost unavailable</NotAdded>
            )}
          </RecordRow>
          <RecordRow icon={Coins01Icon} label="Acquisition">
            {device.acquisition_cost !== null ? (
              <MoneyText value={device.acquisition_cost} />
            ) : (
              <NotAdded>Cost unavailable</NotAdded>
            )}
          </RecordRow>
        </RecordSection>
      ) : null}
    </RecordSections>
  )
}
