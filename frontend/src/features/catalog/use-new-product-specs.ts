import { useState } from "react"

import type { CatalogAttribute } from "@/lib/types"

import { attributeError } from "./catalog-attribute-validation"
import { SPEC_NAMES, type ProductSpecKind } from "./product-spec-templates"

/** The backend keeps at most 20 specifications on a product. */
export const MAX_SPECIFICATIONS = 20
type ExtraSpec = { id: number; name: string; value: string }

/**
 * A new product's specifications and notes, typed while adding it. The
 * suggested names follow what the product is (see product-spec-templates);
 * a value typed under one kind is kept if the kind changes. Only filled rows
 * are saved.
 */
export function useNewProductSpecs() {
  const [values, setValues] = useState<Record<string, string>>({})
  const [extras, setExtras] = useState<ExtraSpec[]>([])
  const [nextId, setNextId] = useState(1)
  const [notes, setNotes] = useState("")

  function reset() {
    setValues({})
    setExtras([])
    setNotes("")
  }

  /** The rows, what is saved and any problem, for what the product is. */
  function view(specKind: ProductSpecKind | null) {
    const suggested = specKind ? SPEC_NAMES[specKind] : []
    // Values typed under an earlier kind stay, after the current suggestions.
    const kept = Object.keys(values).filter(
      (name) => values[name].trim() && !suggested.includes(name)
    )
    const rowNames = [...suggested, ...kept]
    const attributes: CatalogAttribute[] = [
      ...rowNames
        .filter((name) => (values[name] ?? "").trim())
        .map((name) => ({ name, value: values[name].trim() })),
      ...extras
        .filter((extra) => extra.name.trim() || extra.value.trim())
        .map((extra) => ({
          name: extra.name.trim(),
          value: extra.value.trim(),
        })),
    ]
    const problem =
      attributes.length > MAX_SPECIFICATIONS
        ? `A product can have at most ${MAX_SPECIFICATIONS} specifications. Clear ${attributes.length - MAX_SPECIFICATIONS}.`
        : attributes.some((entry) => !entry.name || !entry.value)
          ? "Enter both a name and a value for each added specification."
          : attributeError(attributes)
            ? "Two specifications have the same name."
            : null
    return {
      attributes,
      notes: notes.trim(),
      problem,
      dirty:
        attributes.length > 0 || extras.length > 0 || Boolean(notes.trim()),
      fields: {
        rowNames,
        values,
        extras,
        notes,
        setValue: (name: string, value: string) =>
          setValues((current) => ({ ...current, [name]: value })),
        /** Clears a row only while it still holds what a scan filled. */
        clearFilled: (name: string, filled: string) =>
          setValues((current) =>
            current[name] === filled ? { ...current, [name]: "" } : current
          ),
        addExtra: () => {
          setExtras((current) => [
            ...current,
            { id: nextId, name: "", value: "" },
          ])
          setNextId((id) => id + 1)
        },
        updateExtra: (id: number, patch: Partial<ExtraSpec>) =>
          setExtras((current) =>
            current.map((extra) =>
              extra.id === id ? { ...extra, ...patch } : extra
            )
          ),
        removeExtra: (id: number) =>
          setExtras((current) => current.filter((extra) => extra.id !== id)),
        setNotes,
      },
    }
  }

  return { reset, view }
}

export type NewProductSpecFields = ReturnType<
  ReturnType<typeof useNewProductSpecs>["view"]
>["fields"]
