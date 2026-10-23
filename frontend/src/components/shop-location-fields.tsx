import { useMemo } from "react"

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  COUNTRIES,
  countryByCode,
  countryMatches,
  currencyLabel,
  deviceZoneIn,
  zoneChoices,
} from "@/lib/countries"

export type CountryZone = { countryCode: string; timeZone: string | null }

const CODES = COUNTRIES.map((country) => country.code)

/**
 * Where the shop is (`docs/policies.md`, Shop location): a searchable list of
 * every country, the time zone only when the country has several, and the
 * currency the country sets. A new country takes its only zone, else this
 * device's zone when it is one of the country's, else none until chosen.
 */
export function ShopLocationFields({
  value,
  onChange,
  disabled = false,
  idPrefix,
}: {
  value: CountryZone
  onChange: (next: CountryZone) => void
  disabled?: boolean
  idPrefix: string
}) {
  const country = countryByCode(value.countryCode)
  const zones = useMemo(() => (country ? zoneChoices(country) : []), [country])

  function chooseCountry(code: string | null) {
    const next = countryByCode(code)
    if (!next || next.code === value.countryCode) return
    onChange({
      countryCode: next.code,
      timeZone: next.zones.length === 1 ? next.zones[0] : deviceZoneIn(next),
    })
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field data-disabled={disabled || undefined}>
          <FieldLabel htmlFor={`${idPrefix}-country`}>Country</FieldLabel>
          <Combobox<string>
            items={CODES}
            value={country?.code ?? null}
            onValueChange={chooseCountry}
            itemToStringLabel={(code) => countryByCode(code)?.name ?? code}
            filter={(code, search) => {
              const entry = countryByCode(code)
              return entry ? countryMatches(entry, search) : false
            }}
            disabled={disabled}
            autoHighlight
          >
            <ComboboxInput
              id={`${idPrefix}-country`}
              placeholder="Search countries"
              disabled={disabled}
              className="w-full"
              triggerLabel="Show countries"
            />
            <ComboboxContent>
              <ComboboxEmpty>No matching countries</ComboboxEmpty>
              <ComboboxList>
                {(code: string) => (
                  <ComboboxItem key={code} value={code}>
                    <span className="min-w-0 flex-1 truncate">
                      {countryByCode(code)?.name}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {countryByCode(code)?.currency}
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-currency`}>Currency</FieldLabel>
          <Input
            id={`${idPrefix}-currency`}
            value={country ? currencyLabel(country) : ""}
            readOnly
          />
        </Field>
      </div>
      {zones.length > 1 ? (
        <Field data-disabled={disabled || undefined}>
          <FieldLabel htmlFor={`${idPrefix}-time-zone`}>Time zone</FieldLabel>
          <Select
            value={value.timeZone}
            onValueChange={(zone) =>
              onChange({ countryCode: value.countryCode, timeZone: zone })
            }
            items={zones.map((choice) => ({
              value: choice.zone,
              label: choice.label,
            }))}
            disabled={disabled}
          >
            <SelectTrigger id={`${idPrefix}-time-zone`} className="w-full">
              <SelectValue placeholder="Choose a time zone" />
            </SelectTrigger>
            <SelectContent>
              {zones.map((choice) => (
                <SelectItem key={choice.zone} value={choice.zone}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : null}
    </>
  )
}
