import { HugeiconsIcon } from "@hugeicons/react"
import { SparklesIcon, Store01Icon } from "@hugeicons/core-free-icons"
import type { ReactNode } from "react"

import { IconTile } from "@/components/icon-tile"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"

/** The small icon of a shop or plan in a list. */
export function AiTile({ kind }: { kind: "shop" | "plan" }) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={kind === "shop" ? Store01Icon : SparklesIcon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/** One typed field of an AI sheet, with its unit, hint and error. */
export function AiTextField({
  id,
  label,
  value,
  onChange,
  locked,
  problem,
  hint,
  unit,
  placeholder,
  inputMode,
  autoFocus,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  locked: boolean
  problem?: string | null
  hint?: ReactNode
  /** Stands before the value, such as "QAR". */
  unit?: string
  placeholder?: string
  inputMode?: "numeric" | "decimal"
  autoFocus?: boolean
}) {
  const described = [
    hint ? `${id}-hint` : null,
    problem ? `${id}-error` : null,
  ].filter(Boolean)
  return (
    <Field data-invalid={problem ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        {unit ? (
          <InputGroupAddon>
            <InputGroupText>{unit}</InputGroupText>
          </InputGroupAddon>
        ) : null}
        <InputGroupInput
          id={id}
          autoFocus={autoFocus}
          autoComplete="off"
          inputMode={inputMode}
          placeholder={placeholder}
          value={value}
          readOnly={locked}
          aria-invalid={problem ? true : undefined}
          aria-describedby={described.join(" ") || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </InputGroup>
      {hint ? (
        <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
      ) : null}
      <FieldError id={`${id}-error`}>{problem}</FieldError>
    </Field>
  )
}
