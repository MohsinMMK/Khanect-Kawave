import {
  addQuantity,
  quantityGreater,
  quantityPositive,
  subQuantity,
} from "@/lib/money"
import type { DocumentLineView, DocumentView, LineOption } from "@/lib/types"

export type RemainingSaleDevice = {
  kind: "device"
  device_id: string
}

export type RemainingSaleAccessory = {
  kind: "accessory"
  variant_id: string
  remaining: string
  stock_precision_class?: "whole" | "measured" | null
  /** The sold line's options (owner decision D3); absent for a plain item. */
  options_key?: string
  options?: LineOption[]
}

/** The posted line's options key ("" for a line without options). */
function lineOptionsKey(line: DocumentLineView): string {
  return line.identity?.options_key ?? ""
}

/** One item with one set of options: the return's row and quantity key. */
export function returnAccessoryKey(line: {
  variant_id: string
  options_key?: string
}): string {
  return line.options_key
    ? `${line.variant_id}|${line.options_key}`
    : line.variant_id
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
    const key = returnAccessoryKey({
      variant_id: line.variant_id,
      options_key: lineOptionsKey(line),
    })
    const current = sold.get(key) ?? "0.0000"
    sold.set(key, addQuantity(current, line.quantity))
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
      const key = returnAccessoryKey({
        variant_id: line.variant_id,
        options_key: lineOptionsKey(line),
      })
      const current = sold.get(key) ?? "0.0000"
      sold.set(key, subQuantity(current, line.quantity))
    }
  }
  return [...sold.entries()]
    .filter(([, remaining]) => quantityPositive(remaining))
    .flatMap(([key, remaining]) => {
      const soldLine = original.lines.find(
        (line) =>
          line.line_kind === "accessory" &&
          line.variant_id &&
          returnAccessoryKey({
            variant_id: line.variant_id,
            options_key: lineOptionsKey(line),
          }) === key
      )
      if (!soldLine?.variant_id) return []
      const stock_precision_class = soldLine.identity.stock_precision_class
      const options_key = lineOptionsKey(soldLine)
      const options = soldLine.identity.options
      return [
        {
          kind: "accessory" as const,
          variant_id: soldLine.variant_id,
          remaining,
          ...(stock_precision_class ? { stock_precision_class } : {}),
          ...(options_key ? { options_key } : {}),
          ...(options_key && options?.length ? { options } : {}),
        },
      ]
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
