import { useId } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Calendar03Icon } from "@hugeicons/core-free-icons"

import { FilterDateRange, FilterSection } from "@/components/filter-fields"
import { DatabaseBarButton } from "@/components/ui/database"
import { FieldGroup } from "@/components/ui/field"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

import {
  REPORT_PERIODS,
  type ReportDates,
  type ReportPeriod,
  type ReportPeriodPreset,
} from "./report-period"

/**
 * The report's date range, a labelled control at the end of the view band:
 * a calendar mark and the period's name (the name drops on phones). It opens
 * the presets, which stay relative to the day the link is opened, and the
 * exact From and To dates, which replace a preset. The range lives in the
 * URL, not in a saved view, so a shared link keeps it.
 */
export function ReportPeriodMenu({
  period,
  label,
  dates,
  onChoosePreset,
  onChooseDates,
}: {
  period: ReportPeriod
  label: string
  dates: ReportDates
  onChoosePreset: (preset: ReportPeriodPreset) => void
  onChooseDates: (dates: ReportDates) => void
}) {
  const presetLabelId = useId()
  return (
    <Popover>
      <PopoverTrigger
        render={
          <DatabaseBarButton
            size="sm"
            active={period !== "all"}
            aria-label={`Period: ${label}`}
          />
        }
      >
        <HugeiconsIcon icon={Calendar03Icon} aria-hidden="true" />
        <span aria-hidden="true" className="max-sm:hidden">
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverHeader>
          <PopoverTitle>Period</PopoverTitle>
        </PopoverHeader>
        <FieldGroup>
          <FilterSection
            icon={Calendar03Icon}
            label="Range"
            labelId={presetLabelId}
          >
            <ToggleGroup
              aria-labelledby={presetLabelId}
              variant="choice-chip"
              size="choice-chip"
              value={period === "custom" ? [] : [period]}
              onValueChange={(next: string[]) => {
                // Pressing the chosen chip again keeps it.
                const chosen = REPORT_PERIODS.find(
                  (item) => item.value === next[0]
                )
                if (chosen) onChoosePreset(chosen.value)
              }}
            >
              {REPORT_PERIODS.map((item) => (
                <ToggleGroupItem key={item.value} value={item.value}>
                  {item.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </FilterSection>
          <FilterDateRange
            idPrefix="report"
            label="Exact dates"
            from={dates.from || undefined}
            to={dates.to || undefined}
            onChange={(patch) => onChooseDates({ ...dates, ...patch })}
          />
        </FieldGroup>
      </PopoverContent>
    </Popover>
  )
}
