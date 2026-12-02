import {
  isMoneyString,
  isQuantityString,
  multiplyMoneyByQuantity,
  quantityPositive,
  sumMoney,
} from "@/lib/money"
import { isItemLineKind } from "@/lib/render-document"
import type { DocumentView } from "@/lib/types"

function cents(value: string) {
  return BigInt(value.replace(".", ""))
}
function money(value: bigint) {
  const sign = value < 0n ? "-" : ""
  const abs = value < 0n ? -value : value
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, "0")}`
}
function roundRatio(numerator: bigint, denominator: bigint) {
  if (denominator <= 0n) return 0n
  return (numerator * 2n + denominator) / (denominator * 2n)
}
function quantityUnits(value: string) {
  if (!isQuantityString(value)) return null
  const trimmed = value.trim()
  const negative = trimmed.startsWith("-")
  const unsigned = negative ? trimmed.slice(1) : trimmed
  const [whole, fraction = ""] = unsigned.split(".")
  const units = BigInt(`${whole}${fraction.padEnd(4, "0")}`)
  return negative ? -units : units
}
function nonAccountTotal(document: DocumentView) {
  return sumMoney(
    document.lines
      .filter((line) => isItemLineKind(line.line_kind))
      .map((line) => line.line_amount)
  )
}

export function saleReturnNetPreview(
  original: DocumentView,
  prior: DocumentView[],
  returnedGross: string
) {
  const gross = cents(nonAccountTotal(original))
  const discount = cents(
    sumMoney(
      original.lines
        .filter((line) => line.line_kind === "account")
        .map((line) => line.line_amount)
    )
  )
  const net = gross - discount
  const priorGross = cents(
    sumMoney(
      prior
        .filter(
          (doc) =>
            doc.status === "posted" &&
            doc.originating_document_id === original.id
        )
        .map(nonAccountTotal)
    )
  )
  const now = cents(returnedGross)
  return money(
    roundRatio((priorGross + now) * net, gross) -
      roundRatio(priorGross * net, gross)
  )
}

export function selectedSaleReturnGross(
  original: DocumentView,
  selectedDevices: string[],
  accessoryQty: Record<string, string>,
  selectedServices: string[],
  serviceQty: Record<string, string>,
  priorReturns: DocumentView[] = []
) {
  const amounts: string[] = []
  for (const line of original.lines) {
    if (
      line.line_kind === "device" &&
      line.device_id &&
      selectedDevices.includes(line.device_id)
    )
      amounts.push(line.line_amount)
    if (
      line.line_kind === "accessory" &&
      line.variant_id &&
      accessoryQty[line.variant_id]
    ) {
      const quantity = accessoryQty[line.variant_id]
      if (!quantityPositive(quantity)) return null
      if (
        !line.identity?.pack_version_id &&
        !line.identity?.allocated_entitlement
      ) {
        amounts.push(multiplyMoneyByQuantity(line.unit_price, quantity))
        continue
      }
      const originalQuantity = quantityUnits(line.quantity)
      const returnQuantity = quantityUnits(quantity)
      if (
        originalQuantity == null ||
        returnQuantity == null ||
        !isMoneyString(line.line_amount)
      )
        return null
      let alreadyQuantity = 0n
      let alreadyAmount = 0n
      for (const prior of priorReturns) {
        if (
          prior.doc_type !== "sale_return" ||
          prior.status !== "posted" ||
          prior.originating_document_id !== original.id
        )
          continue
        for (const priorLine of prior.lines) {
          if (
            priorLine.line_kind !== "accessory" ||
            priorLine.variant_id !== line.variant_id
          )
            continue
          const priorQuantity = quantityUnits(priorLine.quantity)
          if (priorQuantity == null || !isMoneyString(priorLine.line_amount))
            return null
          alreadyQuantity += priorQuantity
          alreadyAmount += cents(priorLine.line_amount)
        }
      }
      const remainingQuantity = originalQuantity - alreadyQuantity
      const remainingAmount = cents(line.line_amount) - alreadyAmount
      if (
        remainingQuantity <= 0n ||
        remainingAmount < 0n ||
        returnQuantity > remainingQuantity
      )
        return null
      amounts.push(
        money(
          returnQuantity === remainingQuantity
            ? remainingAmount
            : roundRatio(remainingAmount * returnQuantity, remainingQuantity)
        )
      )
    }
    if (
      line.line_kind === "service" &&
      line.service_id &&
      selectedServices.includes(line.service_id)
    ) {
      const quantity = serviceQty[line.service_id] ?? line.quantity
      if (!quantityPositive(quantity)) return null
      if (!line.identity?.allocated_entitlement) {
        amounts.push(multiplyMoneyByQuantity(line.unit_price, quantity))
        continue
      }
      const originalQuantity = quantityUnits(line.quantity)
      const returnQuantity = quantityUnits(quantity)
      if (originalQuantity == null || returnQuantity == null) return null
      let alreadyQuantity = 0n
      let alreadyAmount = 0n
      for (const prior of priorReturns) {
        if (
          prior.doc_type !== "sale_return" ||
          prior.status !== "posted" ||
          prior.originating_document_id !== original.id
        )
          continue
        for (const priorLine of prior.lines) {
          if (
            priorLine.line_kind !== "service" ||
            priorLine.service_id !== line.service_id
          )
            continue
          const priorQuantity = quantityUnits(priorLine.quantity)
          if (priorQuantity == null) return null
          alreadyQuantity += priorQuantity
          alreadyAmount += cents(priorLine.line_amount)
        }
      }
      const remainingQuantity = originalQuantity - alreadyQuantity
      const remainingAmount = cents(line.line_amount) - alreadyAmount
      if (
        remainingQuantity <= 0n ||
        remainingAmount < 0n ||
        returnQuantity > remainingQuantity
      )
        return null
      amounts.push(
        money(
          returnQuantity === remainingQuantity
            ? remainingAmount
            : roundRatio(remainingAmount * returnQuantity, remainingQuantity)
        )
      )
    }
  }
  return sumMoney(amounts)
}

export function selectedPurchaseReturnTotal(
  original: DocumentView,
  selectedDevices: string[],
  accessoryQty: Record<string, string>,
  priorReturns: DocumentView[] = []
) {
  const amounts: string[] = []
  for (const line of original.lines) {
    if (
      line.line_kind === "device" &&
      line.device_id &&
      selectedDevices.includes(line.device_id)
    ) {
      if (line.unit_cost == null) return null
      amounts.push(line.unit_cost)
    }
    if (
      line.line_kind === "accessory" &&
      line.variant_id &&
      accessoryQty[line.variant_id]
    ) {
      const quantity = accessoryQty[line.variant_id]
      if (line.unit_cost == null || !quantityPositive(quantity)) return null
      if (!line.identity?.pack_version_id) {
        amounts.push(multiplyMoneyByQuantity(line.unit_cost, quantity))
        continue
      }

      const originalQuantity = quantityUnits(line.quantity)
      const returnQuantity = quantityUnits(quantity)
      if (
        originalQuantity == null ||
        returnQuantity == null ||
        !isMoneyString(line.line_amount)
      )
        return null
      let alreadyQuantity = 0n
      let alreadyAmount = 0n
      for (const prior of priorReturns) {
        if (
          prior.doc_type !== "purchase_return" ||
          prior.status !== "posted" ||
          prior.originating_document_id !== original.id
        )
          continue
        for (const priorLine of prior.lines) {
          if (
            priorLine.line_kind !== "accessory" ||
            priorLine.variant_id !== line.variant_id
          )
            continue
          const priorQuantity = quantityUnits(priorLine.quantity)
          if (priorQuantity == null || !isMoneyString(priorLine.line_amount))
            return null
          alreadyQuantity += priorQuantity
          alreadyAmount += cents(priorLine.line_amount)
        }
      }
      const remainingQuantity = originalQuantity - alreadyQuantity
      const remainingAmount = cents(line.line_amount) - alreadyAmount
      if (
        remainingQuantity <= 0n ||
        remainingAmount < 0n ||
        returnQuantity > remainingQuantity
      )
        return null
      amounts.push(
        money(
          returnQuantity === remainingQuantity
            ? remainingAmount
            : roundRatio(remainingAmount * returnQuantity, remainingQuantity)
        )
      )
    }
  }
  return sumMoney(amounts)
}
