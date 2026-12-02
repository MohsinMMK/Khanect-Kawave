import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { errorMessage } from "@/components/form-utils"
import {
  RecordFieldGroup,
  RecordFieldRow,
  RecordRow,
  RecordSection,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { fetchRecipe, saveRecipe } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { Recipe, Variant } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { IngredientPicker } from "./ingredient-picker"
import {
  ingredientCandidates,
  ingredientCostEstimate,
  ingredientQuantityProblem,
  ingredientUnit,
} from "./ingredients"
import {
  blankRecipeRow,
  filledRecipeRows,
  RECIPE_LINES_MAX,
  recipeProblem,
  recipeRows,
  sameRecipeRows,
  type RecipeRow,
} from "./recipe-form"

/**
 * A made-to-order item's recipe (owner decision D1, build step P5): the
 * counted ingredients one unit uses, each in its own stock unit. A sale
 * issues them at their average cost, so the item's cost of sales follows
 * what it is made of; the estimate here uses the reference costs. People
 * who can change the catalog edit the lines and save the whole recipe.
 */
export function CatalogVariantRecipe({
  variant,
  variants,
  itemTitle,
  canWrite,
  enabled,
}: {
  variant: Variant
  variants: readonly Variant[]
  itemTitle: (variant: Variant) => string
  canWrite: boolean
  enabled: boolean
}) {
  const recipe = useQuery({
    queryKey: keys.variantRecipe(variant.id),
    queryFn: () => fetchRecipe(variant.id),
    enabled,
  })
  if (recipe.isPending)
    return (
      <p role="status" className="py-2 text-sm text-foreground/70">
        Loading recipe…
      </p>
    )
  if (recipe.isError)
    return (
      <div className="flex items-center gap-2 py-2 text-sm">
        <p role="alert">Could not load the recipe.</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void recipe.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  return (
    <RecipeLines
      // A saved recipe from elsewhere starts the lines afresh.
      key={JSON.stringify(recipe.data.lines)}
      variant={variant}
      saved={recipe.data}
      variants={variants}
      itemTitle={itemTitle}
      canWrite={canWrite}
    />
  )
}

function RecipeLines({
  variant,
  saved,
  variants,
  itemTitle,
  canWrite,
}: {
  variant: Variant
  saved: Recipe
  variants: readonly Variant[]
  itemTitle: (variant: Variant) => string
  canWrite: boolean
}) {
  const client = useQueryClient()
  const savedRows = useMemo(() => recipeRows(saved), [saved])
  const [rows, setRows] = useState<RecipeRow[]>(() =>
    savedRows.length ? savedRows : canWrite ? [blankRecipeRow()] : []
  )
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const byId = useMemo(
    () => new Map(variants.map((entry) => [entry.id, entry])),
    [variants]
  )
  const nameOf = (id: string) => {
    const ingredient = byId.get(id)
    return ingredient ? itemTitle(ingredient) : "Removed item"
  }
  const labelFor = (id: string) => {
    const ingredient = byId.get(id)
    return ingredient
      ? `${itemTitle(ingredient)} · ${ingredient.sku}`
      : "Removed item"
  }
  const chosen = rows.map((row) => row.ingredientId).filter(Boolean)
  const ingredients = ingredientCandidates(variants, {
    exclude: variant.id,
    keep: chosen,
  }).sort((left, right) => itemTitle(left).localeCompare(itemTitle(right)))

  const dirty = !sameRecipeRows(rows, savedRows)
  const problem = submitted ? recipeProblem(rows, nameOf) : null
  const estimate = ingredientCostEstimate(rows, byId)
  const filled = filledRecipeRows(rows)

  const save = useMutation({
    mutationFn: () =>
      saveRecipe(
        variant.id,
        filled.map((row) => ({
          ingredient_variant_id: row.ingredientId,
          quantity: row.quantity.trim(),
        }))
      ),
    onSuccess: async (next) => {
      toast.success(next.lines.length ? "Recipe saved." : "Recipe cleared.")
      client.setQueryData(keys.variantRecipe(variant.id), next)
    },
    onError: (reason) => setError(errorMessage(reason)),
  })

  function updateRow(key: string, patch: Partial<RecipeRow>) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row))
    )
  }

  if (!canWrite) {
    if (!savedRows.length)
      return (
        <p className="py-2 text-sm text-foreground/70">
          No recipe. Each sale uses no stock.
        </p>
      )
    return (
      <RecordSection title="One unit uses">
        {savedRows.map((row) => (
          <RecordRow key={row.key} label={nameOf(row.ingredientId)}>
            <span className="tabular-nums">
              {row.quantity} {ingredientUnit(byId.get(row.ingredientId))}
            </span>
          </RecordRow>
        ))}
        <CostEstimate estimate={estimate} />
      </RecordSection>
    )
  }

  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-3 py-2"
      aria-label="Recipe"
      onSubmit={(event) => {
        event.preventDefault()
        setSubmitted(true)
        setError(null)
        if (!recipeProblem(rows, nameOf) && !save.isPending) save.mutate()
      }}
    >
      <FieldGroup layout="record-rows">
        {rows.map((row, index) => {
          const ingredient = byId.get(row.ingredientId)
          const unit = ingredientUnit(ingredient)
          return (
            <RecordFieldGroup
              key={row.key}
              label={`Ingredient ${index + 1}`}
              detail={row.ingredientId ? nameOf(row.ingredientId) : undefined}
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={save.isPending}
                  aria-label={`Remove ingredient ${index + 1}`}
                  onClick={() =>
                    setRows((current) =>
                      current.filter((entry) => entry.key !== row.key)
                    )
                  }
                >
                  Remove
                </Button>
              }
            >
              <RecordFieldRow
                label="Item"
                htmlFor={`recipe-${row.key}-item`}
                invalid={Boolean(problem) && !row.ingredientId}
              >
                <IngredientPicker
                  id={`recipe-${row.key}-item`}
                  ingredients={ingredients}
                  value={row.ingredientId}
                  onChange={(ingredientId) =>
                    updateRow(row.key, { ingredientId })
                  }
                  labelFor={labelFor}
                  disabled={save.isPending}
                />
              </RecordFieldRow>
              <RecordFieldRow
                label="Uses"
                htmlFor={`recipe-${row.key}-quantity`}
                invalid={
                  Boolean(problem) &&
                  Boolean(ingredientQuantityProblem(row.quantity))
                }
              >
                <InputGroup>
                  <InputGroupInput
                    id={`recipe-${row.key}-quantity`}
                    value={row.quantity}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.25"
                    disabled={save.isPending}
                    onChange={(event) =>
                      updateRow(row.key, { quantity: event.target.value })
                    }
                  />
                  {unit ? (
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>{unit}</InputGroupText>
                    </InputGroupAddon>
                  ) : null}
                </InputGroup>
              </RecordFieldRow>
            </RecordFieldGroup>
          )
        })}
      </FieldGroup>
      {problem ? <FieldError>{problem}</FieldError> : null}
      {rows.length < RECIPE_LINES_MAX ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={save.isPending}
          onClick={() => setRows((current) => [...current, blankRecipeRow()])}
        >
          Add ingredient
        </Button>
      ) : null}
      {filled.length ? <CostEstimate estimate={estimate} /> : null}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Not saved</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {dirty ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending
              ? "Saving…"
              : filled.length
                ? "Save recipe"
                : "Clear recipe"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={() => {
              setRows(savedRows.length ? savedRows : [blankRecipeRow()])
              setSubmitted(false)
              setError(null)
            }}
          >
            Undo
          </Button>
        </div>
      ) : null}
    </form>
  )
}

function CostEstimate({
  estimate,
}: {
  estimate: { total: string; missing: number }
}) {
  return (
    <p className="px-2 text-sm text-foreground/70">
      Cost estimate{" "}
      <span className="text-foreground tabular-nums">
        {formatMoney(estimate.total)}
      </span>{" "}
      per unit
      {estimate.missing
        ? ` · ${estimate.missing} without a cost ${
            estimate.missing === 1 ? "is" : "are"
          } left out`
        : ""}
    </p>
  )
}
