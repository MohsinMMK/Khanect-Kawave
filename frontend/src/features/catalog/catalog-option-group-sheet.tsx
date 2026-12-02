import { useMemo, useState } from "react"
import { ListSettingIcon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldGroup,
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
} from "@/components/ui/combobox"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import { archiveOptionGroup, saveOptionGroup } from "@/lib/api"
import { zeroMoney } from "@/lib/money"
import type { OptionGroup, Product, Variant } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import {
  blankChoice,
  optionGroupDraft,
  optionGroupProblems,
  optionGroupUnchanged,
  optionGroupWrite,
  type OptionChoiceDraft,
  type OptionGroupDraft,
} from "./catalog-option-form"
import { IngredientPicker } from "./ingredient-picker"
import { ingredientCandidates, ingredientUnit } from "./ingredients"

const CHOICES_MAX = 40

/**
 * Add or edit an option group (owner decision D3) as a record sheet, like
 * Add category: the group's name and rule, its choices with their prices,
 * and the products that offer it. A choice may use one counted ingredient,
 * such as an extra shot using beans. Saving sends the whole group; a saved
 * choice keeps its id, so sales that froze it still match. An open group
 * can be deleted after a confirm; past sales keep their frozen options.
 * Mount it with a fresh `key` for each group so it starts from that group.
 */
