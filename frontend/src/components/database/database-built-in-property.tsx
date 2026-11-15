import { useState } from "react"

import { errorMessage } from "@/components/form-utils"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  BUILT_IN_TYPES,
  builtInType,
  checkBuiltInField,
  copyBuiltInField,
  type CustomPropertyType,
  type CustomRecordKind,
  type CustomTypeCheck,
} from "@/lib/custom-properties"
import { useIdempotencyKey } from "@/lib/idempotency"
import { toast } from "@/lib/toast"

import type { DatabaseEditStart } from "./database-model"
import { PROPERTY_TYPES } from "./database-property"
import { PanelHeader, PanelProblem, PanelRow } from "./database-property-panel"
import { PropertyTypePicker } from "./database-type-picker"

/*
 * Edit property and Change type for a built-in column (DESIGN.md
 * "Database views"), like a property the shop added itself. A built-in
 * field feeds documents, books and the register's own filters, so it never
 * changes type in place: Change type makes a property of the shop's own
 * holding each record's value converted, which takes the column's place in
 * every view. The field itself keeps working, hidden here.
 */

type Step =
  | { step: "main" }
  | { step: "type" }
  | { step: "confirm"; type: CustomPropertyType; check: CustomTypeCheck }

/** Where the panel opens: a type already chosen and checked, or the start. */
function firstStep(start?: DatabaseEditStart): Step {
  const type = builtInType(start?.type)
  if (type && start?.check)
    return {
      step: "confirm",
      type,
      check: { ...start.check, examples: [...start.check.examples] },
    }
  return { step: "main" }
}

export function BuiltInPropertyPanel({
  kind,
  field,
  name,
  current,
  noun,
  start,
  onClose,
  onBack,
  onCreated,
}: {
  kind: CustomRecordKind
  /** The server's name for the field, such as `group`. */
  field: string
  /** The column's name, which the new property takes. */
  name: string
  /** The type the column shows as now. */
  current?: CustomPropertyType
  /** What a record is, plural: "customers". */
  noun: string
  start?: DatabaseEditStart
  onClose: () => void
  onBack?: () => void
  /** The new property is saved: read the properties again and show it. */
  onCreated: (propertyId: string) => Promise<void> | void
}) {
  const [step, setStep] = useState<Step>(() => firstStep(start))
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const copyKey = useIdempotencyKey("custom-property-from-field")

  async function run(task: () => Promise<void>) {
    setPending(true)
    setProblem(null)
    try {
      await task()
    } catch (error) {
      setProblem(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  function choose(type: CustomPropertyType) {
    if (type === current) {
      setStep({ step: "main" })
      return
    }
    void run(async () => {
      const check = await checkBuiltInField({
        record_kind: kind,
        field,
        property_type: type,
      })
      setStep({ step: "confirm", type, check })
    })
  }

  function confirm(type: CustomPropertyType) {
    void run(async () => {
      const created = await copyBuiltInField({
        record_kind: kind,
        field,
        name,
        property_type: type,
        idempotency_key: copyKey.key,
      })
      copyKey.rotate()
      await onCreated(created.id)
      toast.success(`${created.name} is now ${PROPERTY_TYPES[type].label}.`)
      onClose()
    })
  }

  if (step.step === "type")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Type"
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        <PropertyTypePicker
          current={current}
          types={BUILT_IN_TYPES}
          disabled={pending}
          onChoose={choose}
        />
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  if (step.step === "confirm") {
    const { check, type } = step
    const label = PROPERTY_TYPES[type].label
    const kept = check.values - check.unfit
    return (
      <div className="flex flex-col">
        <PanelHeader
          title={`Change to ${label}`}
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        <div role="alert" className="grid gap-1 px-2 pb-2 text-sm">
          <p>
            <bdi>{name}</bdi> becomes your own {label} property, with{" "}
            {kept === 1 ? "1 value" : `${kept} values`} copied.
          </p>
          {check.unfit > 0 ? (
            <p className="font-medium text-destructive-foreground">
              {check.unfit} of {check.values}{" "}
              {check.values === 1 ? "value doesn't" : "values don't"} fit and
              will stay empty.
              {check.examples.length ? (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  Such as{" "}
                  {check.examples.map((example, index) => (
                    <span key={index}>
                      {index ? ", " : ""}
                      <bdi>{example}</bdi>
                    </span>
                  ))}
                  .
                </span>
              ) : null}
            </p>
          ) : null}
          <p className="text-muted-foreground">
            The original {name.toLowerCase()} stays on your {noun} and
            documents, hidden from this table.
          </p>
        </div>
        <div className="flex justify-end gap-2 px-1 pb-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => setStep({ step: "main" })}
          >
            Keep as is
          </Button>
          <Button
            type="button"
            variant={check.unfit > 0 ? "destructive" : "default"}
            size="sm"
            disabled={pending}
            onClick={() => confirm(type)}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Change type
          </Button>
        </div>
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )
  }

  const shown = current ? PROPERTY_TYPES[current] : undefined
  return (
    <div className="flex flex-col">
      <PanelHeader title="Edit property" onBack={onBack} onClose={onClose} />
      <PanelRow icon={shown?.icon} disabled value="Built in">
        <bdi>{name}</bdi>
      </PanelRow>
      <PanelRow
        icon={shown?.icon}
        step
        disabled={pending}
        value={shown?.label}
        onClick={() => setStep({ step: "type" })}
      >
        Type
      </PanelRow>
      {pending ? (
        <div className="flex justify-center p-2">
          <Spinner className="size-3.5" aria-label="Checking" />
        </div>
      ) : null}
      {problem ? <PanelProblem>{problem}</PanelProblem> : null}
    </div>
  )
}
