"use client"

import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  UnfoldMoreIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { DayPicker, type DayButton } from "react-day-picker"
import * as React from "react"
import { useWeekStartsOn } from "@/lib/appearance-context"
import { cn } from "@/lib/utils"

const buttonClassNames =
  "relative flex size-(--cell-size) text-base md:text-sm items-center justify-center rounded-lg text-foreground not-in-data-selected:hover:bg-accent disabled:pointer-events-none disabled:opacity-64 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4.5 md:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0"

function CalendarDayButton({
  day,
  modifiers,
  ...props
}: React.ComponentProps<typeof DayButton>): React.ReactElement {
  const buttonRef = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    if (modifiers.focused) buttonRef.current?.focus()
  }, [modifiers.focused])

  return <button data-day={day.isoDate} ref={buttonRef} {...props} />
}

// Defined once at module level so the picker keeps its icons mounted when a
// parent updates in the middle of a click. The arrows turn over in
// right-to-left text.
function CalendarChevron({
  className,
  orientation,
}: {
  className?: string
  orientation?: "left" | "right" | "up" | "down"
}): React.ReactElement {
  if (orientation === "left" || orientation === "right") {
    return (
      <HugeiconsIcon
        aria-hidden="true"
        className={cn(className, "rtl:rotate-180")}
        icon={orientation === "left" ? ArrowLeft01Icon : ArrowRight01Icon}
        strokeWidth={2}
      />
    )
  }

  return (
    <HugeiconsIcon
      aria-hidden="true"
      className={className}
      icon={UnfoldMoreIcon}
      strokeWidth={2}
    />
  )
}

const defaultComponents = {
  Chevron: CalendarChevron,
  DayButton: CalendarDayButton,
}

export function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  components: userComponents,
  formatters,
  mode = "single",
  weekStartsOn,
  ...props
}: React.ComponentProps<typeof DayPicker>): React.ReactElement {
  // Settings › Profile › Preferences › Start of week.
  const preferredWeekStart = useWeekStartsOn()
  const defaultClassNames = {
    button_next: buttonClassNames,
    button_previous: buttonClassNames,
    caption_label:
      "text-base md:text-sm font-medium flex items-center gap-2 h-full",
    day: "size-(--cell-size) text-sm py-px",
    day_button: cn(
      buttonClassNames,
      "outline-none focus-visible:z-1 focus-visible:ring-[3px] focus-visible:ring-ring/50 in-data-outside:text-muted-foreground/72 in-data-selected:bg-primary in-data-selected:text-primary-foreground in-data-selected:in-data-outside:text-primary-foreground in-data-disabled:pointer-events-none in-data-disabled:text-muted-foreground/72 in-data-disabled:line-through in-[.range-end:not(.range-start)]:rounded-s-none in-[.range-middle]:rounded-none in-[.range-middle]:in-data-selected:bg-accent in-[.range-middle]:in-data-selected:text-foreground in-[.range-start:not(.range-end)]:rounded-e-none in-[[data-selected]:not(.range-middle)]:transition-[border-radius,box-shadow]"
    ),
    dropdown: "absolute bg-popover inset-0 opacity-0",
    dropdown_root:
      "relative has-focus:border-ring has-focus:ring-ring/50 has-focus:ring-[3px] border border-input shadow-xs/5 rounded-lg px-[calc(--spacing(3)-1px)] h-11 md:h-8 [&_svg:not([class*='opacity-'])]:opacity-80 [&_svg:not([class*='size-'])]:size-4.5 md:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:-me-1",
    dropdowns:
      "w-full flex items-center text-base md:text-sm justify-center h-(--cell-size) gap-1.5 *:[span]:font-medium",
    hidden: "invisible",
    month: "w-full",
    month_caption:
      "relative mx-(--cell-size) px-1 mb-1 flex h-(--cell-size) items-center justify-center z-2",
    months: "relative flex flex-col sm:flex-row gap-2",
    nav: "absolute top-0 flex w-full justify-between z-1",
    outside:
      "text-muted-foreground data-selected:bg-accent/50 data-selected:text-muted-foreground",
    range_end: "range-end",
    range_middle: "range-middle",
    range_start: "range-start",
    today:
      "*:after:pointer-events-none *:after:absolute *:after:bottom-1 *:after:start-1/2 *:after:z-1 *:after:size-[3px] *:after:-translate-x-1/2 *:after:rounded-full *:after:bg-primary [&[data-selected]:not(.range-middle)>*]:after:bg-background [&[data-disabled]>*]:after:bg-foreground/30 rtl:*:after:translate-x-1/2",
    week_number:
      "size-(--cell-size) p-0 text-xs font-medium text-muted-foreground/72",
    weekday:
      "size-(--cell-size) p-0 text-xs font-medium text-muted-foreground/72",
  }
  const mergedClassNames: typeof defaultClassNames = Object.keys(
    defaultClassNames
  ).reduce(
    (acc, key) => {
      const userClass = classNames?.[key as keyof typeof classNames]
      const baseClass = defaultClassNames[key as keyof typeof defaultClassNames]

      acc[key as keyof typeof defaultClassNames] = userClass
        ? cn(baseClass, userClass)
        : baseClass

      return acc
    },
    { ...defaultClassNames } as typeof defaultClassNames
  )

  const dayPickerProps = {
    className: cn(
      "w-fit [--cell-size:--spacing(10)] md:[--cell-size:--spacing(9)]",
      className
    ),
    classNames: mergedClassNames,
    components: { ...defaultComponents, ...userComponents },
    "data-slot": "calendar",
    formatters: {
      formatMonthDropdown: (month: Date) =>
        month.toLocaleString(undefined, { month: "short" }),
      ...formatters,
    },
    mode,
    showOutsideDays,
    weekStartsOn: weekStartsOn ?? preferredWeekStart,
    ...props,
  }

  return (
    <DayPicker
      {...(dayPickerProps as React.ComponentProps<typeof DayPicker>)}
    />
  )
}
