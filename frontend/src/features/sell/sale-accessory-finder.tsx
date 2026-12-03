import { useId, useMemo, useState } from "react"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { CatalogBrandTile } from "@/features/catalog/catalog-registers"
import { useShopCapabilities } from "@/lib/settings-query"
import type { CatalogAttribute } from "@/lib/types"
import { BrandMark } from "./sale-brand-mark"
import {
  distinctOptions,
  finderSummary,
  LIST_LIMIT,
  matchesTokens,
  searchTokens,
  typeMatches,
  typeOptions as typeChoices,
} from "./sale-finder-filters"
import { FinderSearch, FinderStatus } from "./sale-finder-parts"
import type { BrandLogo } from "./use-brand-logos"

/** A quantity-tracked catalog item the sale can add, with its product facts. */
export type AccessoryChoice = {
  id: string
  /** Product and variant title, such as "Anker Nano Charger 30W · White". */
  title: string
  brand: string
  /** The product's managed brand, for its logo; null until products load. */
  brandLogo?: BrandLogo | null
  /** The product's catalog category; empty when it has none. */
  type: string
  sku: string
  barcode: string | null
  /** The stock unit, such as "m" for cable sold by the metre; blank for pieces. */
  unit?: string | null
  /** The product's specifications, such as Connector: USB-C. */
  specs?: readonly CatalogAttribute[]
}

type AccessoryFilters = { type: string; brand: string }

const NO_FILTERS: AccessoryFilters = { type: "", brand: "" }

/**
 * A counted item is an "accessory" only beside devices; a shop without
 * device tracking (a café, a grocer) sells plain items.
 */
function useStockNoun(): { one: string; many: string } {
  return useShopCapabilities().device_identity
    ? { one: "accessory", many: "accessories" }
    : { one: "item", many: "items" }
}

