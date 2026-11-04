import { useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CheckmarkCircle02Icon,
  Copy01Icon,
  FullScreenIcon,
  Link01Icon,
  PackageRemoveIcon,
  PencilEdit01Icon,
  PinIcon,
  Shield01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { IconTile } from "@/components/icon-tile"
import { FormSheet } from "@/components/form-sheet"
import { InlineField } from "@/components/inline-field"
import { MoneyText } from "@/components/money-text"
import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import { QueryGate } from "@/components/query-state"
import { RecordPhotoHero } from "@/components/record-photo-hero"
import { RecordPageTabs, StaleRecordAlert } from "@/components/record-page"
import { useOpenRecordPage } from "@/components/record-page-model"
import {
  NotAdded,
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
  type SheetLayout,
  type SheetLayoutChoice,
  useRecordAddMode,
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
import { formatBusinessDate } from "@/lib/qatar"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import {
  brandLogoUrl,
  fetchBrands,
  fetchDevice,
  fetchVariantImages,
  updateDevice,
} from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import {
  deviceIdentityLabel,
  staffLabel,
  deviceStatusLabel,
} from "@/lib/staff-labels"
import type { DeviceView, IdentifierView } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  CorrectIdentifierSheet,
  ReleaseHoldDialog,
  WriteOffDialog,
} from "./device-actions"
import {
  catalogIdentity,
  deviceHref,
  hasDeviceActions,
} from "./device-identity"
import { statusTone } from "@/lib/status-tones"
import { shownVariantPhotos } from "@/features/catalog/catalog-utils"

type DeviceSection = "details" | "warranty"

type DeviceAction = "release"

/**
 * The header's one-tap actions, in chip and + Action picker order. Correcting
 * an IMEI or serial number is a rare fix, so it lives in More instead.
 */
const DEVICE_ACTIONS: readonly RegisterViewDefinition<DeviceAction>[] = [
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

/** The viewer's Drawer or Full page choice for devices. */
export const DEVICE_LAYOUT_STORAGE_KEY = "kawave.devices.sheet-layout"

/** A device dialog the sheet or the full page has open. */
export type DeviceDialog = "correct" | "release" | "write-off"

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
 * after it, then the owner's and accountant's one-tap action (release a
 * returned device for sale), then the Details and Warranty tabs. The IMEI
 * and serial numbers are details of the device, not its title. The header
 * can switch to the device's full page (`/devices/<id>`), which the viewer's
 * choice (`sheetLayout`, read once by the register) then opens instead of
 * this sheet. More pins the device to the sidebar, copies its link, corrects
 * an IMEI or serial number or writes it off.
 */
export function DeviceSideSheet({
  deviceId,
  row,
  canBooks,
  sheetLayout,
  onClose,
}: {
  deviceId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DeviceView | undefined
  /** Owner and accountant: costs and the correct, release and write-off actions. */
  canBooks: boolean
  sheetLayout: SheetLayoutChoice
  onClose: () => void
}) {
  // A closing sheet keeps what it showed until it has slid away.
  const { open, viewId } = useRecordAddMode({ recordId: deviceId })
  const navigate = useNavigate()
  // The Full page choice opens the device's own page instead of the sheet.
  const openPage = sheetLayout.fullPage ? deviceId : undefined
  useOpenRecordPage(openPage, {
    leaveRegister: () =>
      void navigate({
        from: "/devices/",
        to: "/devices",
        search: (previous) => ({ ...previous, device: undefined }),
        replace: true,
      }),
    openPage: (id) =>
      void navigate({ to: "/devices/$deviceId", params: { deviceId: id } }),
  })
  const [dialog, setDialog] = useState<DeviceDialog | null>(null)
  const device = useQuery({
    queryKey: keys.device(viewId ?? ""),
    queryFn: () => fetchDevice(viewId ?? ""),
    enabled: open && Boolean(viewId) && !openPage,
  })
  const shown: DeviceView | undefined =
    device.data ?? (row?.id === viewId ? row : undefined)
  const identity = shown ? catalogIdentity(shown) : null

  return (
    <FormSheet
      open={open && !openPage}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={identity?.name ?? "Device"}
      headerLayout="record"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={SmartPhone01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={shown ? deviceStatusLabel(shown.status) : undefined}
      descriptionFit="yield"
      headerRow={
        shown && canBooks && hasDeviceActions(shown) ? (
          <DeviceActionChips device={shown} onOpenDialog={setDialog} />
        ) : undefined
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={
        shown ? (
          <DeviceHeaderActions
            device={shown}
            name={identity?.context ? identity.name : undefined}
            canBooks={canBooks}
            layout={sheetLayout.layout}
            showLayout={sheetLayout.showMenu}
            onLayoutChange={sheetLayout.setLayout}
            onCorrect={() => setDialog("correct")}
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
              <StaleRecordAlert query={device} noun="device" />
              <DeviceSections
                key={shown.id}
                device={shown}
                sku={identity?.context ?? ""}
                canBooks={canBooks}
                layout="sheet"
              />
            </div>
          ) : null}
        </QueryGate>
      ) : null}
      {shown && canBooks ? (
        <DeviceDialogs
          device={shown}
          dialog={dialog}
          onDialogChange={setDialog}
        />
      ) : null}
    </FormSheet>
  )
}

/**
 * The owner's and accountant's device dialogs (correct an IMEI or serial
 * number, release for sale, write off), shared by the sheet and the full
 * page. A saved change refreshes the device and the register.
 */
export function DeviceDialogs({
  device,
  dialog,
  onDialogChange,
}: {
  device: DeviceView
  dialog: DeviceDialog | null
  onDialogChange: (dialog: DeviceDialog | null) => void
}) {
  const queryClient = useQueryClient()
  function closeDialog(next: boolean) {
    if (!next) onDialogChange(null)
  }
  async function saved() {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.device(device.id) }),
      queryClient.invalidateQueries({ queryKey: keys.devices("pages") }),
    ])
    onDialogChange(null)
  }
  return (
    <>
      <CorrectIdentifierSheet
        device={device}
        open={dialog === "correct"}
        onOpenChange={closeDialog}
        onSaved={saved}
      />
      <ReleaseHoldDialog
        device={device}
        open={dialog === "release"}
        onOpenChange={closeDialog}
        onSaved={saved}
      />
      <WriteOffDialog
        device={device}
        open={dialog === "write-off"}
        onOpenChange={closeDialog}
        onSaved={saved}
      />
    </>
  )
}

