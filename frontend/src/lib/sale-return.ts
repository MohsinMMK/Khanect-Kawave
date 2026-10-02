import {
  addQuantity,
  quantityGreater,
  quantityPositive,
  subQuantity,
} from "@/lib/money"
import type { DocumentView } from "@/lib/types"

export type RemainingSaleDevice = {
  kind: "device"
  device_id: string
}

export type RemainingSaleAccessory = {
  kind: "accessory"
  variant_id: string
  remaining: string
  stock_precision_class?: "whole" | "measured" | null
}

export type RemainingSaleService = {
  kind: "service"
  service_id: string
  remaining: string
}

export function remainingSaleDevices(
  original: DocumentView,
  priorReturns: DocumentView[]
): RemainingSaleDevice[] {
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
  const devices: RemainingSaleDevice[] = []
  for (const line of original.lines) {
    if (line.line_kind !== "device" || !line.device_id) {
      continue
    }
    if (returned.has(line.device_id)) {
      continue
    }
    devices.push({ kind: "device", device_id: line.device_id })
  }
  return devices
}

export function remainingSaleAccessories(
  original: DocumentView,
  priorReturns: DocumentView[]
): RemainingSaleAccessory[] {
  const sold = new Map<string, string>()
  for (const line of original.lines) {
    if (line.line_kind !== "accessory" || !line.variant_id) {
      continue
    }
    const current = sold.get(line.variant_id) ?? "0.0000"
    sold.set(line.variant_id, addQuantity(current, line.quantity))
  }
  for (const doc of priorReturns) {
    if (
      doc.originating_document_id !== original.id ||
      doc.status !== "posted"
    ) {
      continue
    }
    for (const line of doc.lines) {
      if (line.line_kind !== "accessory" || !line.variant_id) {
        continue
      }
      const current = sold.get(line.variant_id) ?? "0.0000"
      sold.set(line.variant_id, subQuantity(current, line.quantity))
    }
  }
  return [...sold.entries()]
    .filter(([, remaining]) => quantityPositive(remaining))
    .map(([variant_id, remaining]) => {
      const stock_precision_class = original.lines.find(
        (line) =>
          line.line_kind === "accessory" && line.variant_id === variant_id
      )?.identity.stock_precision_class
      return {
        kind: "accessory" as const,
        variant_id,
        remaining,
        ...(stock_precision_class ? { stock_precision_class } : {}),
      }
    })
}

export function remainingSaleServices(
  original: DocumentView,
  priorReturns: DocumentView[]
): RemainingSaleService[] {
  const sold = new Map<string, string>()
  for (const line of original.lines) {
    if (line.line_kind !== "service" || !line.service_id) {
      continue
    }
    const current = sold.get(line.service_id) ?? "0.0000"
    sold.set(line.service_id, addQuantity(current, line.quantity || "1"))
  }
  for (const doc of priorReturns) {
    if (
      doc.originating_document_id !== original.id ||
      doc.status !== "posted"
    ) {
      continue
    }
    for (const line of doc.lines) {
      if (line.line_kind !== "service" || !line.service_id) {
        continue
      }
      const current = sold.get(line.service_id) ?? "0.0000"
      sold.set(line.service_id, subQuantity(current, line.quantity || "1"))
    }
  }
  return [...sold.entries()]
    .filter(([, remaining]) => quantityPositive(remaining))
    .map(([service_id, remaining]) => ({
      kind: "service",
      service_id,
      remaining,
    }))
}

export function qtyExceedsRemaining(
  quantity: string,
  remaining: string
): boolean {
  return quantityPositive(quantity) && quantityGreater(quantity, remaining)
}
