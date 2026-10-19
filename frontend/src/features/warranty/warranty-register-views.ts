import {
  Agreement01Icon,
  Note01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import type {
  RegisterColumnOption,
  RegisterSortOption,
} from "@/components/register-display-menu"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"

import type { WarrantyTab } from "./warranty-shared-model"

/** The Warranties views, in picker order. */
export const WARRANTY_VIEWS: readonly RegisterViewDefinition<WarrantyTab>[] = [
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

export const DEFAULT_WARRANTY_TABS: readonly WarrantyTab[] = [
  "claims",
  "devices",
  "policies",
]

export const WARRANTY_TABS_STORAGE_KEY = "kawave.warranty.tabs"

/* Claim notes register ---------------------------------------------------- */

export const CLAIM_COLUMNS_STORAGE_KEY = "kawave.warranty.claims.hidden-columns"
export const CLAIM_COLUMN_ORDER_STORAGE_KEY =
  "kawave.warranty.claims.column-order"

export const CLAIM_COLUMN_IDS = [
  "name",
  "status",
  "note",
  "warranty",
  "ends",
  "recorded",
  "updated",
] as const

export type ClaimColumn = (typeof CLAIM_COLUMN_IDS)[number]
export type OptionalClaimColumn = Exclude<ClaimColumn, "name">

export const OPTIONAL_CLAIM_COLUMNS: readonly RegisterColumnOption<OptionalClaimColumn>[] =
  [
    { id: "status", label: "Claim status" },
    { id: "note", label: "Note" },
    { id: "warranty", label: "Warranty" },
    { id: "ends", label: "Warranty ends" },
    { id: "recorded", label: "Recorded" },
    { id: "updated", label: "Last changed" },
  ]

export const OPTIONAL_CLAIM_COLUMN_IDS: readonly OptionalClaimColumn[] =
  OPTIONAL_CLAIM_COLUMNS.map((column) => column.id)

export const DEFAULT_HIDDEN_CLAIM_COLUMNS: readonly OptionalClaimColumn[] = [
  "updated",
]

type ClaimSortKey = "recorded"

/** The server lists claims newest first; Oldest first turns the loaded rows. */
export const CLAIM_SORT_OPTIONS: readonly RegisterSortOption<ClaimSortKey>[] = [
  {
    key: "recorded",
    label: "Recorded",
    directions: ["Oldest first", "Newest first"],
    initial: "desc",
  },
]

/* Device warranties register ---------------------------------------------- */

export const DEVICE_COLUMNS_STORAGE_KEY =
  "kawave.warranty.devices.hidden-columns"
export const DEVICE_COLUMN_ORDER_STORAGE_KEY =
  "kawave.warranty.devices.column-order"

export const DEVICE_COLUMN_IDS = [
  "name",
  "status",
  "starts",
  "ends",
  "coverage",
  "sale",
] as const

export type DeviceColumn = (typeof DEVICE_COLUMN_IDS)[number]
export type OptionalDeviceColumn = Exclude<DeviceColumn, "name">

export const OPTIONAL_DEVICE_COLUMNS: readonly RegisterColumnOption<OptionalDeviceColumn>[] =
  [
    { id: "status", label: "Warranty" },
    { id: "starts", label: "Starts" },
    { id: "ends", label: "Ends" },
    { id: "coverage", label: "Coverage" },
    { id: "sale", label: "Sale" },
  ]

export const OPTIONAL_DEVICE_COLUMN_IDS: readonly OptionalDeviceColumn[] =
  OPTIONAL_DEVICE_COLUMNS.map((column) => column.id)

export const DEFAULT_HIDDEN_DEVICE_COLUMNS: readonly OptionalDeviceColumn[] = []

export type DeviceSortKey = "added" | "ends"

/** The server lists the newest sale first; Ends orders the loaded rows. */
export const DEVICE_SORT_OPTIONS: readonly RegisterSortOption<DeviceSortKey>[] =
  [
    {
      key: "added",
      label: "Sold",
      directions: ["Oldest first", "Newest first"],
      initial: "desc",
    },
    {
      key: "ends",
      label: "Ends",
      directions: ["Soonest first", "Latest first"],
      initial: "asc",
    },
  ]

/* Warranty terms register -------------------------------------------------- */

export const POLICY_COLUMNS_STORAGE_KEY = "kawave.warranty.terms.hidden-columns"
export const POLICY_COLUMN_ORDER_STORAGE_KEY =
  "kawave.warranty.terms.column-order"

export const POLICY_COLUMN_IDS = [
  "name",
  "status",
  "duration",
  "coverage",
] as const

export type PolicyColumn = (typeof POLICY_COLUMN_IDS)[number]
export type OptionalPolicyColumn = Exclude<PolicyColumn, "name">

export const OPTIONAL_POLICY_COLUMNS: readonly RegisterColumnOption<OptionalPolicyColumn>[] =
  [
    { id: "status", label: "Status" },
    { id: "duration", label: "Duration" },
    { id: "coverage", label: "Coverage" },
  ]

export const OPTIONAL_POLICY_COLUMN_IDS: readonly OptionalPolicyColumn[] =
  OPTIONAL_POLICY_COLUMNS.map((column) => column.id)

export const DEFAULT_HIDDEN_POLICY_COLUMNS: readonly OptionalPolicyColumn[] = []

export type PolicySortKey = "name" | "duration"

export const POLICY_SORT_OPTIONS: readonly RegisterSortOption<PolicySortKey>[] =
  [
    {
      key: "name",
      label: "Name",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "duration",
      label: "Duration",
      directions: ["Shortest first", "Longest first"],
      initial: "asc",
    },
  ]

/* Record sheets ------------------------------------------------------------ */

export const CLAIM_ACTIONS_STORAGE_KEY = "kawave.warranty.claim-sheet-actions"
export const CLAIM_LAYOUT_STORAGE_KEY = "kawave.warranty.claim-sheet-layout"
export const SNAPSHOT_LAYOUT_STORAGE_KEY = "kawave.warranties.sheet-layout"
export const SNAPSHOT_ACTIONS_STORAGE_KEY =
  "kawave.warranty.device-sheet-actions"
