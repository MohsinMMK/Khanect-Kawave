import { useState } from "react"
import {
  Layers01Icon,
  PackageIcon,
  Settings02Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { ErrorAlert } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { fetchProductTrims } from "@/lib/api"
import type { ProductTrim } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

import {
  productTrimsKey,
  requiredText,
  useEditionSaves,
} from "./catalog-editing"
import type { ProductSummary } from "./catalog-register-model"

/** The column settings of a product's Editions table, in this browser. */
const PRODUCT_EDITIONS_TABLE_STORAGE_KEY =
  "kawave.catalog.product-editions.table.v1"

type EditionRow = ProductTrim & { items: number }

/** What happens to an edition's items when it goes, before it goes. */
function removeEffect(edition: EditionRow) {
  if (edition.items === 0) return "No item uses this edition."
  return edition.items === 1
    ? "Its item stays in the catalog, without an edition."
    : `Its ${edition.items} items stay in the catalog, without an edition.`
}

function editionColumns({
  onRename,
  onRemove,
}: {
  onRename?: (edition: EditionRow, name: string) => Promise<unknown>
  onRemove?: (edition: EditionRow) => void
}): DatabaseColumn<EditionRow>[] {
  return [
    {
      id: "name",
      label: "Edition",
      icon: Layers01Icon,
      width: 240,
      title: true,
      type: "text",
      value: (row) => row.name,
      cell: (row, wrapped) => (
        <DatabaseTextCell
          title
          value={row.name}
          label="Edition"
          wrapped={wrapped}
          readOnly={!onRename}
          onSave={onRename ? (value) => onRename(row, value) : undefined}
        />
      ),
    },
    {
      id: "items",
      label: "Items",
      icon: PackageIcon,
      width: 100,
      type: "quantity",
      numeric: true,
      value: (row) => row.items,
      cell: (row) => <DatabaseReadCell numeric>{row.items}</DatabaseReadCell>,
    },
    ...(onRemove
      ? [
          {
            id: "actions",
            label: "Actions",
            icon: Settings02Icon,
            width: 120,
            noRules: true,
            value: () => null,
            cell: (row) => (
              <DatabaseReadCell>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Remove ${row.name}`}
                  onClick={() => onRemove(row)}
                >
                  Remove
                </Button>
              </DatabaseReadCell>
            ),
          } satisfies DatabaseColumn<EditionRow>,
        ]
      : []),
  ]
}

/**
 * A product's editions (iPhone 17's Pro and Pro Max) under its items: each
 * renames in place, and Remove asks first, because the edition's items stay
 * without one. A product without editions shows nothing; New edition in the
 * catalog tree and Add item make them.
 */
export function ProductEditions({
  summary,
  canWrite,
}: {
  summary: ProductSummary
  canWrite: boolean
}) {
  const product = summary.product
  const editions = useQuery({
    queryKey: productTrimsKey(product.id),
    queryFn: () => fetchProductTrims(product.id),
  })
  const saves = useEditionSaves()
  // Kept while the question closes, so its words do not blank out.
  const [removing, setRemoving] = useState<EditionRow | null>(null)
  const [asking, setAsking] = useState(false)
  const removal = useBusinessMutation({
    mutationFn: (edition: EditionRow) => saves.remove(product.id, edition.id),
    onSuccess: () => setAsking(false),
  })

  if (editions.isError)
    return (
      <ErrorAlert
        error={editions.error}
        title="Editions not loaded"
        onRetry={() => void editions.refetch()}
        isRetrying={editions.isFetching}
      />
    )
  if (!editions.data?.length) return null

  const rows = editions.data.map((edition) => ({
    ...edition,
    items: summary.items.filter((item) => item.trim_id === edition.id).length,
  }))
  const canEdit = canWrite && product.is_active

  return (
    <>
      <DatabaseInlineTable<EditionRow>
        label={`${product.name} editions`}
        title="Editions"
        flush
        storageKey={PRODUCT_EDITIONS_TABLE_STORAGE_KEY}
        columns={editionColumns({
          onRename: canEdit
            ? (edition, name) =>
                saves.rename(product.id, edition.id, {
                  name: requiredText(name, "An edition needs a name."),
                })
            : undefined,
          onRemove: canEdit
            ? (edition) => {
                removal.reset()
                setRemoving(edition)
                setAsking(true)
              }
            : undefined,
        })}
        rows={rows}
        rowId={(row) => row.id}
        rowLabel={(row) => row.name}
        empty="No editions yet"
        sortInBrowser
      />
      <AlertDialog
        open={asking}
        onOpenChange={(open) => {
          if (!open && !removal.isPending) setAsking(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? removeEffect(removing) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removal.isError ? (
            <ErrorAlert error={removal.error} title="Not removed" />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removal.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removal.isPending || !removing}
              onClick={() => {
                if (removing) removal.mutate(removing)
              }}
            >
              {removal.isPending ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
