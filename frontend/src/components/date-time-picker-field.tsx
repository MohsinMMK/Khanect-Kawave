import {
  Calendar03Icon,
  Cancel01Icon,
  Clock01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { formatDateOnly, parseDateOnly } from "@/lib/date-only"
import { formatBusinessDate, formatTimeInZone } from "@/lib/shop-time"
import { cn } from "cn"

/** `YYYY-MM-DDTHH:mm`, the shop wall-clock string a `datetime-local` input holds. */
const WALL_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/
const TIME_PATTERN = /^\d{2}:\d{2}$/

function splitWall(value: string): { date: string; time: string } | null {
  const match = WALL_PATTERN.exec(value)
  if (!match || !parseDateOnly(match[1])) return null
  return { date: match[1], time: match[2] }
}

/**
 * A date and a time in one field: the same calendar popover as
 * `DatePickerField` with a time input under it (coss's calendar-with-time
 * pattern). The value is the wall-clock string `YYYY-MM-DDTHH:mm` (or empty)
 * that a `datetime-local` input holds; it carries no time zone, so the form
 * that owns it still converts it with the shop's zone exactly as before.
 */
export function DateTimePickerField({
  id,
  label,
  value,
  onChange,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  className,
  placeholder = "Choose a date and time",
  clearable = true,
  disabled = false,
  labelHidden = false,
  externalLabel = false,
  defaultTime = "12:00",
  timeLabel,
  clearLabel = "Clear date and time",
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  "aria-describedby"?: string
  "aria-invalid"?: boolean
  className?: string
  /** Trigger text while nothing is chosen. */
  placeholder?: string
  /** Offers Clear in the popover (default true). */
  clearable?: boolean
  disabled?: boolean
  /** Keeps the label for screen readers only, beside a visible row label. */
  labelHidden?: boolean
  /**
   * A visible label elsewhere (a record row's) already points at `id`, so the
   * field renders no label of its own and carries `label` as its name.
   */
  externalLabel?: boolean
  /** The time a newly chosen date starts with, as HH:mm. */
  defaultTime?: string
  /** Names the time box; defaults to `label` plus "time". */
  timeLabel?: string
  clearLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [pendingTime, setPendingTime] = useState(defaultTime)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const parts = useMemo(() => splitWall(value), [value])
  const selectedDate = useMemo(
    () => (parts ? parseDateOnly(parts.date) : undefined),
    [parts]
  )
  const time = parts?.time ?? pendingTime
  const formatted = useMemo(() => {
    if (!parts || !selectedDate) return placeholder
    // The wall clock read as UTC and shown in UTC, so neither the browser's
    // zone nor its locale moves it; the person's date and clock formats
    // (Settings › Profile) apply, as on every other shop date.
    const [year, month, day] = parts.date.split("-").map(Number)
    const [hours, minutes] = parts.time.split(":").map(Number)
    const wall = new Date(Date.UTC(year, month - 1, day, hours, minutes))
    return `${formatBusinessDate(parts.date, placeholder)}, ${formatTimeInZone(wall, "UTC")}`
  }, [parts, placeholder, selectedDate])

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
            className={cn(!parts && "text-muted-foreground")}
          />
          <span
            className={cn(
              "truncate font-normal",
              !parts && "text-muted-foreground"
            )}
          >
            {formatted}
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} variant="calendar">
          <Calendar
            mode="single"
            selected={selectedDate}
            defaultMonth={selectedDate}
            onSelect={(date) => {
              if (!date) return
              onChange(`${formatDateOnly(date)}T${time}`)
            }}
            timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
          />
          <div className="border-t p-2">
            <InputGroup>
              <InputGroupInput
                type="time"
                aria-label={timeLabel ?? `${label} time`}
                value={time}
                onChange={(event) => {
                  const next = event.target.value
                  // A half-typed or emptied time is ignored; the field keeps
                  // the last whole one, so the value is always complete.
                  if (!TIME_PATTERN.test(next)) return
                  if (parts) onChange(`${parts.date}T${next}`)
                  else setPendingTime(next)
                }}
                className="*:[input]:[&::-webkit-calendar-picker-indicator]:hidden *:[input]:[&::-webkit-calendar-picker-indicator]:appearance-none"
              />
              <InputGroupAddon>
                <HugeiconsIcon icon={Clock01Icon} aria-hidden="true" />
              </InputGroupAddon>
            </InputGroup>
          </div>
          {parts && clearable ? (
            <div className="border-t p-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-center"
                onClick={() => {
                  setPendingTime(time)
                  onChange("")
                  setOpen(false)
                  requestAnimationFrame(() => triggerRef.current?.focus())
                }}
              >
                <HugeiconsIcon
                  icon={Cancel01Icon}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                {clearLabel}
              </Button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </Field>
  )
}
