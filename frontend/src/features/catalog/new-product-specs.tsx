import { useRef, useState } from "react"

import { RecordFieldRow, RecordFieldSection } from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

import {
  MAX_SPECIFICATIONS,
  type NewProductSpecFields,
} from "./use-new-product-specs"

const MAX_NOTES = 2000

type SpecFields = NewProductSpecFields

/**
 * The Specifications section of a new product: closed until opened (or
 * while it holds a value or a problem), then one row per suggested name,
 * Add specification for any other, and Notes.
 */
export function NewProductSpecsSection({
  idPrefix,
  fields,
  problem,
  disabled,
}: {
  idPrefix: string
  fields: SpecFields
  /** Shown after a save was tried. */
  problem: string | null
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  // Add specification moves the cursor to the new row's name.
  const focusNewRow = useRef(false)
  const filled =
    fields.rowNames.some((name) => (fields.values[name] ?? "").trim()) ||
    fields.extras.length > 0 ||
    Boolean(fields.notes.trim())
  const rowCount = fields.rowNames.length + fields.extras.length
  // Rows that hold something stay in view, so nothing typed is hidden.
  const held = filled || Boolean(problem)
  return (
    <RecordFieldSection title="Specifications">
      <Collapsible open={open || held} onOpenChange={setOpen}>
        {held ? null : (
          <CollapsibleTrigger
            render={
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={disabled}
              />
            }
          >
            {open ? "Hide specifications" : "Add specifications"}
          </CollapsibleTrigger>
        )}
        <CollapsibleContent className="mt-3">
          <div className="flex min-w-0 flex-col gap-4">
            {fields.rowNames.map((name, index) => {
              const id = `${idPrefix}-spec-${index}`
              return (
                <RecordFieldRow key={name} label={name} htmlFor={id}>
                  <Input
                    id={id}
                    value={fields.values[name] ?? ""}
                    autoComplete="off"
                    dir="auto"
                    maxLength={200}
                    disabled={disabled}
                    onChange={(event) =>
                      fields.setValue(name, event.target.value)
                    }
                  />
                </RecordFieldRow>
              )
            })}
            {fields.extras.map((extra, index) => {
              const id = `${idPrefix}-extra-${extra.id}`
              return (
                <div
                  key={extra.id}
                  role="group"
                  aria-label={`Added specification ${index + 1}`}
                  className="flex min-w-0 flex-col gap-2"
                >
                  <FieldLabel htmlFor={id}>Other specification</FieldLabel>
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                    <Input
                      id={id}
                      ref={(element) => {
                        if (!element || !focusNewRow.current) return
                        if (index !== fields.extras.length - 1) return
                        focusNewRow.current = false
                        element.focus()
                      }}
                      aria-label="Specification name"
                      placeholder="Material"
                      value={extra.name}
                      autoComplete="off"
                      dir="auto"
                      maxLength={200}
                      disabled={disabled}
                      onChange={(event) =>
                        fields.updateExtra(extra.id, {
                          name: event.target.value,
                        })
                      }
                    />
                    <Input
                      aria-label="Specification value"
                      placeholder="Aluminium"
                      value={extra.value}
                      autoComplete="off"
                      dir="auto"
                      maxLength={200}
                      disabled={disabled}
                      onChange={(event) =>
                        fields.updateExtra(extra.id, {
                          value: event.target.value,
                        })
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      aria-label={`Remove added specification ${index + 1}`}
                      onClick={() => fields.removeExtra(extra.id)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              )
            })}
            {rowCount < MAX_SPECIFICATIONS ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={disabled}
                onClick={() => {
                  focusNewRow.current = true
                  fields.addExtra()
                }}
              >
                Add specification
              </Button>
            ) : null}
            <RecordFieldRow label="Notes" htmlFor={`${idPrefix}-notes`}>
              <Textarea
                id={`${idPrefix}-notes`}
                value={fields.notes}
                dir="auto"
                maxLength={MAX_NOTES}
                disabled={disabled}
                onChange={(event) => fields.setNotes(event.target.value)}
              />
            </RecordFieldRow>
            {problem ? <FieldError>{problem}</FieldError> : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </RecordFieldSection>
  )
}
