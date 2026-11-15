import {
  Agreement01Icon,
  Note01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import type { IconSvgElement } from "@hugeicons/react"

import type { WarrantyTab } from "./warranty-shared-model"

/** One register in the Warranties switch. */
type WarrantyRegisterOption = {
  value: WarrantyTab
  label: string
  description: string
  icon: IconSvgElement
}

/**
 * The Warranties registers, in switch order. Each is its own shared
 * database with its own views (`warranty-database.tsx`).
 */
export const WARRANTY_VIEWS: readonly WarrantyRegisterOption[] = [
  {
    value: "claims",
    label: "Claim notes",
    description: "Notes about a customer's warranty conversation",
    icon: Note01Icon,
  },
  {
    value: "devices",
    label: "Device warranties",
    description: "The warranty saved on each sold device",
    icon: SmartPhone01Icon,
  },
  {
    value: "policies",
    label: "Warranty terms",
    description: "The shop's wording for future sales",
    icon: Agreement01Icon,
  },
]

/* Record pages ------------------------------------------------------------- */

export const CLAIM_ACTIONS_STORAGE_KEY = "kawave.warranty.claim-sheet-actions"
export const CLAIM_LAYOUT_STORAGE_KEY = "kawave.warranty.claim-sheet-layout"
export const SNAPSHOT_LAYOUT_STORAGE_KEY = "kawave.warranties.sheet-layout"
export const SNAPSHOT_ACTIONS_STORAGE_KEY =
  "kawave.warranty.device-sheet-actions"
