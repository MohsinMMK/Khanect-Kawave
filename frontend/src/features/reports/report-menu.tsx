import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { OperationalReportKind } from "@/lib/types"

import { reportView, type ReportKindDefinition } from "./report-model"

/**
 * Which report is open, in the title band beside the title: the report's
 * mark and name, opening the reports this person may see. Each report keeps
 * its own saved views, so choosing one swaps the whole database.
 */
export function ReportMenu({
  kind,
  reports,
  onChoose,
}: {
  kind: OperationalReportKind
  reports: readonly ReportKindDefinition[]
  onChoose: (kind: OperationalReportKind) => void
}) {
  const open = reportView(kind)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="fit-label"
            aria-label={`Report: ${open.label}`}
          />
        }
      >
        <HugeiconsIcon icon={open.icon} aria-hidden="true" />
        <span aria-hidden="true" className="max-w-36 truncate">
          {open.label}
        </span>
        <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" width="auto" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Report</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={kind}
            onValueChange={(next: OperationalReportKind) => onChoose(next)}
          >
            {reports.map((report) => (
              <DropdownMenuRadioItem key={report.value} value={report.value}>
                <HugeiconsIcon icon={report.icon} aria-hidden="true" />
                <span className="truncate">{report.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
