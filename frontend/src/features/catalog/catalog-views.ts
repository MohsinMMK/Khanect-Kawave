import {
  Folder01Icon,
  Package01Icon,
  SmartPhone01Icon,
  Tag01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"

import type { RegisterViewDefinition } from "@/components/register-view-tabs"

export type CatalogTab =
  | "products"
  | "brands"
  | "categories"
  | "variants"
  | "services"

export const CATALOG_VIEWS: readonly RegisterViewDefinition<CatalogTab>[] = [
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
