import { useMemo, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  CheckmarkCircle02Icon,
  Copy01Icon,
  FullScreenIcon,
  Link01Icon,
  MoreHorizontalIcon,
  PackageRemoveIcon,
  PencilEdit01Icon,
  PinIcon,
  PinOffIcon,
  Shield01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import {
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { DatabaseStatusChip } from "@/components/database/database-cells"
import { InlineField } from "@/components/inline-field"
import { MoneyText } from "@/components/money-text"
import { useNavMemory, useRecordRecent } from "@/components/nav-memory"
import { useNavPinActions } from "@/components/nav-pin-actions"
import { ErrorAlert, QueryGate } from "@/components/query-state"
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
  SheetLayoutMenuItems,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
  useRecordAddMode,
} from "@/components/record-sheet-model"
import { Button } from "@/components/ui/button"
import { DatabaseBarButton } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatBusinessDate } from "@/lib/shop-time"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import {
  brandLogoUrl,
  fetchDevice,
  fetchVariantImages,
  updateDevice,
} from "@/lib/api"
import { isNotFound } from "@/lib/http"
import { MissingPinOffer } from "@/components/missing-pin-offer"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { deviceIdentityLabel, staffLabel } from "@/lib/staff-labels"
import type { DeviceView, IdentifierView } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  CorrectIdentifierSheet,
  ReleaseHoldDialog,
  WriteOffDialog,
} from "./device-actions"
import {
  DEFAULT_DEVICE_VIEWS,
  DEVICE_VIEWS_STORAGE_KEY,
  deviceColumns,
} from "./device-database"
import {
  catalogIdentity,
  deviceHref,
  hasDeviceActions,
} from "./device-identity"
import { shownVariantPhotos } from "@/features/catalog/catalog-utils"

type DeviceSection = "details" | "warranty"

type DeviceAction = "release"

/**
 * The page's one-tap actions, in chip and + Action picker order. Correcting
 * an IMEI or serial number is a rare fix, so it lives in the ⋯ menu instead.
 */
const DEVICE_ACTIONS: readonly RecordActionDefinition<DeviceAction>[] = [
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

/** A device dialog the peek or the full page has open. */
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
 * The device side peek beside the register (`device=<id>`), the shared
 * database peek (DESIGN.md "Database views") laid out like the customer's:
 * the catalog item's photo with its brand and name, the owner's and
 * accountant's one-tap action, the register's columns as properties, then
 * the Details and Warranty tabs. Its band moves between the view's rows;
 * its ⋯ menu switches to the device's full page (`/devices/<id>`), which
 * the viewer's choice (`sheetLayout`, read once by the register) then opens
 * instead, pins the device, copies its link, corrects an IMEI or serial
 * number or writes it off. Closing slides the peek away.
 */
export function DeviceSideSheet({
  deviceId,
  row,
  canBooks,
  sheetLayout,
  onClose,
  ids,
  onSwitch,
}: {
  deviceId: string | undefined
  /** The register row when it is loaded: shows at once, before the fetch. */
  row: DeviceView | undefined
  /** Owner and accountant: costs and the correct, release and write-off actions. */
  canBooks: boolean
  sheetLayout: SheetLayoutChoice
  onClose: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (deviceId: string) => void
}) {
  const { open, viewId } = useRecordAddMode({ recordId: deviceId })
  const navigate = useNavigate()
  // The Full page choice opens the device's own page instead of the peek.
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
  const exit = useDatabasePeekExit(open && !openPage)

  if (!exit.shown || openPage || !viewId) return null
  return (
    <DatabasePeek
      label={`${identity?.name ?? "Device"}, device page`}
      noun="device"
      ids={ids}
      currentId={viewId}
      history={{ kind: "device", id: viewId }}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        shown ? (
          <DeviceActionsMenu
            place="peek"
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
    >
      {!shown && isNotFound(device.error) ? (
        // A device the shop does not have cannot appear by trying again.
        <>
          <ErrorAlert
            error={device.error}
            title="Device not found"
            recovery="This device could not be found. Search for it by IMEI or serial number in Devices."
          />
          <MissingPinOffer href={deviceHref(viewId)} />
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
            <DevicePeekPage
              key={shown.id}
              device={shown}
              canBooks={canBooks}
              stale={<StaleRecordAlert query={device} noun="device" />}
              onOpenDialog={setDialog}
              sections={
                <DeviceSections
                  device={shown}
                  canBooks={canBooks}
                  layout="sheet"
                />
              }
            />
          ) : null}
        </QueryGate>
      )}
      {shown && canBooks ? (
        <DeviceDialogs
          device={shown}
          dialog={dialog}
          onDialogChange={setDialog}
        />
      ) : null}
    </DatabasePeek>
  )
}

