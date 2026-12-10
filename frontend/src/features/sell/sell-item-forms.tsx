import { type ReactNode, type KeyboardEvent } from "react"
import type { SellService } from "@/lib/types"
import { type CartLine } from "./sell-cart"
import { cartDeviceIds, deviceLookupCode } from "./sale-item-lookup"
import { useAccessoryDraft } from "./use-accessory-draft"
import { useServiceDraft } from "./use-service-draft"
import {
  SellAccessoryEntry,
  SellDeviceEntry,
  SellServiceEntry,
} from "./sell-entry-forms"
import type { UseQueryResult } from "@tanstack/react-query"
import type { useSaleChoices } from "./use-sale-choices"
import type { useScanDraft } from "./use-scan-draft"
import type { useSellItemTab } from "./use-sell-item-tab"

/** The form for entering a device, a counted item or a service by hand. */
export function SellItemForms({
  itemTab,
  choices,
  scanDraft,
  accessoryDraft,
  serviceDraft,
  services,
  lines,
  partyId,
  cartEditPending,
  deviceIdentity,
  canViewSuppliers,
  lookupError,
  setLookupError,
  barcodeField,
  onShowAllDevices,
  onDevicePicked,
  onEnterKey,
  onAddDevice,
  onAddAccessory,
  onAddService,
  onRetryItems,
  onRetryServices,
}: {
  itemTab: ReturnType<typeof useSellItemTab>
  choices: ReturnType<typeof useSaleChoices>
  scanDraft: ReturnType<typeof useScanDraft>
  accessoryDraft: ReturnType<typeof useAccessoryDraft>
  serviceDraft: ReturnType<typeof useServiceDraft>
  services: UseQueryResult<SellService[]>
  lines: CartLine[]
  partyId: string
  cartEditPending: boolean
  deviceIdentity: boolean
  canViewSuppliers: boolean
  lookupError: string | null
  setLookupError: (error: string | null) => void
  barcodeField: ReactNode
  onShowAllDevices: () => void
  onDevicePicked: () => void
  onEnterKey: (
    event: KeyboardEvent<HTMLInputElement>,
    form: "accessory" | "service"
  ) => void
  onAddDevice: () => void
  onAddAccessory: () => void
  onAddService: () => void
  onRetryItems: () => void
  onRetryServices: () => void
}) {
  const { shownItemTab, deviceUnitsOf, variants } = itemTab
  const {
    accessoryChoices,
    selectedAccessoryProfile,
    selectedAccessoryVariant,
    selectedAccessoryPacks,
    selectedAccessoryPack,
    accessoryCost,
    serviceOptions,
  } = choices
  const {
    lookup,
    setLookup,
    price,
    setPrice,
    deviceAddPending,
    identifierScannerOpen,
    setIdentifierScannerOpen,
  } = scanDraft
  const {
    accessoryId,
    accessoryPackId,
    accessoryConversion,
    setAccessoryConversion,
    accessoryQty,
    setAccessoryQty,
    accessoryPrice,
    setAccessoryPrice,
    accessoryPricingError,
    accessoryQuantityError,
    setAccessoryQuantityError,
    accessoryPriceError,
    setAccessoryPriceError,
    accessoryPricingPending,
    accessoryAddPending,
    accessoryPriceEdit,
    accessoryPriceSource,
    loadAccessoryPrice,
    selectAccessory,
    selectAccessoryUnit,
  } = accessoryDraft
  const {
    serviceId,
    servicePrice,
    setServicePrice,
    servicePricingError,
    servicePriceError,
    setServicePriceError,
    servicePricingPending,
    serviceAddPending,
    servicePriceEdit,
    servicePriceSource,
    loadServicePrice,
    selectService,
  } = serviceDraft
  return (
    <>
      {shownItemTab === "device" ? (
        <SellDeviceEntry
          lookup={lookup}
          onLookupChange={(value) => {
            setLookup(value)
            setLookupError(null)
          }}
          lookupError={lookupError}
          addPending={deviceAddPending}
          scannerOpen={identifierScannerOpen}
          onOpenScanner={() => setIdentifierScannerOpen(true)}
          existingDeviceIds={cartDeviceIds(lines)}
          deviceUnitsOf={deviceUnitsOf}
          onShowAll={onShowAllDevices}
          onPick={(device) => {
            setLookup(deviceLookupCode(device))
            setLookupError(null)
            onDevicePicked()
          }}
          canViewSuppliers={canViewSuppliers}
          onClearLookup={() => {
            setLookup("")
            setLookupError(null)
          }}
          price={price}
          onPriceChange={setPrice}
          onAdd={() => onAddDevice()}
        />
      ) : null}
      {shownItemTab === "accessory" ? (
        <SellAccessoryEntry
          deviceIdentity={deviceIdentity}
          barcodeField={barcodeField}
          choices={accessoryChoices}
          variantsStatus={variants.status}
          accessoryId={accessoryId}
          addPending={accessoryAddPending}
          onPick={(id) => selectAccessory(id, true)}
          onRetry={onRetryItems}
          profile={selectedAccessoryProfile}
          variant={selectedAccessoryVariant}
          packs={selectedAccessoryPacks}
          packId={accessoryPackId}
          onPackChange={selectAccessoryUnit}
          pack={selectedAccessoryPack}
          conversion={accessoryConversion}
          quantity={accessoryQty}
          onQuantityChange={(quantity) => {
            setAccessoryQty(quantity)
            setAccessoryConversion(null)
            setAccessoryQuantityError(null)
            setAccessoryPriceError(null)
          }}
          quantityError={accessoryQuantityError}
          onEnterKey={(event) => onEnterKey(event, "accessory")}
          price={accessoryPrice}
          onPriceChange={(value) => {
            accessoryPriceEdit.current += 1
            setAccessoryPrice(value)
            setAccessoryPriceError(null)
          }}
          priceError={accessoryPriceError}
          pricingError={accessoryPricingError}
          pricingPending={accessoryPricingPending}
          priceSource={accessoryPriceSource}
          cost={accessoryCost}
          cartEditPending={cartEditPending}
          onAdd={() => onAddAccessory()}
          onReloadPrice={() =>
            void loadAccessoryPrice(
              accessoryId,
              partyId,
              accessoryPriceEdit.current
            )
          }
        />
      ) : null}
      {shownItemTab === "service" ? (
        <SellServiceEntry
          serviceId={serviceId}
          onServiceChange={selectService}
          servicesError={services.isError}
          servicesPending={services.isPending}
          servicesLoaded={services.isSuccess}
          serviceOptions={serviceOptions}
          onRetryServices={onRetryServices}
          price={servicePrice}
          onPriceChange={(value) => {
            servicePriceEdit.current += 1
            setServicePrice(value)
            setServicePriceError(null)
          }}
          onPriceKeyDown={(event) => onEnterKey(event, "service")}
          priceError={servicePriceError}
          pricingError={servicePricingError}
          pricingPending={servicePricingPending}
          priceSource={servicePriceSource}
          addPending={serviceAddPending}
          onAdd={() => onAddService()}
          onReloadPrice={() =>
            void loadServicePrice(serviceId, partyId, servicePriceEdit.current)
          }
        />
      ) : null}
    </>
  )
}
