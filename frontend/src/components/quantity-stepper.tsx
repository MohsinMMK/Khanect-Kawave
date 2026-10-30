import type { FocusEvent, KeyboardEvent } from "react"
import { MinusSignIcon, PlusSignIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { useT } from "@/lib/i18n/i18n"

/** Up to 4 decimals without trailing zeroes, as quantities are typed. */
function formatQuantity(value: number): string {
  return String(Number(value.toFixed(4)))
}

/** The quantity one step away, or null when it would reach zero or below. */
function stepQuantity(value: string, direction: 1 | -1): string | null {
  const current = Number(value.trim())
  const base = Number.isFinite(current) ? current : 0
  const next = base + direction
  return next > 0 ? formatQuantity(next) : null
}

/**
 * A quantity field with decrease and increase buttons on either side, and
 * the Up and Down arrow keys stepping by one. Typing stays free (measured
 * stock takes decimals); the caller validates and saves. Steps never go to
 * zero or below.
 */
export function QuantityStepper({
  id,
  label,
  value,
  onValueChange,
  onStep,
  onBlur,
  onKeyDown,
  readOnly,
  disabled,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: {
  id: string
  /** The item's name, for the field's and buttons' accessible names. */
  label: string
  value: string
  onValueChange: (value: string) => void
  /** Called with the new value after a button or arrow-key step. */
  onStep?: (value: string) => void
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  readOnly?: boolean
  disabled?: boolean
  "aria-invalid"?: boolean
  "aria-describedby"?: string
}) {
  const lower = stepQuantity(value, -1)
  const higher = stepQuantity(value, 1)
  const t = useT()

  function step(next: string | null) {
    if (next === null || readOnly || disabled) return
    onValueChange(next)
    onStep?.(next)
  }

  return (
    <InputGroup data-disabled={disabled || undefined}>
      <InputGroupAddon align="inline-start">
        <InputGroupButton
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("shell.quantity.decrease", { label })}
          disabled={disabled || readOnly || lower === null}
          onClick={() => step(lower)}
        >
          <HugeiconsIcon icon={MinusSignIcon} aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        aria-label={t("shell.quantity.field", { label })}
        className="text-center"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault()
            step(event.key === "ArrowUp" ? higher : lower)
            return
          }
          onKeyDown?.(event)
        }}
        readOnly={readOnly}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        inputMode="decimal"
        autoComplete="off"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("shell.quantity.increase", { label })}
          disabled={disabled || readOnly || higher === null}
          onClick={() => step(higher)}
        >
          <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}