/**
 * The one-tap action: release a device that a customer returned. Callers
 * show the row only when `hasDeviceActions` says the device is awaiting
 * inspection. `rows` lets the chips wrap in the full page's left column.
 */
export function DeviceActionChips({
  device,
  onOpenDialog,
  rows = false,
}: {
  device: DeviceView
  onOpenDialog: (dialog: DeviceDialog) => void
  rows?: boolean
}) {
  function chip(action: DeviceAction): ReactNode {
    switch (action) {
      case "release":
        return device.status === "return_hold" ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Release for sale"
            onClick={() => onOpenDialog("release")}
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
      rows={rows}
    />
  )
}

/**
 * Header controls beside the close button or Back: the Drawer or Full page
 * switch and a More menu to open the device's page (from the drawer), copy
 * its link, pin it to the sidebar, and for the owner and accountant correct
 * an IMEI or serial number or write it off.
 */
export function DeviceHeaderActions({
  device,
  name,
  canBooks,
  layout,
  showLayout,
  onLayoutChange,
  onCorrect,
  onWriteOff,
}: {
  device: DeviceView
  /** The item name; the IMEI or serial stands in until the catalog loads. */
  name: string | undefined
  canBooks: boolean
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  onCorrect: () => void
  onWriteOff: () => void
}) {
  // Opening a device remembers it in the sidebar's Recent list; More can
  // also pin it. The entry and the copied link open the device the way the
  // viewer chose (drawer or full page), named by its item.
  const navEntry = {
    href: deviceHref(device.id),
    // Two phones of one item tell apart by their numbers.
    label: name
      ? `${name} · ${deviceIdentityLabel(device)}`
      : deviceIdentityLabel(device),
    kind: "device" as const,
  }
  useRecordRecent(navEntry)
  const navMemory = useNavMemory()
  const pinned = navMemory.isPinned(navEntry.href)
  const canCorrect = device.identifiers.length > 0
  // Only a device in stock or awaiting inspection can be written off.
  const canWriteOff =
    device.status === "available" || device.status === "return_hold"

  return (
    <>
      {showLayout ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <SheetMoreMenu label="More device actions">
        <DropdownMenuGroup>
          {layout === "page" ? null : (
            <DropdownMenuItem
              render={
                <Link
                  to="/devices/$deviceId"
                  params={{ deviceId: device.id }}
                />
              }
            >
              <HugeiconsIcon icon={FullScreenIcon} aria-hidden="true" />
              Open device page
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => void copyRecordLink(navEntry.href)}>
            <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              pinned ? navMemory.unpin(navEntry.href) : navMemory.pin(navEntry)
            }
          >
            <HugeiconsIcon icon={PinIcon} aria-hidden="true" />
            {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {canBooks && (canCorrect || canWriteOff) ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {canCorrect ? (
                <DropdownMenuItem onClick={onCorrect}>
                  <HugeiconsIcon icon={PencilEdit01Icon} aria-hidden="true" />
                  Correct IMEI or serial number
                </DropdownMenuItem>
              ) : null}
              {canWriteOff ? (
                <DropdownMenuItem variant="destructive" onClick={onWriteOff}>
                  <HugeiconsIcon icon={PackageRemoveIcon} aria-hidden="true" />
                  Write off
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          </>
        ) : null}
      </SheetMoreMenu>
    </>
  )
}

/**
 * The device's section tabs. The sheet starts on Details; the full page
 * keeps details in its left column, so its tabs start at Warranty.
 */
export function DeviceSections({
  device,
  sku,
  canBooks,
  layout,
}: {
  device: DeviceView
  sku: string
  canBooks: boolean
  layout: "sheet" | "page"
}) {
  const fullPage = layout === "page"
  const [section, setSection] = useState<DeviceSection>("details")
  const shownSection: DeviceSection =
    fullPage && section === "details" ? "warranty" : section
  const content = fullPage ? "mt-0" : "mt-2"
  const warranties = device.warranties ?? []

  const list = (
    <TabsList variant="scroll" aria-label="Device sections">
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
  )

  return (
    <Tabs
      value={shownSection}
      onValueChange={(value) => setSection(value as DeviceSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <DeviceDetails device={device} sku={sku} canBooks={canBooks} />
          </TabsContent>
        )}
        <TabsContent value="warranty" className={content}>
          {warranties.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">
              No warranty yet.
            </p>
          ) : (
            <RecordSections>
              {warranties.map((warranty, index) => (
                <RecordSection
                  key={warranty.id}
                  title={
                    warranties.length > 1 ? `Warranty ${index + 1}` : "Warranty"
                  }
                >
                  <RecordRow label="Status">
                    <StatusDot
                      tone={warranty.status === "active" ? "success" : "muted"}
                    >
                      {staffLabel(warranty.status)}
                    </StatusDot>
                  </RecordRow>
                  <RecordRow label="Covered">
                    <span dir="ltr">
                      {formatBusinessDate(warranty.starts_on)} –{" "}
                      {formatBusinessDate(warranty.ends_on)}
                    </span>
                  </RecordRow>
                  <RecordRow label="Coverage">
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
      </RecordPageTabs>
    </Tabs>
  )
}

/**
 * The top of a device's Details: its catalog item's photo, then the brand
 * with its logo, the model and the item. Devices show the photos of the
 * catalog item they belong to; they are changed from that item's sheet.
 */
function DevicePhotoHero({ device }: { device: DeviceView }) {
  const images = useQuery({
    queryKey: keys.variantImages(device.variant_id),
    queryFn: () => fetchVariantImages(device.variant_id),
  })
  const brands = useQuery({ queryKey: keys.brands, queryFn: fetchBrands })
  const brandName = device.product_brand.trim()
  const brand = brandName
    ? brands.data?.find(
        (entry) => entry.name.trim().toLowerCase() === brandName.toLowerCase()
      )
    : undefined
  return (
    <RecordPhotoHero
      photos={shownVariantPhotos(device.variant_id, images.data)}
      status={images.isPending ? "pending" : images.isError ? "error" : "ready"}
      onRetry={() => void images.refetch()}
      alt={catalogIdentity(device).name}
      caption="Model reference · color may differ"
      brand={
        brandName
          ? {
              name: brandName,
              logoUrl: brand?.has_logo ? brandLogoUrl(brand.id) : undefined,
            }
          : undefined
      }
      title={device.product_name || device.variant_name}
      subtitle={
        device.product_name && device.product_name !== device.variant_name
          ? device.variant_name
          : undefined
      }
      fallbackIcon={SmartPhone01Icon}
    />
  )
}

/**
 * The device's details in one list: its photo, brand and model first, then
 * its item code, its IMEI and serial numbers to copy, its condition, location
 * and status, and for the owner and accountant its cost.
 */
export function DeviceDetails({
  device,
  sku,
  canBooks,
}: {
  device: DeviceView
  sku: string
  canBooks: boolean
}) {
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const labels = identifierLabels(device.identifiers)
  async function saveNotes(notes: string) {
    const saved = await businessAction(() => updateDevice(device.id, { notes }))
    queryClient.setQueryData(keys.device(device.id), saved)
    await queryClient.invalidateQueries({ queryKey: keys.devices("pages") })
  }
  const hasLocation = Boolean(
    device.location_id || device.location_code || device.location_name
  )
  return (
    <RecordSections>
      <DevicePhotoHero device={device} />
      <RecordSection title="Device details">
        <RecordRow label="Item code">
          {sku ? (
            <bdi className="break-all">{sku}</bdi>
          ) : (
            <NotAdded>Unavailable</NotAdded>
          )}
        </RecordRow>
        {device.identifiers.length === 0 ? (
          <RecordRow label="IMEI or serial">
            <NotAdded>Not recorded</NotAdded>
          </RecordRow>
        ) : (
          device.identifiers.map((identifier, index) => {
            const label = labels[index] ?? "IMEI or serial"
            return (
              <RecordRow
                key={identifier.id}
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
        <RecordRow label="Condition">
          {staffLabel(device.condition_at_acquisition)}
        </RecordRow>
        <RecordRow label="Location">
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
        <RecordRow label="Status">
          <StatusDot tone={statusTone("device", device.status)}>
            {deviceStatusLabel(device.status)}
          </StatusDot>
        </RecordRow>
        {canBooks || device.notes.trim() ? (
          <InlineField
            label="Notes"
            value={device.notes}
            canEdit={canBooks}
            editor={{ kind: "multiline", maxLength: 2000 }}
            onSave={saveNotes}
          />
        ) : null}
      </RecordSection>
      {canBooks ? (
        <RecordSection title="Inventory value">
          <RecordRow label="Current cost">
            {device.current_cost !== null ? (
              <MoneyText value={device.current_cost} />
            ) : (
              <NotAdded>Cost unavailable</NotAdded>
            )}
          </RecordRow>
          <RecordRow label="Acquisition">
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
