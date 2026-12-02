import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import type { Variant } from "@/lib/types"

/**
 * Picks one ingredient by name or item code, for a recipe line or an
 * option choice.
 */
export function IngredientPicker({
  id,
  ingredients,
  value,
  onChange,
  labelFor,
  disabled = false,
  invalid = false,
  clearable = false,
  placeholder = "Ingredient name or item code",
}: {
  id: string
  ingredients: readonly Variant[]
  value: string
  onChange: (id: string) => void
  labelFor: (id: string) => string
  disabled?: boolean
  invalid?: boolean
  /** Shows a clear button, for a field that may stay empty. */
  clearable?: boolean
  placeholder?: string
}) {
  const items = ingredients.map((variant) => variant.id)
  return (
    <Combobox<string>
      items={items}
      value={value || null}
      onValueChange={(next) => onChange(next ?? "")}
      itemToStringLabel={labelFor}
      filter={(ingredientId, search) => {
        const needle = search.trim().toLocaleLowerCase()
        return (
          !needle || labelFor(ingredientId).toLocaleLowerCase().includes(needle)
        )
      }}
      disabled={disabled}
      autoHighlight
    >
      <ComboboxInput
        id={id}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full"
        triggerLabel="Show ingredients"
        showClear={clearable && Boolean(value)}
        aria-invalid={invalid ? true : undefined}
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {ingredients.length
            ? "No matching ingredient"
            : "No counted item to use yet"}
        </ComboboxEmpty>
        <ComboboxList>
          {(ingredientId: string) => (
            <ComboboxItem key={ingredientId} value={ingredientId}>
              <bdi className="min-w-0 truncate">{labelFor(ingredientId)}</bdi>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
