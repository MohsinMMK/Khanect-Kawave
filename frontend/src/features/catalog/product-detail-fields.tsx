import { useId, useState, type FocusEvent, type KeyboardEvent } from "react"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { RecordOpenRow } from "@/components/record-profile"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { CatalogAttribute, Product } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { attributeError } from "./catalog-attribute-validation"
import { MAX_SPECIFICATIONS, useProductSpecificationSave } from "./product-save"

/*
 * The row a new specification is typed into. The product's fields
 * themselves are shared database properties (`catalog-properties.tsx`).
 */

/**
 * The open row a new specification is typed into, under the product's
 * property list ("Add a property", New specification).
 */
export function ProductSpecificationAdd({
  product,
  onDone,
}: {
  product: Product
  onDone: () => void
}) {
  const saveSpecifications = useProductSpecificationSave(product)
  // A new key gives the next specification a fresh, focused row.
  const [addRowKey, setAddRowKey] = useState(0)
  const attributes = product.attributes
  return (
    <SpecificationAddRow
      key={addRowKey}
      attributes={attributes}
      // Appends to the latest saved list at send time, after any save
      // still running for this product.
      onSave={(added) => saveSpecifications((current) => [...current, added])}
      onDone={onDone}
      onAddAnother={() => setAddRowKey((key) => key + 1)}
    />
  )
}

/**
 * A new specification's name and value, saved together. Enter saves and
 * opens the next row, so a shop can type a device's specifications in one
 * go; leaving the row saves and closes it.
 */
function SpecificationAddRow({
  attributes,
  onSave,
  onDone,
  onAddAnother,
}: {
  attributes: readonly CatalogAttribute[]
  onSave: (added: CatalogAttribute) => Promise<unknown>
  onDone: () => void
  onAddAnother: () => void
}) {
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const nameId = useId()
  const save = useMutation({
    mutationFn: ({ added }: { added: CatalogAttribute; another: boolean }) =>
      onSave(added),
    onSuccess: (_saved, { another }) => {
      toast.success("Specification saved.")
      if (another && attributes.length + 1 < MAX_SPECIFICATIONS) onAddAnother()
      else onDone()
    },
  })
  const failure = problem ?? (save.error ? errorMessage(save.error) : null)

  function submit(another = false) {
    if (save.isPending) return
    const added = { name: name.trim(), value: value.trim() }
    const issue = attributeError([...attributes, added])
    if (issue) {
      setProblem(
        added.name && added.value
          ? "This product already has that specification."
          : "Enter both a name and a value."
      )
      return
    }
    setProblem(null)
    save.mutate({ added, another })
  }

  // Like every record field: Enter or leaving the row keeps it, Escape (or
  // leaving it blank) drops it without closing the sheet around it.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === "Enter") {
      event.preventDefault()
      submit(true)
      return
    }
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    if (!save.isPending) onDone()
  }

  function onBlur(event: FocusEvent<HTMLElement>) {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (save.isPending) return
    if (!name.trim() && !value.trim()) onDone()
    else submit()
  }

  return (
    <RecordOpenRow
      label="New specification"
      htmlFor={nameId}
      invalid={Boolean(failure)}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <Input
          id={nameId}
          aria-label="Specification name"
          placeholder="Material"
          dir="auto"
          maxLength={200}
          value={name}
          readOnly={save.isPending}
          autoFocus
          aria-invalid={failure ? true : undefined}
          onChange={(event) => {
            setName(event.target.value)
            setProblem(null)
          }}
        />
        <Input
          aria-label="Specification value"
          placeholder="Aluminium"
          dir="auto"
          maxLength={200}
          value={value}
          readOnly={save.isPending}
          aria-invalid={failure ? true : undefined}
          onChange={(event) => {
            setValue(event.target.value)
            setProblem(null)
          }}
        />
      </div>
      {failure ? (
        <FieldError>{failure}</FieldError>
      ) : save.isPending ? (
        <p role="status" className="text-xs text-muted-foreground">
          Saving…
        </p>
      ) : null}
    </RecordOpenRow>
  )
}
