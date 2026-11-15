import {
  useMemo,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react"

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  composePhone,
  phoneCountries,
  phoneCountryFor,
  splitPhone,
} from "@/lib/phone-number"

/** The picker's value for a number whose code is typed into the number. */
const OTHER_DIAL = "other"

/**
 * One field for a mobile number: the country code (the shop country's
 * unless the number says otherwise) as a compact picker at the start, then the local
 * number. The picker is coss's Select in the field's start addon, showing
 * the code and listing every country by ISO code, since several share a
 * code (+1, +7, +44). `onChange` gets the whole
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
  const countries = useMemo(() => phoneCountries(), [])
  /** The picked country's ISO code, or "other" when the code is typed in. */
  const [country, setCountry] = useState(
    () => phoneCountryFor(start.dial)?.code ?? OTHER_DIAL
  )
  const [national, setNational] = useState(start.national)
  const dial = countries.find((item) => item.code === country)?.dial ?? ""
  /** What the closed picker shows: the code, or "Code" when it is typed in. */
  const items = useMemo(
    () => [
      ...countries.map((item) => ({
        value: item.code,
        label: `+${item.dial}`,
      })),
      { value: OTHER_DIAL, label: "Code" },
    ],
    [countries]
  )

  return (
    <InputGroup
      data-disabled={disabled ? true : undefined}
      onKeyDown={(event) => {
        // The picker's list sits in a portal; its keys are not the field's.
        if (event.currentTarget.contains(event.target as Node)) {
          onKeyDown?.(event)
        }
      }}
    >
      <InputGroupAddon>
        <Select
          items={items}
          value={country}
          disabled={disabled}
          onValueChange={(next) => {
            if (next === null) return
            setCountry(next)
            const nextDial =
              countries.find((item) => item.code === next)?.dial ?? ""
            onChange(composePhone(nextDial, national))
          }}
        >
          <SelectTrigger
            data-slot="input-group-control"
            aria-label="Country code"
            size="inline"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {countries.map((item) => (
              <SelectItem key={item.code} value={item.code}>
                {item.name} +{item.dial}
              </SelectItem>
            ))}
            <SelectItem value={OTHER_DIAL}>Other (type the code)</SelectItem>
          </SelectPopup>
        </Select>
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