/**
 * The device's page, like a Notion database page: the catalog item's photo
 * with its brand and name (owner decision N8: no name band repeats it), the
 * one-tap action, the register's columns as properties, then the sections.
 * The side peek shows it whole; the full page shows it in its left column
 * and the sections on the right.
 */
export function DevicePeekPage({
  device,
  canBooks,
  stale,
  onOpenDialog,
  sections,
}: {
  device: DeviceView
  canBooks: boolean
  stale: ReactNode
  onOpenDialog: (dialog: DeviceDialog) => void
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {stale}
      <div className="flex flex-col gap-4">
        <DevicePhotoHero device={device} />
        {canBooks && hasDeviceActions(device) ? (
          <div className="ps-6">
            <DeviceActionChips device={device} onOpenDialog={onOpenDialog} />
          </div>
        ) : null}
        <DeviceProperties device={device} canBooks={canBooks} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Devices register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows; purchases, sales, returns and
 * corrections change them.
 */
function DeviceProperties({
  device,
  canBooks,
}: {
  device: DeviceView
  canBooks: boolean
}) {
  const views = useDatabaseViews(
    DEVICE_VIEWS_STORAGE_KEY,
    DEFAULT_DEVICE_VIEWS,
    "status"
  )
  const columns = useMemo(() => deviceColumns({ books: canBooks }), [canBooks])
  return (
    <DatabaseProperties
      row={device}
      columns={columns}
      views={views}
      label="Device properties"
      idPrefix={`device-${device.id}`}
    />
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
      // A lookup on another record may show the device's name.
      queryClient.invalidateQueries({ queryKey: keys.allCustomProperties }),
    ])
    onDialogChange(null)
  }
  async function writtenOff() {
    // A write-off posts stock and ledger changes, so every stock screen,
    // report and register that reads them refreshes too.
    void refreshAfterPosting(queryClient)
    await saved()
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
        onSaved={writtenOff}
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
 * The ⋯ menu of a device's page, the same in the side peek and on the full
 * page, like the customer's: how the device opens (Drawer or Full page),
 * its page, its link and pin, then for the owner and accountant correcting
 * an IMEI or serial number or writing it off. In the peek it is the band's
 * own button; on the full page it sits in the header beside Drawer or Full
 * page, which phones fold into this menu.
 */
export function DeviceActionsMenu({
  device,
  name,
  canBooks,
  layout,
  showLayout,
  onLayoutChange,
  place,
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
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
  onCorrect: () => void
  onWriteOff: () => void
}) {
  const isMobile = useIsMobile()
  // The page header shows its own layout switch beside this menu on
  // tablets and desktops.
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  // Opening a device remembers it in the sidebar's Recent list; the menu
  // can also pin it. The entry and the copied link open the device the way
  // the viewer chose (drawer or full page), named by its item.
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
  const pins = useNavPinActions()
  const pinned = navMemory.isPinned(navEntry.href)
  const canCorrect = device.identifiers.length > 0
  // Only a device in stock or awaiting inspection can be written off.
  const canWriteOff =
    device.status === "available" || device.status === "return_hold"
  const menuLabel = `More for ${name ?? catalogIdentity(device).name}`

  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={menuLabel} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={menuLabel}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            {place === "page" ? null : (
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
            <DropdownMenuItem
              onClick={() => pins.toggle(navEntry, { announce: true })}
            >
              <HugeiconsIcon
                icon={pinned ? PinOffIcon : PinIcon}
                aria-hidden="true"
              />
              {pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void copyRecordLink(navEntry.href)}
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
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
                    <HugeiconsIcon
                      icon={PackageRemoveIcon}
                      aria-hidden="true"
                    />
                    Write off
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/**
 * The device's section tabs. The peek starts on Details; the full page
 * keeps details in its left column, so its tabs start at Warranty.
 */
export function DeviceSections({
  device,
  canBooks,
  layout,
}: {
  device: DeviceView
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
            <DeviceDetails device={device} canBooks={canBooks} />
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
                    <DatabaseStatusChip
                      tone={warranty.status === "active" ? "success" : "muted"}
                    >
                      {staffLabel(warranty.status)}
                    </DatabaseStatusChip>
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
  const brandName = device.product_brand.trim()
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
              logoUrl:
                device.brand_id && device.brand_has_logo
                  ? brandLogoUrl(device.brand_id)
                  : undefined,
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
 * What the properties do not show: every IMEI and serial number to copy,
 * the notes, and for the owner and accountant what the device cost when it
 * was bought (its current cost is the Cost property).
 */
export function DeviceDetails({
  device,
  canBooks,
}: {
  device: DeviceView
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
  return (
    <RecordSections>
      <RecordSection title="Device details">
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
