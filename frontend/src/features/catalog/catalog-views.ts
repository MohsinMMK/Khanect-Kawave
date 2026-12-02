import {
  Folder01Icon,
  Layers01Icon,
  ListSettingIcon,
  Package01Icon,
  SmartPhone01Icon,
  Tag01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"

import type { IconSvgElement } from "@hugeicons/react"

export type CatalogTab =
  | "catalog"
  | "products"
  | "brands"
  | "categories"
  | "options"
  | "variants"
  | "services"

/** A quick action a catalog record offers in its chips row. */
export type CatalogActionDefinition<V extends string> = {
  value: V
  label: string
  /** One line in the action picker. */
  description: string
  icon: IconSvgElement
}

/**
 * Previous and next for a catalog record's peek: the rows it was opened
 * from, in their order, and how to open another of them.
 */
export type CatalogPeekNav = {
  ids: readonly string[]
  currentId: string
  onSwitch: (id: string) => void
}

/** One catalog register: its URL value, name and icon. */
export type CatalogViewDefinition = {
  value: CatalogTab
  label: string
  description: string
  icon: IconSvgElement
}

export const CATALOG_VIEWS: readonly CatalogViewDefinition[] = [
  {
    value: "catalog",
    label: "Catalog",
    description: "Brands, their models, editions and items",
    icon: Layers01Icon,
  },
  {
    value: "products",
    label: "Products",
    description: "One row per product (brand and model)",
    icon: Package01Icon,
  },
  {
    value: "brands",
    label: "Brands",
    description: "Brands, their logos and how many products each has",
    icon: Tag01Icon,
  },
  {
    value: "categories",
    label: "Categories",
    description: "Categories and how many products each has",
    icon: Folder01Icon,
  },
  {
    value: "options",
    label: "Options",
    description: "A café's option groups, such as Milk or Extras",
    icon: ListSettingIcon,
  },
  {
    value: "variants",
    label: "Items",
    description: "Every item you sell, one row each",
    icon: SmartPhone01Icon,
  },
  {
    value: "services",
    label: "Services",
    description: "Repair and setup fees",
    icon: Wrench01Icon,
  },
]
