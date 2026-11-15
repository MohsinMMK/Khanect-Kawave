import { useEffect, useMemo, useState } from "react"
import { Add01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { RecordFieldRow } from "@/components/record-profile"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import { FieldError } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import type { Product, Variant } from "@/lib/types"
import { shopCurrency } from "@/lib/shop-location"

import {
  NEW_PRODUCT,
  productBrand,
  productLabel,
  sameText,
} from "./add-item-model"

/** A money field in the shop's currency: the selling price by default. */
export function PriceRow({
  id = "new-item-price",
  label = "Selling price",
  placeholder = "Manual at sale",
  value,
  onChange,
  problem,
  disabled,
}: {
  id?: string
  label?: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  problem: string | null
  disabled: boolean
}) {
  return (
    <RecordFieldRow label={label} htmlFor={id}>
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>{shopCurrency()}</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          inputMode="decimal"
          value={value}
          autoComplete="off"
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </InputGroup>
      {problem ? <FieldError id={`${id}-error`}>{problem}</FieldError> : null}
    </RecordFieldRow>
  )
}

export function ProductSearch({
  products,
  variants,
  value,
  disabled,
  problem,
  onQueryChange,
  onSelect,
  onCreate,
}: {
  products: Product[]
  variants: Variant[]
  value: string
  disabled: boolean
  problem: string | null
  onQueryChange: (query: string) => void
  onSelect: (productId: string) => void
  onCreate: () => void
}) {
  const [query, setQuery] = useState("")
  const byId = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  )
  const itemCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const variant of variants) {
      counts.set(variant.product_id, (counts.get(variant.product_id) ?? 0) + 1)
    }
    return counts
  }, [variants])
  const selected = byId.get(value)
  const typed = query.trim()
  // An exact name match is offered as itself, not as a new product.
  const offersTyped =
    Boolean(typed) &&
    typed !== (selected ? productLabel(selected) : "") &&
    !products.some((product) => sameText(product.name, typed))
  const items = useMemo(
    () => [...products.map((product) => product.id), NEW_PRODUCT],
    [products]
  )

  function labelFor(id: string): string {
    if (id === NEW_PRODUCT)
      return offersTyped ? `Add new product “${typed}”` : "Add a new product"
    const product = byId.get(id)
    return product ? productLabel(product) : ""
  }

  useEffect(() => {
    onQueryChange(query)
  }, [onQueryChange, query])

  return (
    <>
      <Combobox<string>
        items={items}
        value={value || null}
        onValueChange={(next) => {
          if (next === NEW_PRODUCT) {
            onCreate()
            return
          }
          if (next) onSelect(next)
        }}
        itemToStringLabel={labelFor}
        filter={(id, search) =>
          id === NEW_PRODUCT ||
          labelFor(id)
            .toLocaleLowerCase()
            .includes(search.trim().toLocaleLowerCase())
        }
        onInputValueChange={setQuery}
        disabled={disabled}
        autoHighlight
      >
        <ComboboxInput
          id="new-item-product"
          placeholder="Search products, like iPhone 15"
          className="w-full"
          disabled={disabled}
          triggerLabel="Show products"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "new-item-product-error" : undefined}
        />
        <ComboboxContent>
          <ComboboxEmpty>No matching products</ComboboxEmpty>
          <ComboboxList>
            {(id: string) =>
              id === NEW_PRODUCT ? (
                <ComboboxItem key={id} value={id}>
                  <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                  {labelFor(id)}
                </ComboboxItem>
              ) : (
                <ComboboxItem key={id} value={id}>
                  <span className="flex min-w-0 flex-col">
                    <span dir="auto">{byId.get(id)?.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {[
                        byId.get(id) ? productBrand(byId.get(id)!) : "",
                        `${itemCounts.get(id) ?? 0} ${(itemCounts.get(id) ?? 0) === 1 ? "item" : "items"}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </ComboboxItem>
              )
            }
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {problem ? (
        <FieldError id="new-item-product-error">{problem}</FieldError>
      ) : null}
    </>
  )
}
