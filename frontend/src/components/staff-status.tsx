import { Badge } from "@/components/ui/badge"
import { staffLabel } from "@/lib/staff-labels"
import { statusTone } from "@/lib/status-tones"

/** A status chip; a device's warning and loss statuses share the dot colours. */
export function StatusBadge({ value }: { value: string }) {
  const label = staffLabel(value)
  const tone = statusTone("device", value)
  const variant =
    tone === "destructive" || tone === "warning"
      ? tone
      : value === "sold" || value === "closed"
        ? "outline"
        : "secondary"
  return <Badge variant={variant}>{label}</Badge>
}
