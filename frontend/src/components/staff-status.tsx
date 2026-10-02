import { Badge } from "@/components/ui/badge"
import { staffLabel } from "@/lib/staff-labels"

export function StatusBadge({ value }: { value: string }) {
  const label = staffLabel(value)
  const variant =
    value === "written_off"
      ? "destructive"
      : value === "return_hold" || value === "sold" || value === "closed"
        ? "outline"
        : "secondary"
  return (
    <Badge variant={variant}>
      {label}
      {label !== value ? (
        <span className="sr-only">{` (${value})`}</span>
      ) : null}
    </Badge>
  )
}
