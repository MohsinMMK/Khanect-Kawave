import {
  addQuantity,
  quantityGreater,
  quantityPositive,
  subQuantity,
} from "@/lib/money"
import type { DocumentView } from "@/lib/types"

export type RemainingAccessory = {
  variant_id: string
  remaining: string
  stock_precision_class?: "whole" | "measured" | null
}

export type RemainingPurchaseDevice = {
  device_id: string
}

export function remainingPurchaseAccessories(
  original: DocumentView,
  priorReturns: DocumentView[]
): RemainingAccessory[] {
  const purchased = new Map<string, string>()
  for (const line of original.lines) {
    if (line.line_kind !== "accessory" || !line.variant_id) {
      continue
    }
    const current = purchased.get(line.variant_id) ?? "0.0000"
    purchased.set(line.variant_id, addQuantity(current, line.quantity))
  }
  for (const returned of priorReturns) {
    if (
      returned.originating_document_id !== original.id ||
      returned.status !== "posted"
    ) {
      continue
    }
    for (const line of returned.lines) {
      if (line.line_kind !== "accessory" || !line.variant_id) {
        continue
      }
      const current = purchased.get(line.variant_id) ?? "0.0000"
      purchased.set(line.variant_id, subQuantity(current, line.quantity))
    }
  }
  return [...purchased.entries()]
    .filter(([, remaining]) => quantityPositive(remaining))
    .map(([variant_id, remaining]) => {
      const stock_precision_class = original.lines.find(
        (line) =>
          line.line_kind === "accessory" && line.variant_id === variant_id
      )?.identity.stock_precision_class
      return {
        variant_id,
        remaining,
        ...(stock_precision_class ? { stock_precision_class } : {}),
      }
    })
}

export function remainingPurchaseDevices(
  original: DocumentView,
  priorReturns: DocumentView[],
  availableDeviceIds: Iterable<string>
): RemainingPurchaseDevice[] {
  const returned = new Set<string>()
  for (const doc of priorReturns) {
    if (
      doc.originating_document_id !== original.id ||
      doc.status !== "posted"
    ) {
      continue
    }
    for (const line of doc.lines) {
      if (line.line_kind === "device" && line.device_id) {
        returned.add(line.device_id)
      }
    }
  }
  const available = new Set(availableDeviceIds)
  const devices: RemainingPurchaseDevice[] = []
  for (const line of original.lines) {
    if (line.line_kind !== "device" || !line.device_id) {
      continue
    }
    if (returned.has(line.device_id) || !available.has(line.device_id)) {
      continue
    }
    devices.push({ device_id: line.device_id })
  }
  return devices
}

export function accessoryQtyExceedsRemaining(
  quantity: string,
  remaining: string
): boolean {
  return quantityPositive(quantity) && quantityGreater(quantity, remaining)
}
