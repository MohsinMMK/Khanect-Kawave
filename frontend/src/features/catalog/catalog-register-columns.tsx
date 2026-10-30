import { HugeiconsIcon } from "@hugeicons/react"
import { Folder01Icon, Wrench01Icon } from "@hugeicons/core-free-icons"

import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import type { RecordsTableColumn } from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { formatCount } from "@/lib/money"
import { staffLabel } from "@/lib/staff-labels"
import type { Service } from "@/lib/types"

import {
  productBrandName,
  type BrandColumn,
  type BrandSummary,
  type CategoryColumn,
  type CategorySummary,
  type ItemColumn,
  type ItemRow,
  type ProductColumn,
  type ProductSummary,
  type ServiceColumn,
} from "./catalog-register-model"
import {
  ActiveStatus,
  CatalogBrandTile,
  CatalogProductTile,
  NameCell,
  PriceRange,
} from "./catalog-registers"
import { CatalogItemTile } from "./catalog-variant-details"

/** Every catalog register's columns by id; the viewer's order and hidden set pick from them. */

export function productColumns(
  onOpen: (row: ProductSummary) => void
): Record<ProductColumn, RecordsTableColumn<ProductSummary>> {
  return {
    name: {
      id: "name",
      header: "Product",
      sortKey: "name",
      cell: (row) => (
        <NameCell
          tile={
            <CatalogProductTile
              product={row.product}
              serialized={row.serialized}
            />
          }
          name={row.product.name}
          onOpen={() => onOpen(row)}
        />
      ),
    },
    brand: {
      id: "brand",
      header: "Brand",
      sortKey: "brand",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={productBrandName(row.product)} />,
    },
    category: {
      id: "category",
      header: "Category",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.product.category_name} />,
    },
    items: {
      id: "items",
      header: "Items",
      sortKey: "items",
      hideable: true,
      numeric: true,
      cell: (row) => formatCount(row.items.length),
    },
    price: {
      id: "price",
      header: "Price",
      sortKey: "price",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <PriceRange summary={row} />,
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <ActiveStatus active={row.product.is_active} />,
    },
  }
}

export function itemColumns(
  onOpen: (row: ItemRow) => void
): Record<ItemColumn, RecordsTableColumn<ItemRow>> {
  return {
    name: {
      id: "name",
      header: "Item",
      sortKey: "name",
      cell: (row) => (
        <NameCell
          tile={<CatalogItemTile variant={row} product={row.product} />}
          name={row.name}
          onOpen={() => onOpen(row)}
        />
      ),
    },
    sku: {
      id: "sku",
      header: "Item code",
      sortKey: "sku",
      hideable: true,
      cell: (row) => <bdi dir="ltr">{row.sku}</bdi>,
    },
    product: {
      id: "product",
      header: "Product",
      sortKey: "product",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <TextCell
          value={[productBrandName(row.product), row.product?.name]
            .filter(Boolean)
            .join(" · ")}
        />
      ),
    },
    edition: {
      id: "edition",
      header: "Edition",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.trim_name} />,
    },
    price: {
      id: "price",
      header: "Selling price",
      sortKey: "price",
      hideable: true,
      hideOnMobile: true,
      numeric: true,
      cell: (row) =>
        row.base_selling_price ? (
          <MoneyText value={row.base_selling_price} />
        ) : (
          <span className="text-foreground/70">Manual</span>
        ),
    },
    tracking: {
      id: "tracking",
      header: "Tracking",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => staffLabel(row.tracking_mode),
    },
    unit: {
      id: "unit",
      header: "Unit",
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.tracking_mode === "quantity"
          ? row.base_unit_symbol || "Not recorded"
          : "One item",
    },
    ident: {
      id: "ident",
      header: "IMEI or serial",
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.required_identifier_kind
          ? staffLabel(row.required_identifier_kind)
          : "—",
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <ActiveStatus active={row.is_active} />,
    },
  }
}

export function brandColumns(
  onOpen: (row: BrandSummary) => void
): Record<BrandColumn, RecordsTableColumn<BrandSummary>> {
  return {
    name: {
      id: "name",
      header: "Brand",
      sortKey: "name",
      cell: (row) => (
        <NameCell
          tile={
            <CatalogBrandTile
              brandId={row.brand.id}
              hasLogo={row.brand.has_logo}
              name={row.brand.name}
            />
          }
          name={row.brand.name}
          onOpen={() => onOpen(row)}
        />
      ),
    },
    products: {
      id: "products",
      header: "Products",
      sortKey: "products",
      hideable: true,
      numeric: true,
      cell: (row) => formatCount(row.products),
    },
    items: {
      id: "items",
      header: "Items",
      sortKey: "items",
      hideable: true,
      numeric: true,
      hideOnMobile: true,
      cell: (row) => formatCount(row.items),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <ActiveStatus active={row.brand.is_active} inactiveLabel="Inactive" />
      ),
    },
  }
}

export function categoryColumns(
  onOpen: (row: CategorySummary) => void
): Record<CategoryColumn, RecordsTableColumn<CategorySummary>> {
  return {
    name: {
      id: "name",
      header: "Category",
      sortKey: "name",
      cell: (row) => (
        <NameCell
          tile={
            <IconTile size="sm" aria-hidden="true">
              <HugeiconsIcon icon={Folder01Icon} aria-hidden="true" />
            </IconTile>
          }
          name={row.category.name}
          onOpen={() => onOpen(row)}
        />
      ),
    },
    products: {
      id: "products",
      header: "Products",
      sortKey: "products",
      hideable: true,
      numeric: true,
      cell: (row) => formatCount(row.products),
    },
    items: {
      id: "items",
      header: "Items",
      hideable: true,
      numeric: true,
      hideOnMobile: true,
      cell: (row) => formatCount(row.items),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <ActiveStatus
          active={row.category.is_active}
          inactiveLabel="Inactive"
        />
      ),
    },
  }
}

export function serviceColumns(
  onOpen: (row: Service) => void
): Record<ServiceColumn, RecordsTableColumn<Service>> {
  return {
    name: {
      id: "name",
      header: "Service",
      sortKey: "name",
      cell: (row) => (
        <NameCell
          tile={
            <IconTile size="sm" aria-hidden="true">
              <HugeiconsIcon icon={Wrench01Icon} aria-hidden="true" />
            </IconTile>
          }
          name={row.name}
          onOpen={() => onOpen(row)}
        />
      ),
    },
    price: {
      id: "price",
      header: "Selling price",
      sortKey: "price",
      hideable: true,
      numeric: true,
      cell: (row) =>
        row.base_selling_price ? (
          <MoneyText value={row.base_selling_price} />
        ) : (
          <span className="text-foreground/70">Manual</span>
        ),
    },
    notes: {
      id: "notes",
      header: "Notes",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.notes} />,
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => (
        <ActiveStatus active={row.is_active} inactiveLabel="Inactive" />
      ),
    },
  }
}
