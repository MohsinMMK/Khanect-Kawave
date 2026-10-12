import { useState } from "react"
import { PrinterIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"

import { SectionTitle } from "@/components/workspace-heading"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { fetchProducts } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Variant } from "@/lib/types"

import { CatalogLabelPrint } from "./catalog-label-print"

export type ReceivedLabel = { variant: Variant; count: number }

/** One row per item: repeated lines add up and empty counts drop out. */
function mergeEntries(entries: ReceivedLabel[]): ReceivedLabel[] {
  const merged = new Map<string, ReceivedLabel>()
  for (const { variant, count } of entries) {
    if (!(count > 0)) continue
    const current = merged.get(variant.id)
    merged.set(variant.id, {
      variant,
      count: (current?.count ?? 0) + count,
    })
  }
  return Array.from(merged.values())
}

/**
 * After stock arrives: one row per received item with its label count. Print
 * all opens one print run with every item and count; each row's Print opens
 * the label dialog with that item and count chosen.
 */
export function ReceivedLabels({
  entries: receivedEntries,
}: {
  entries: ReceivedLabel[]
}) {
  const entries = mergeEntries(receivedEntries)
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: entries.length > 0,
  })
  // "all" prints every row in one run.
  const [target, setTarget] = useState<ReceivedLabel | "all" | null>(null)
  const [printKey, setPrintKey] = useState(0)

  if (entries.length === 0) return null
  const totalLabels = entries.reduce((total, entry) => total + entry.count, 0)

  return (
    <section
      aria-labelledby="received-labels-title"
      className="flex flex-col gap-3"
    >
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <SectionTitle level={3} size="sm" id="received-labels-title">
            Labels for what arrived
          </SectionTitle>
          <p className="text-sm text-muted-foreground">
            Print a label for each item before it goes on the shelf.
          </p>
        </div>
        {entries.length > 1 ? (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setPrintKey((value) => value + 1)
              setTarget("all")
            }}
          >
            <HugeiconsIcon
              icon={PrinterIcon}
              data-icon="inline-start"
              aria-hidden="true"
            />
            Print all {totalLabels} labels
          </Button>
        ) : null}
      </header>
      <ItemGroup>
        {entries.map(({ variant, count }) => (
          <Item key={variant.id} variant="outline" size="sm">
            <ItemContent>
              <ItemTitle dir="auto">{variant.name}</ItemTitle>
              <ItemDescription>
                <bdi>{variant.sku}</bdi> · {count}{" "}
                {count === 1 ? "label" : "labels"}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Print labels for ${variant.name}`}
                onClick={() => {
                  setPrintKey((value) => value + 1)
                  setTarget({ variant, count })
                }}
              >
                <HugeiconsIcon
                  icon={PrinterIcon}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                Print
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
      <CatalogLabelPrint
        key={printKey}
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
        products={products.data ?? []}
        variants={entries.map((entry) => entry.variant)}
        items={
          target === "all"
            ? entries.map(({ variant, count }) => ({
                variantId: variant.id,
                quantity: count,
              }))
            : undefined
        }
        initialVariantId={
          target && target !== "all" ? target.variant.id : undefined
        }
        initialQuantity={target && target !== "all" ? target.count : undefined}
      />
    </section>
  )
}
