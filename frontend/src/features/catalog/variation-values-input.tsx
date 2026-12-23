import { useState } from "react"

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

import { addValues, splitValues } from "./variations"

/** A variation's values as chips: pick one, or type any word and press Enter. */
export function VariationValuesInput({
  id,
  label,
  values,
  suggestions,
  invalid,
  disabled,
  onChange,
}: {
  id: string
  label: string
  values: string[]
  suggestions: readonly string[]
  invalid?: boolean
  disabled?: boolean
  onChange: (values: string[]) => void
}) {
  const [text, setText] = useState("")
  const typed = text.trim()
  const choices = addValues(
    typed ? [typed] : [],
    suggestions.filter((value) =>
      value.toLocaleLowerCase().includes(typed.toLocaleLowerCase())
    )
  )

  function add(next: string) {
    const added = splitValues(next)
    if (added.length) onChange(addValues(values, added))
    setText("")
  }

  return (
    <Combobox
      multiple
      items={choices}
      filter={null}
      value={values}
      onValueChange={(next) => {
        onChange(addValues([], next))
        setText("")
      }}
      inputValue={text}
      onInputValueChange={(next) => {
        // A comma ends a word, and a pasted list becomes one chip each.
        if (/[,،;\n]/.test(next)) add(next)
        else setText(next)
      }}
      disabled={disabled}
      autoHighlight
    >
      <ComboboxChips>
        <ComboboxValue>
          {(chips: string[]) => (
            <>
              {chips.map((value) => (
                <ComboboxChip key={value} aria-label={value}>
                  <bdi className="min-w-0 truncate">{value}</bdi>
                </ComboboxChip>
              ))}
              <ComboboxChipsInput
                id={id}
                aria-label={label}
                aria-invalid={invalid || undefined}
                placeholder={
                  chips.length ? undefined : suggestions.slice(0, 3).join(", ")
                }
                onKeyDown={(event) => {
                  // Space in an empty field would choose the first suggestion,
                  // so "128 GB, 256 GB" would add a size nobody typed.
                  if (event.key === " " && !text) event.preventBaseUIHandler()
                }}
                onBlur={() => add(text)}
              />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent>
        <ComboboxEmpty>Type a value</ComboboxEmpty>
        <ComboboxList>
          {(value: string) => (
            <ComboboxItem key={value} value={value}>
              <bdi className="min-w-0 truncate">{value}</bdi>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