function capitalized(word: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`
}

function searchFields(choice: AccessoryChoice): string[] {
  return [
    choice.type,
    choice.brand,
    choice.title,
    choice.sku,
    choice.barcode ?? "",
  ]
}

function accessoryDetails(choice: AccessoryChoice): string {
  return [
    choice.brand,
    choice.type,
    choice.unit ? `per ${choice.unit}` : null,
    choice.sku,
  ]
    .filter(Boolean)
    .join(" · ")
}

/** Typed items first by type, brand and title; items with no type last. */
function browseOrder(a: AccessoryChoice, b: AccessoryChoice): number {
  if (Boolean(a.type) !== Boolean(b.type)) return a.type ? -1 : 1
  return (
    a.type.localeCompare(b.type) ||
    a.brand.localeCompare(b.brand) ||
    a.title.localeCompare(b.title)
  )
}

/**
 * The New sale accessory picker. Before a choice it is a search field whose
 * list drops down under it, with each item's brand logo, narrowed by Type
 * (the catalog category: audio, cables, cases, chargers) and Brand. Devices
 * never show; they are sold by IMEI or serial, and services have their own
 * tab. Once an accessory is chosen (from the list or by Scan to fill) the
 * search and filters give way to that item's details alone, with Change to
 * choose again; the seller then fills quantity and price below.
 */
export function SaleAccessoryFinder({
  choices,
  status,
  selectedId,
  disabled,
  onPick,
  onRetry,
}: {
  choices: readonly AccessoryChoice[]
  status: "pending" | "error" | "success"
  selectedId: string
  disabled?: boolean
  /** The chosen accessory id, or "" when the choice is cleared. */
  onPick: (id: string) => void
  onRetry: () => void
}) {
  const selected = choices.find((choice) => choice.id === selectedId)
  if (selected)
    return (
      <ChosenAccessory
        choice={selected}
        disabled={disabled}
        onChange={() => onPick("")}
      />
    )
  return (
    <AccessorySearch
      choices={choices}
      status={status}
      disabled={disabled}
      onPick={onPick}
      onRetry={onRetry}
    />
  )
}

function AccessorySearch({
  choices,
  status,
  disabled,
  onPick,
  onRetry,
}: {
  choices: readonly AccessoryChoice[]
  status: "pending" | "error" | "success"
  disabled?: boolean
  onPick: (id: string) => void
  onRetry: () => void
}) {
  const searchId = useId()
  const typeId = useId()
  const brandId = useId()
  const [query, setQuery] = useState("")
  const [filters, setFilters] = useState<AccessoryFilters>(NO_FILTERS)

  const typeOptions = useMemo(
    () => typeChoices(choices.map((choice) => choice.type)),
    [choices]
  )
  const brandOptions = useMemo(() => {
    const logos = new Map(
      choices.map((choice) => [choice.brand, choice.brandLogo])
    )
    return distinctOptions(
      choices
        .filter((choice) => typeMatches(choice.type, filters.type))
        .map((choice) => choice.brand)
    ).map((option) => ({
      ...option,
      media: <BrandMark brand={logos.get(option.value)} name={option.label} />,
    }))
  }, [choices, filters.type])

  /** A type with none of the chosen brand drops the brand. */
  function changeType(type: string) {
    const keepBrand = choices.some(
      (choice) =>
        typeMatches(choice.type, type) && choice.brand === filters.brand
    )
    setFilters({ type, brand: keepBrand ? filters.brand : "" })
  }

  const tokens = useMemo(() => searchTokens(query), [query])
  const narrowed = Boolean(tokens.length || filters.type || filters.brand)
  const results = useMemo(
    () =>
      choices
        .filter(
          (choice) =>
            typeMatches(choice.type, filters.type) &&
            (!filters.brand || choice.brand === filters.brand) &&
            matchesTokens(tokens, searchFields(choice))
        )
        .sort(browseOrder),
    [choices, filters, tokens]
  )
  const shown = useMemo(() => results.slice(0, LIST_LIMIT), [results])
  const unavailable = status !== "success" || !choices.length
  const noun = useStockNoun()

  let summary: string
  if (status === "pending") summary = `Loading ${noun.many}…`
  else if (status === "error") summary = `Could not load ${noun.many}.`
  else if (!choices.length) summary = `No ${noun.many} to sell yet.`
  else
    summary = finderSummary({
      total: choices.length,
      narrowed,
      results: results.length,
      shown: shown.length,
      noun: [noun.one, noun.many],
    })

  return (
    <section
      aria-labelledby={`${searchId}-label`}
      className="flex min-w-0 flex-col gap-3"
    >
      <FinderSearch
        id={searchId}
        label={`Find ${noun.one === "item" ? "an item" : "an accessory"}`}
        // Short enough for a phone; type has its own filter below.
        placeholder="Name, brand, code or barcode"
        triggerLabel={`Show ${noun.many}`}
        listLabel={capitalized(noun.many)}
        shown={shown}
        query={query}
        onQueryChange={setQuery}
        itemLabel={(choice) => choice.title}
        disabled={Boolean(disabled) || unavailable}
        onChoose={(choice) => onPick(choice.id)}
        renderItem={(choice) => (
          <>
            <CatalogBrandTile
              brandId={choice.brandLogo?.id}
              hasLogo={choice.brandLogo?.hasLogo}
              name={choice.brand || choice.title}
            />
            <span className="flex min-w-0 flex-col">
              <span dir="auto">{choice.title}</span>
              <span className="text-xs font-normal break-all text-muted-foreground">
                {accessoryDetails(choice)}
              </span>
            </span>
          </>
        )}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={typeId}>Type</FieldLabel>
          <AppSelect
            id={typeId}
            value={filters.type}
            onChange={changeType}
            placeholder="All types"
            clearLabel={filters.type ? "All types" : undefined}
            options={typeOptions}
            disabled={disabled || unavailable || !typeOptions.length}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={brandId}>Brand</FieldLabel>
          <AppSelect
            id={brandId}
            value={filters.brand}
            onChange={(brand) => setFilters({ ...filters, brand })}
            placeholder="All brands"
            clearLabel={filters.brand ? "All brands" : undefined}
            options={brandOptions}
            disabled={disabled || unavailable || !brandOptions.length}
          />
        </Field>
      </div>
      <FinderStatus
        summary={summary}
        failed={status === "error"}
        narrowed={narrowed}
        disabled={disabled}
        onRetry={onRetry}
        onClear={() => {
          setQuery("")
          setFilters(NO_FILTERS)
        }}
      />
    </section>
  )
}

/** The chosen accessory's facts alone, with Change to choose again. */
function ChosenAccessory({
  choice,
  disabled,
  onChange,
}: {
  choice: AccessoryChoice
  disabled?: boolean
  onChange: () => void
}) {
  const noun = useStockNoun()
  const facts = [
    { name: "Brand", value: choice.brand },
    { name: "Type", value: choice.type },
    { name: "Item code", value: choice.sku },
    { name: "Barcode", value: choice.barcode ?? "" },
    { name: "Sold per", value: choice.unit ?? "" },
    ...(choice.specs ?? []),
  ].filter((fact) => fact.value)
  return (
    <RecordPanel
      variant="muted"
      padding="sm"
      spacing="compact"
      render={<section aria-label={`Chosen ${noun.one}`} />}
      className="flex flex-col"
    >
      <div className="flex items-start gap-3">
        <CatalogBrandTile
          brandId={choice.brandLogo?.id}
          hasLogo={choice.brandLogo?.hasLogo}
          name={choice.brand || choice.title}
          size="default"
        />
        <SectionTitle
          level={3}
          size="sm"
          className="min-w-0 flex-1 self-center break-words"
        >
          <span dir="auto">{choice.title}</span>
        </SectionTitle>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Change ${noun.one}, ${choice.title} chosen`}
          disabled={disabled}
          onClick={onChange}
        >
          Change
        </Button>
      </div>
      <dl className="flex flex-col gap-2">
        {facts.map((fact, index) => (
          <div
            key={`${fact.name}-${index}`}
            className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-2"
          >
            <dt className="text-muted-foreground">{fact.name}</dt>
            <dd className="min-w-0 break-words" dir="auto">
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
    </RecordPanel>
  )
}