export function CatalogOptionGroupSheet({
  open,
  onOpenChange,
  group,
  products,
  variants,
  onSaved,
  onDeleted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The group to change; a new one when left out. */
  group?: OptionGroup
  products: readonly Product[]
  /** The catalog's items, for the ingredient a choice uses. */
  variants: readonly Variant[]
  onSaved: (group: OptionGroup) => Promise<void>
  onDeleted: () => Promise<void>
}) {
  const saved = useMemo(() => optionGroupDraft(group), [group])
  const [draft, setDraft] = useState<OptionGroupDraft>(saved)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const unchanged = optionGroupUnchanged(draft, saved)
  const problems = submitted ? optionGroupProblems(draft) : {}

  // Active products, and any linked one that is no longer active.
  const productIds = useMemo(
    () =>
      [...products]
        .filter(
          (product) =>
            product.is_active || saved.productIds.includes(product.id)
        )
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((product) => product.id),
    [products, saved.productIds]
  )
  const productName = useMemo(
    () => new Map(products.map((product) => [product.id, product.name])),
    [products]
  )
  const labelFor = (id: string) => productName.get(id) ?? "Removed product"

  const variantById = useMemo(
    () => new Map(variants.map((variant) => [variant.id, variant])),
    [variants]
  )
  const ingredientLabel = (id: string) => {
    const variant = variantById.get(id)
    return variant
      ? `${variantTitle(variant, productName)} · ${variant.sku}`
      : "Removed item"
  }
  const ingredients = ingredientCandidates(variants, {
    keep: draft.choices.map((choice) => choice.ingredientId).filter(Boolean),
  }).sort((left, right) =>
    ingredientLabel(left.id).localeCompare(ingredientLabel(right.id))
  )

  const save = useMutation({
    mutationFn: () => saveOptionGroup(optionGroupWrite(draft), group?.id),
    onSuccess: async (next) => {
      toast.success("Option group saved.")
      await onSaved(next)
      onOpenChange(false)
    },
    onError: (reason) => setError(errorMessage(reason)),
  })
  const remove = useMutation({
    mutationFn: () => archiveOptionGroup(group?.id ?? ""),
    onSuccess: async () => {
      toast.success("Option group deleted.")
      setConfirmDelete(false)
      await onDeleted()
      onOpenChange(false)
    },
    onError: (reason) => {
      setConfirmDelete(false)
      setError(errorMessage(reason, "Not deleted"))
    },
  })
  const pending = save.isPending || remove.isPending

  function update(patch: Partial<OptionGroupDraft>) {
    setDraft((current) => ({ ...current, ...patch }))
  }
  function updateChoice(key: string, patch: Partial<OptionChoiceDraft>) {
    setDraft((current) => ({
      ...current,
      choices: current.choices.map((choice) =>
        choice.key === key ? { ...choice, ...patch } : choice
      ),
    }))
  }
  function reset() {
    setDraft(saved)
    setSubmitted(false)
    setError(null)
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={onOpenChange}
      title={group ? "Edit option group" : "Add option group"}
      icon={ListSettingIcon}
      dirty={!unchanged}
      pending={pending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          setSubmitted(true)
          setError(null)
          if (group && unchanged) onOpenChange(false)
          else if (
            Object.keys(optionGroupProblems(draft)).length === 0 &&
            !pending
          ) {
            save.mutate()
          }
        },
      }}
      footer={
        <>
          {group ? (
            <AlertDialog
              open={confirmDelete}
              onOpenChange={(next) => {
                if (!remove.isPending) setConfirmDelete(next)
              }}
            >
              <AlertDialogTrigger
                disabled={pending}
                render={<Button type="button" variant="outline" />}
              >
                Delete
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete {group.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Sell stops offering it. Past sales keep the options they
                    were sold with.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={remove.isPending}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate()}
                  >
                    {remove.isPending ? "Deleting…" : "Delete"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}
          <Button type="submit" disabled={pending}>
            {save.isPending ? "Saving…" : "Save option group"}
          </Button>
        </>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Option group">
          <RecordFieldRow
            label="Name"
            htmlFor="option-group-name"
            invalid={Boolean(problems.name)}
          >
            <Input
              id="option-group-name"
              value={draft.name}
              autoComplete="off"
              dir="auto"
              placeholder="Milk, Size or Extras"
              disabled={pending}
              aria-invalid={problems.name ? true : undefined}
              aria-describedby={
                problems.name ? "option-group-name-error" : undefined
              }
              onChange={(event) => update({ name: event.target.value })}
            />
            {problems.name ? (
              <FieldError id="option-group-name-error">
                {problems.name}
              </FieldError>
            ) : null}
          </RecordFieldRow>
          <RecordFieldRow
            label="At least"
            htmlFor="option-group-least"
            invalid={Boolean(problems.rule)}
          >
            <Input
              id="option-group-least"
              value={draft.least}
              inputMode="numeric"
              autoComplete="off"
              disabled={pending}
              aria-invalid={problems.rule ? true : undefined}
              onChange={(event) => update({ least: event.target.value })}
            />
          </RecordFieldRow>
          <RecordFieldRow
            label="At most"
            htmlFor="option-group-most"
            invalid={Boolean(problems.rule)}
          >
            <Input
              id="option-group-most"
              value={draft.most}
              inputMode="numeric"
              autoComplete="off"
              disabled={pending}
              aria-invalid={problems.rule ? true : undefined}
              aria-describedby={
                problems.rule ? "option-group-rule-error" : undefined
              }
              onChange={(event) => update({ most: event.target.value })}
            />
            {problems.rule ? (
              <FieldError id="option-group-rule-error">
                {problems.rule}
              </FieldError>
            ) : null}
          </RecordFieldRow>
        </RecordFieldSection>
        <RecordFieldSection title="Choices">
          <div className="flex flex-col gap-3">
            {draft.choices.map((choice, index) => (
              <RecordFieldGroup
                key={choice.key}
                label={`Choice ${index + 1}`}
                detail={choice.name.trim() || undefined}
                action={
                  draft.choices.length > 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      aria-label={`Remove choice ${index + 1}`}
                      onClick={() =>
                        update({
                          choices: draft.choices.filter(
                            (entry) => entry.key !== choice.key
                          ),
                        })
                      }
                    >
                      Remove
                    </Button>
                  ) : null
                }
              >
                <RecordFieldRow
                  label="Name"
                  htmlFor={`option-choice-${choice.key}-name`}
                >
                  <Input
                    id={`option-choice-${choice.key}-name`}
                    value={choice.name}
                    autoComplete="off"
                    dir="auto"
                    placeholder="Oat milk"
                    disabled={pending}
                    onChange={(event) =>
                      updateChoice(choice.key, { name: event.target.value })
                    }
                  />
                </RecordFieldRow>
                <RecordFieldRow
                  label="Price"
                  htmlFor={`option-choice-${choice.key}-price`}
                >
                  <Input
                    id={`option-choice-${choice.key}-price`}
                    value={choice.price}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={zeroMoney()}
                    disabled={pending}
                    onChange={(event) =>
                      updateChoice(choice.key, { price: event.target.value })
                    }
                  />
                </RecordFieldRow>
                <RecordFieldRow
                  label="Ingredient"
                  htmlFor={`option-choice-${choice.key}-ingredient`}
                >
                  <IngredientPicker
                    id={`option-choice-${choice.key}-ingredient`}
                    ingredients={ingredients}
                    value={choice.ingredientId}
                    onChange={(ingredientId) =>
                      updateChoice(choice.key, {
                        ingredientId,
                        ...(ingredientId ? {} : { ingredientQuantity: "" }),
                      })
                    }
                    labelFor={ingredientLabel}
                    disabled={pending}
                    clearable
                    placeholder="No ingredient"
                  />
                </RecordFieldRow>
                {choice.ingredientId ? (
                  <RecordFieldRow
                    label="Uses"
                    htmlFor={`option-choice-${choice.key}-quantity`}
                  >
                    <InputGroup>
                      <InputGroupInput
                        id={`option-choice-${choice.key}-quantity`}
                        value={choice.ingredientQuantity}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.018"
                        disabled={pending}
                        onChange={(event) =>
                          updateChoice(choice.key, {
                            ingredientQuantity: event.target.value,
                          })
                        }
                      />
                      {ingredientUnit(variantById.get(choice.ingredientId)) ? (
                        <InputGroupAddon align="inline-end">
                          <InputGroupText>
                            {ingredientUnit(
                              variantById.get(choice.ingredientId)
                            )}
                          </InputGroupText>
                        </InputGroupAddon>
                      ) : null}
                    </InputGroup>
                  </RecordFieldRow>
                ) : null}
              </RecordFieldGroup>
            ))}
          </div>
          {problems.choices ? (
            <FieldError>{problems.choices}</FieldError>
          ) : null}
          {draft.choices.length < CHOICES_MAX ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              disabled={pending}
              onClick={() =>
                update({ choices: [...draft.choices, blankChoice()] })
              }
            >
              Add another choice
            </Button>
          ) : null}
        </RecordFieldSection>
        <RecordFieldSection title="Offered on">
          <RecordFieldRow label="Products" htmlFor="option-group-products">
            <Combobox<string, true>
              multiple
              items={productIds}
              value={draft.productIds}
              onValueChange={(next) => update({ productIds: next })}
              itemToStringLabel={labelFor}
              filter={(id, search) => {
                const needle = search.trim().toLocaleLowerCase()
                return (
                  !needle || labelFor(id).toLocaleLowerCase().includes(needle)
                )
              }}
              disabled={pending}
              autoHighlight
            >
              <ComboboxChips>
                <ComboboxValue>
                  {(value: string[]) => (
                    <>
                      {value.map((id) => (
                        <ComboboxChip key={id} aria-label={labelFor(id)}>
                          <bdi className="min-w-0 truncate">{labelFor(id)}</bdi>
                        </ComboboxChip>
                      ))}
                      <ComboboxChipsInput
                        id="option-group-products"
                        placeholder={value.length ? undefined : "Latte, Tea…"}
                      />
                    </>
                  )}
                </ComboboxValue>
              </ComboboxChips>
              <ComboboxContent>
                <ComboboxEmpty>No matching product</ComboboxEmpty>
                <ComboboxList>
                  {(id: string) => (
                    <ComboboxItem key={id} value={id}>
                      <bdi className="min-w-0 truncate">{labelFor(id)}</bdi>
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}
