import type { RecordActivity, RecordFieldChange } from "@/lib/custom-properties"

/** "created this", "changed Tier", "changed phone and email". */
export function historyWords(entry: RecordActivity): string {
  const { action } = entry
  // A choice is kept by its id, so the property's name says enough.
  if (action === "custom_property.set_value")
    return `changed ${entry.property ?? "a property"}`
  if (action.endsWith(".create")) return "created this"
  if (action.endsWith(".archive")) return "archived this"
  if (action.endsWith(".restore") || action.endsWith(".reactivate"))
    return "restored this"
  const fields = fieldNames(entry.changes)
  return fields ? `changed ${fields}` : "changed this"
}

function fieldNames(changes: readonly RecordFieldChange[]): string {
  const names = changes.map((change) =>
    change.field
      .replace(/_/g, " ")
      .replace(
        /([a-z])([A-Z])/g,
        (_, a: string, b: string) => `${a} ${b.toLowerCase()}`
      )
  )
  if (names.length <= 1) return names[0] ?? ""
  if (names.length > 3) return `${names.slice(0, 2).join(", ")} and more`
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
}
