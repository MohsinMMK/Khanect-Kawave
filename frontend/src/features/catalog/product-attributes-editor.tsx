import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId } from "react"

import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { CatalogAttribute } from "@/lib/types"

import { attributeError } from "./catalog-attribute-validation"

export function ProductAttributesEditor({
  value,
  onChange,
  suggestions = [],
}: {
  suggestions?: string[]
  value: CatalogAttribute[]
  onChange: (attributes: CatalogAttribute[]) => void
}) {
  const error = attributeError(value)
  const errorId = useId()
  const editorId = useId()
  const normalizedNames = value.map((attribute) =>
    attribute.name.trim().toLocaleLowerCase()
  )

  return (
    <FieldSet data-invalid={Boolean(error) || undefined}>
      <div className="flex items-center justify-between gap-3">
        <FieldLegend variant="label">Product attributes</FieldLegend>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={value.length >= 20}
          onClick={() => onChange([...value, { name: "", value: "" }])}
        >
          <HugeiconsIcon
            icon={Add01Icon}
            data-icon="inline-start"
            aria-hidden="true"
          />
          Add attribute
        </Button>
      </div>
      <FieldDescription>
        Shared details such as material or connector. Put changing color and
        capacity on sellable options.
      </FieldDescription>
      {suggestions.some(
        (name) => !normalizedNames.includes(name.toLowerCase())
      ) ? (
        <div className="flex flex-wrap gap-1">
          {suggestions
            .filter((name) => !normalizedNames.includes(name.toLowerCase()))
            .map((name) => (
              <Button
                key={name}
                type="button"
                variant="outline"
                size="sm"
                disabled={value.length >= 20}
                onClick={() => onChange([...value, { name, value: "" }])}
              >
                Add {name.toLowerCase()}
              </Button>
            ))}
        </div>
      ) : null}
      {value.length > 0 ? (
        <div className="flex flex-col gap-3">
          {value.map((attribute, index) => (
            <div
              key={index}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
            >
              <Field className="col-span-2 sm:col-span-1">
                <label
                  className="text-sm font-medium"
                  htmlFor={`${editorId}-${index}-name`}
                >
                  Name {index + 1}
                </label>
                <Input
                  id={`${editorId}-${index}-name`}
                  value={attribute.name}
                  maxLength={200}
                  placeholder="Material"
                  aria-invalid={
                    !attribute.name.trim() ||
                    normalizedNames.filter(
                      (name) => name === normalizedNames[index]
                    ).length > 1
                  }
                  aria-describedby={error ? errorId : undefined}
                  onChange={(event) =>
                    onChange(
                      value.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, name: event.target.value }
                          : item
                      )
                    )
                  }
                />
              </Field>
              <Field>
                <label
                  className="text-sm font-medium"
                  htmlFor={`${editorId}-${index}-value`}
                >
                  Value {index + 1}
                </label>
                <Input
                  id={`${editorId}-${index}-value`}
                  value={attribute.value}
                  maxLength={200}
                  placeholder="Aluminium"
                  aria-invalid={!attribute.value.trim()}
                  aria-describedby={error ? errorId : undefined}
                  onChange={(event) =>
                    onChange(
                      value.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, value: event.target.value }
                          : item
                      )
                    )
                  }
                />
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove attribute ${index + 1}`}
                onClick={() =>
                  onChange(value.filter((_, itemIndex) => itemIndex !== index))
                }
              >
                <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </FieldSet>
  )
}
