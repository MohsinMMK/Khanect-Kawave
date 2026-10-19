import { useState, type ComponentProps, type KeyboardEvent } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { UnfoldMoreIcon } from "@hugeicons/core-free-icons"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { PHONE_COUNTRIES, composePhone, splitPhone } from "@/lib/phone-number"

/**
 * One field for a mobile number: the country code (Qatar +974 unless the
 * number says otherwise) as a compact picker at the start, then the local
 * number. The picker is a native select laid over the code it shows, so it
 * stays a plain, accessible list on every device. `onChange` gets the whole
 * number as saved ("+974 5555 1234", blank when the local part is blank).
 */
export function PhoneNumberInput({
  value,
  onChange,
  disabled,
  onKeyDown,
  ...inputProps
}: Omit<
  ComponentProps<"input">,
  "value" | "onChange" | "onKeyDown" | "type"
> & {
  value: string
  onChange: (value: string) => void
  /** Keys pressed in the picker or the number. */
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
}) {
  const [start] = useState(() => splitPhone(value))
  const [dial, setDial] = useState(start.dial)
  const [national, setNational] = useState(start.national)

  return (
    <InputGroup
      data-disabled={disabled ? true : undefined}
      onKeyDown={onKeyDown}
    >
      <InputGroupAddon>
        <span className="relative flex items-center gap-1 text-foreground">
          <span aria-hidden="true">{dial ? `+${dial}` : "Code"}</span>
          <HugeiconsIcon
            icon={UnfoldMoreIcon}
            aria-hidden="true"
            className="text-muted-foreground"
          />
          <select
            data-slot="input-group-control"
            aria-label="Country code"
            disabled={disabled}
            value={dial}
            className="absolute inset-0 cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
            // The addon focuses the number on click; the picker keeps focus.
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => {
              setDial(event.target.value)
              onChange(composePhone(event.target.value, national))
            }}
          >
            {PHONE_COUNTRIES.map((country) => (
              <option key={country.dial} value={country.dial}>
                {country.name} +{country.dial}
              </option>
            ))}
            <option value="">Other (type the code)</option>
          </select>
        </span>
      </InputGroupAddon>
      <InputGroupInput
        {...inputProps}
        type="tel"
        inputMode="tel"
        // Customer numbers, never the browser's saved number for the user.
        autoComplete="off"
        dir="ltr"
        disabled={disabled}
        value={national}
        onChange={(event) => {
          setNational(event.target.value)
          onChange(composePhone(dial, event.target.value))
        }}
      />
    </InputGroup>
  )
}
