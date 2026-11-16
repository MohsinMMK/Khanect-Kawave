import { Calendar03Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { formatDateOnly, parseDateOnly } from "@/lib/date-only"
import { formatBusinessDate } from "@/lib/shop-time"
import { cn } from "cn"

/** The month picker's reach when a field sets no limit of its own. */
function yearsFrom(years: number) {
  return new Date(new Date().getFullYear() + years, 0, 1)
}

export function DatePickerField({
  id,
  label,
  value,
  onChange,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  className,
  placeholder = "Any date",
  clearable = true,
  minDate,
  maxDate,
  today,
  disabled = false,
  labelHidden = false,
  externalLabel = false,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  "aria-describedby"?: string
  "aria-invalid"?: boolean
  className?: string
  /** Trigger text while no date is chosen. */
  placeholder?: string
  /** Offers Clear date in the calendar (default true). */
  clearable?: boolean
  /** Earliest and latest choosable YYYY-MM-DD dates; the calendar opens on the earliest when empty. */
  minDate?: string
  maxDate?: string
  /** The shop's today as YYYY-MM-DD, for the calendar's today dot; the device's otherwise. */
  today?: string
  disabled?: boolean
  /** Keeps the label for screen readers only, beside a visible row label. */
  labelHidden?: boolean
  /**
   * A visible label elsewhere (a record row's) already points at `id`, so the
   * field renders no label of its own and carries `label` as its name.
   */
  externalLabel?: boolean
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selectedDate = useMemo(() => parseDateOnly(value), [value])
  const earliest = useMemo(
    () => (minDate ? parseDateOnly(minDate) : undefined),
    [minDate]
  )
  const latest = useMemo(
    () => (maxDate ? parseDateOnly(maxDate) : undefined),
    [maxDate]
  )
  // The person's chosen date format (Settings › Profile), never the
  // browser's locale; a business date has no time zone to shift.
  const formattedDate = selectedDate
    ? formatBusinessDate(value, placeholder)
    : placeholder
  const closePicker = () => {
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <Field className={cn("min-w-0", className)}>
      {externalLabel ? null : (
        <FieldLabel
          htmlFor={id}
          className={labelHidden ? "sr-only" : undefined}
        >
          {label}
        </FieldLabel>
      )}
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (!nextOpen) {
            requestAnimationFrame(() => triggerRef.current?.focus())
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              id={id}
              ref={triggerRef}
              type="button"
              variant="outline"
              size="default"
              className="w-full justify-start text-start"
              aria-label={externalLabel ? label : undefined}
              aria-describedby={ariaDescribedBy}
              aria-invalid={ariaInvalid}
              disabled={disabled}
            />
          }
        >
          <HugeiconsIcon
            icon={Calendar03Icon}
            data-icon="inline-start"
            aria-hidden="true"
            className={cn(!selectedDate && "text-muted-foreground")}
          />
          <span
            className={cn(
              "truncate font-normal",
              !selectedDate && "text-muted-foreground"
            )}
          >
            {formattedDate}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} variant="calendar">
          <Calendar
            mode="single"
            selected={selectedDate}
            captionLayout="dropdown"
            startMonth={earliest ?? yearsFrom(-20)}
            endMonth={latest ?? yearsFrom(10)}
            defaultMonth={selectedDate ?? earliest}
            today={today ? parseDateOnly(today) : undefined}
            disabled={[
              ...(earliest ? [{ before: earliest }] : []),
              ...(latest ? [{ after: latest }] : []),
            ]}
            onSelect={(date) => {
              if (!date) return
              onChange(formatDateOnly(date))
              closePicker()
            }}
            timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
          />
          {selectedDate && clearable ? (
            <div className="border-t p-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-center"
                onClick={() => {
                  onChange("")
                  closePicker()
                }}
              >
                <HugeiconsIcon
                  icon={Cancel01Icon}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                Clear date
              </Button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </Field>
  )
}
