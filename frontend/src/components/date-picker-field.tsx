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
import { cn } from "cn"

export function DatePickerField({
  id,
  label,
  value,
  onChange,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  className,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  "aria-describedby"?: string
  "aria-invalid"?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selectedDate = useMemo(() => parseDateOnly(value), [value])
  const formattedDate = selectedDate
    ? new Intl.DateTimeFormat(undefined, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(selectedDate)
    : "Any date"
  const closePicker = () => {
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <Field className={cn("min-w-0", className)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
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
              aria-describedby={ariaDescribedBy}
              aria-invalid={ariaInvalid}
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
            defaultMonth={selectedDate}
            onSelect={(date) => {
              if (!date) return
              onChange(formatDateOnly(date))
              closePicker()
            }}
            timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
          />
          {selectedDate ? (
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
