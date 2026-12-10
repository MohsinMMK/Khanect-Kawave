import type { ComponentProps, KeyboardEvent } from "react"
import { Add01Icon, BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  readKeyboardWedgeConfig,
  shouldSubmitKeyboardWedge,
} from "@/lib/keyboard-wedge"
import type { ResolvedPrice } from "@/lib/types"
import { shopCurrency } from "@/lib/shop-location"

import { DeviceSalePreview } from "./device-sale-preview"
import { SaleDeviceFinder } from "./sale-device-finder"

/** The body of each item entry tab on the Sell page. */
export const ENTRY_BODY = "flex flex-col gap-4 text-sm md:gap-6"

type Choice = { value: string; label: string }

/**
 * The Service tab: choose a service, check the saved fee and add it. The
 * Sell workspace owns the draft, the price-edit counter and the add flow.
 */
export function SellServiceEntry({
  serviceId,
  onServiceChange,
  servicesError,
  servicesPending,
  servicesLoaded,
  serviceOptions,
  onRetryServices,
  price,
  onPriceChange,
  onPriceKeyDown,
  priceError,
  pricingError,
  pricingPending,
  priceSource,
  addPending,
  onAdd,
  onReloadPrice,
}: {
  serviceId: string
  onServiceChange: (serviceId: string) => void
  servicesError: boolean
  servicesPending: boolean
  servicesLoaded: boolean
  serviceOptions: Choice[]
  onRetryServices: () => void
  price: string
  onPriceChange: (price: string) => void
  onPriceKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  priceError: string | null
  pricingError: string | null
  pricingPending: boolean
  /** The saved fee and where it came from; null until it loads. */
  priceSource: ResolvedPrice | null
  addPending: boolean
  onAdd: () => void
  onReloadPrice: () => void
}) {
  return (
    <section
      aria-label="Enter a service"
      data-sell-body=""
      className={ENTRY_BODY}
    >
      <FieldGroup density="form">
        <Field>
          <FieldLabel htmlFor="sell-svc">Service</FieldLabel>
          <AppSelect
            id="sell-svc"
            value={serviceId}
            onChange={onServiceChange}
            placeholder={
              servicesError
                ? "Services unavailable"
                : servicesPending
                  ? "Loading services…"
                  : serviceOptions.length === 0
                    ? "No services available"
                    : "Select service"
            }
            clearLabel={serviceId ? "Clear service" : undefined}
            options={serviceOptions}
            disabled={
              addPending ||
              servicesError ||
              (servicesLoaded && serviceOptions.length === 0)
            }
          />
          {servicesError ? (
            <div className="flex items-center gap-2">
              <FieldDescription role="alert">
                Could not load services.
              </FieldDescription>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRetryServices}
              >
                Retry
              </Button>
            </div>
          ) : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="svc-price">Fee ({shopCurrency()})</FieldLabel>
          <Input
            id="svc-price"
            aria-invalid={Boolean(priceError)}
            aria-describedby={
              priceError ? "sell-service-price-error" : undefined
            }
            value={price}
            onChange={(event) => onPriceChange(event.target.value)}
            disabled={!serviceId}
            readOnly={addPending}
            aria-busy={addPending}
            onKeyDown={onPriceKeyDown}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
          />
          {serviceId && !pricingError ? (
            <FieldDescription>
              {pricingPending
                ? "Loading saved fee…"
                : priceSource?.price
                  ? `${priceSource.source_label}: ${shopCurrency()} ${priceSource.price}`
                  : priceSource
                    ? "No saved fee. Enter the service fee."
                    : "Loading saved fee…"}
            </FieldDescription>
          ) : null}
        </Field>
      </FieldGroup>
      <Button
        size="lg"
        type="button"
        className="mt-2 w-full"
        disabled={
          pricingPending ||
          addPending ||
          Boolean(pricingError) ||
          !priceSource ||
          !price.trim()
        }
        onClick={onAdd}
      >
        <HugeiconsIcon
          icon={Add01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        Add service
      </Button>
      <div aria-live="polite">
        {priceError ? (
          <p
            id="sell-service-price-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {priceError}
          </p>
        ) : null}
        {pricingError ? (
          <div className="flex flex-wrap items-center gap-2">
            <p
              id="sell-service-pricing-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {pricingError}
            </p>
            {serviceId && !addPending ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onReloadPrice}
              >
                Reload saved price
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}

type DeviceFinderProps = ComponentProps<typeof SaleDeviceFinder>

/**
 * The Device tab: scan, type or find an IMEI or serial, set the price and
 * add it. The Sell workspace owns the lookup, the price and the add flow.
 */
export function SellDeviceEntry({
  lookup,
  onLookupChange,
  lookupError,
  addPending,
  scannerOpen,
  onOpenScanner,
  existingDeviceIds,
  deviceUnitsOf,
  onShowAll,
  onPick,
  canViewSuppliers,
  onClearLookup,
  price,
  onPriceChange,
  onAdd,
}: {
  lookup: string
  onLookupChange: (lookup: string) => void
  lookupError: string | null
  addPending: boolean
  scannerOpen: boolean
  onOpenScanner: () => void
  existingDeviceIds: DeviceFinderProps["existingDeviceIds"]
  deviceUnitsOf: DeviceFinderProps["item"]
  onShowAll: DeviceFinderProps["onShowAll"]
  onPick: DeviceFinderProps["onPick"]
  canViewSuppliers: boolean
  /** Clears the lookup when the preview's change link is used. */
  onClearLookup: () => void
  price: string
  onPriceChange: (price: string) => void
  onAdd: () => void
}) {
  return (
    <section
      aria-label="Enter a device"
      data-sell-body=""
      className={ENTRY_BODY}
    >
      <FieldGroup density="form">
        <Field>
          <FieldLabel htmlFor="imei-lookup">IMEI or serial</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="imei-lookup"
              placeholder="Scan or type IMEI or serial number"
              value={lookup}
              onChange={(event) => onLookupChange(event.target.value)}
              readOnly={addPending}
              aria-busy={addPending}
              autoComplete="off"
              onKeyDown={(event) => {
                if (
                  !event.nativeEvent.isComposing &&
                  !event.repeat &&
                  shouldSubmitKeyboardWedge({
                    key: event.key,
                    suffix: readKeyboardWedgeConfig().suffix,
                    value: lookup,
                    shiftKey: event.shiftKey,
                    altKey: event.altKey,
                    ctrlKey: event.ctrlKey,
                    metaKey: event.metaKey,
                  })
                ) {
                  event.preventDefault()
                  onAdd()
                }
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Scan IMEI or serial with camera"
                aria-haspopup="dialog"
                aria-expanded={scannerOpen}
                disabled={addPending}
                onClick={onOpenScanner}
              >
                <HugeiconsIcon icon={BarcodeScanIcon} aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <SaleDeviceFinder
          identifier={lookup}
          existingDeviceIds={existingDeviceIds}
          disabled={addPending}
          item={deviceUnitsOf}
          onShowAll={onShowAll}
          onPick={onPick}
        />
        <DeviceSalePreview
          identifier={lookup}
          canViewSuppliers={canViewSuppliers}
          onChange={addPending ? undefined : onClearLookup}
        />
        <Field>
          <FieldLabel htmlFor="device-price">
            Unit price ({shopCurrency()})
          </FieldLabel>
          <Input
            id="device-price"
            placeholder="0.00"
            value={price}
            onChange={(event) => onPriceChange(event.target.value)}
            disabled={addPending}
            inputMode="decimal"
            autoComplete="off"
          />
        </Field>
      </FieldGroup>
      <Button
        size="lg"
        type="button"
        className="mt-2 w-full"
        disabled={addPending}
        onClick={onAdd}
      >
        <HugeiconsIcon
          icon={Add01Icon}
          data-icon="inline-start"
          aria-hidden="true"
        />
        Add device
      </Button>
      <div aria-live="polite">
        {lookupError ? (
          <p role="alert" className="text-sm text-destructive">
            {lookupError}
          </p>
        ) : null}
      </div>
    </section>
  )
}
