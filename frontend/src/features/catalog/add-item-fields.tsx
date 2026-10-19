import { useEffect, useMemo, useState } from "react"
import { Add01Icon, Money03Icon } from "@hugeicons/core-free-icons"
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
import { FieldDescription, FieldError } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import type { Product, Variant } from "@/lib/types"

import {
  NEW_PRODUCT,
  productBrand,
  productLabel,
  sameText,
} from "./add-item-model"

export function PriceRow({
  value,
  onChange,
  problem,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  problem: string | null
  disabled: boolean
}) {
  return (
    <RecordFieldRow
      icon={Money03Icon}
      label="Selling price"
      htmlFor="new-item-price"
    >
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>QAR</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id="new-item-price"
          inputMode="decimal"
          value={value}
          autoComplete="off"
          placeholder="Manual at sale"
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "new-item-price-error" : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </InputGroup>
      {problem ? (
        <FieldError id="new-item-price-error">{problem}</FieldError>
      ) : null}
    </RecordFieldRow>
  )
}

export function ProductSearch({
  products,
  variants,
  value,
  disabled,
  fixed,
  problem,
  onQueryChange,
  onSelect,
  onCreate,
}: {
  products: Product[]
  variants: Variant[]
  value: string
  disabled: boolean
  /** The item is added to the product the sheet started from. */
  fixed: boolean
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
      ) : fixed ? null : (
        <FieldDescription>
          Not in the list? Type its name and choose Add new product.
        </FieldDescription>
      )}
    </>
  )
}
