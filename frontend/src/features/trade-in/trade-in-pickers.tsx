import { useMemo, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon } from "@hugeicons/core-free-icons"

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import { ScanCameraButton } from "@/components/scan-camera-button"
import { Button } from "@/components/ui/button"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import { customerMatches } from "@/features/parties/customer-search"
import { toast } from "@/lib/toast"
import { deviceIdentityLabel } from "@/lib/staff-labels"
import type { DeviceView, Party, Variant } from "@/lib/types"

/** Sentinel item for the trailing "Add customer" row. */
const ADD_CUSTOMER = "__add_trade_in_customer__"

/**
 * The trade-in's customer: only active customers who are also suppliers,
 * searched by name, mobile or email. The last row adds one with both roles
 * (prefilled with the typed name) and selects the saved or reused profile.
 */
export function TradeInCustomerPicker({
  id,
  value,
  onChange,
  eligible,
  parties,
  canAdd,
  disabled = false,
  invalid = false,
  describedBy,
}: {
  id: string
  value: string
  onChange: (partyId: string) => void
  /** Active customers who are also suppliers. */
  eligible: readonly Party[]
  /** Every loaded party, for the add form's duplicate check. */
  parties: readonly Party[]
  canAdd: boolean
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  const [query, setQuery] = useState("")
  const [sheet, setSheet] = useState({ open: false, name: "", key: 0 })
  const selected = eligible.find((party) => party.id === value)
  const trimmedQuery = query.trim()
  const offerAdd =
    canAdd && trimmedQuery.length > 0 && trimmedQuery !== selected?.display_name
  const items = useMemo(
    () => [
      ...eligible.map((party) => party.id),
      ...(offerAdd ? [ADD_CUSTOMER] : []),
    ],
    [eligible, offerAdd]
  )

  function labelFor(partyId: string) {
    if (partyId === ADD_CUSTOMER) return `Add customer “${trimmedQuery}”`
    return (
      eligible.find((party) => party.id === partyId)?.display_name ??
      "Unavailable customer"
    )
  }

  return (
    <>
      <Combobox<string>
        items={items}
        value={value || null}
        onValueChange={(next) => {
          if (next === ADD_CUSTOMER) {
            setSheet((current) => ({
              open: true,
              name: trimmedQuery,
              key: current.key + 1,
            }))
            return
          }
          onChange(next ?? "")
        }}
        itemToStringLabel={labelFor}
        filter={(partyId, search) => {
          if (partyId === ADD_CUSTOMER) return true
          const party = eligible.find((candidate) => candidate.id === partyId)
          return party ? customerMatches(party, search) : false
        }}
        onInputValueChange={setQuery}
        disabled={disabled}
        autoHighlight
      >
        <ComboboxInput
          id={id}
          placeholder="Customer who is also a supplier"
          disabled={disabled}
          className="w-full"
          triggerLabel="Show customers"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
        <ComboboxContent>
          <ComboboxEmpty>
            {eligible.length
              ? "No matching customer"
              : "No customer can trade in yet"}
          </ComboboxEmpty>
          <ComboboxList>
            {(partyId: string) =>
              partyId === ADD_CUSTOMER ? (
                <ComboboxItem key={partyId} value={partyId}>
                  <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                  {labelFor(partyId)}
                </ComboboxItem>
              ) : (
                <ComboboxItem key={partyId} value={partyId}>
                  <bdi>{labelFor(partyId)}</bdi>
                </ComboboxItem>
              )
            }
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {canAdd ? (
        <PartyCreateSheet
          key={sheet.key}
          open={sheet.open}
          onOpenChange={(open) => setSheet((current) => ({ ...current, open }))}
          origin="trade_in"
          kind="both"
          existingParties={parties}
          initialName={sheet.name}
          onSelected={(partyId) => {
            onChange(partyId)
            setQuery("")
          }}
        />
      ) : null}
    </>
  )
}

/**
 * The device the customer takes: one available device, found by model,
 * item code, IMEI or serial number.
 */
export function TradeInDevicePicker({
  id,
  value,
  onChange,
  devices,
  variants,
  itemTitle,
  disabled = false,
  invalid = false,
  describedBy,
}: {
  id: string
  value: string
  onChange: (deviceId: string) => void
  /** Devices in stock. */
  devices: readonly DeviceView[]
  variants: readonly Variant[]
  /** A model's name with its product. */
  itemTitle: (variant: Variant) => string
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  const items = useMemo(() => devices.map((device) => device.id), [devices])
  const variantOf = (device: DeviceView | undefined) =>
    variants.find((candidate) => candidate.id === device?.variant_id)
  const deviceName = (variant: Variant | undefined) =>
    variant ? `${itemTitle(variant)} · ${variant.sku}` : "Device"

  function labelFor(deviceId: string) {
    const device = devices.find((candidate) => candidate.id === deviceId)
    if (!device) return "Unavailable device"
    return `${deviceName(variantOf(device))} · ${deviceIdentityLabel(device)}`
  }

  function chooseScanned(code: string) {
    const scanned = devices.find((device) =>
      device.identifiers.some(
        (identifier) =>
          identifier.value.toLocaleLowerCase() === code.toLocaleLowerCase()
      )
    )
    if (scanned) onChange(scanned.id)
    else toast.error(`No device in stock has the number ${code}.`)
  }

  return (
    <Combobox<string>
      items={items}
      value={value || null}
      onValueChange={(next) => onChange(next ?? "")}
      itemToStringLabel={labelFor}
      filter={(deviceId, search) => {
        const needle = search.trim().toLocaleLowerCase()
        if (!needle) return true
        const device = devices.find((candidate) => candidate.id === deviceId)
        if (!device) return false
        const variant = variantOf(device)
        return [
          variant ? itemTitle(variant) : null,
          variant?.sku,
          variant?.name,
          ...device.identifiers.map((identifier) => identifier.value),
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(needle)
      }}
      disabled={disabled}
      autoHighlight
    >
      <div className="flex w-full items-center gap-2">
        <ComboboxInput
          id={id}
          placeholder="Model, item code, IMEI or serial"
          disabled={disabled}
          className="w-full"
          triggerLabel="Show devices in stock"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
        <ScanCameraButton
          onScan={chooseScanned}
          disabled={disabled}
          button={<Button type="button" variant="ghost" size="icon" />}
        />
      </div>
      <ComboboxContent>
        <ComboboxEmpty>
          {devices.length ? "No matching device" : "No device is in stock"}
        </ComboboxEmpty>
        <ComboboxList>
          {(deviceId: string) => {
            const device = devices.find(
              (candidate) => candidate.id === deviceId
            )
            return (
              <ComboboxItem key={deviceId} value={deviceId}>
                <span className="flex min-w-0 flex-col">
                  <bdi>{deviceName(variantOf(device))}</bdi>
                  <span className="text-xs break-all text-muted-foreground">
                    {device ? deviceIdentityLabel(device) : ""}
                  </span>
                </span>
              </ComboboxItem>
            )
          }}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
