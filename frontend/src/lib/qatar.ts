/// Qatar-facing time helpers. Policy requires Asia/Qatar at input and
/// display boundaries with UTC instants at persistence boundaries.
/// Asia/Qatar is fixed at UTC+03:00 with no daylight saving, so a
/// `datetime-local` wall time entered as Qatar time converts by applying
/// that offset explicitly instead of the browser's local timezone.
export const QATAR_OFFSET = "+03:00"
export const QATAR_ZONE = "Asia/Qatar"

export function qatarWallToUtc(wall: string): string {
  const value = wall.trim()
  if (value === "") {
    throw new Error("expiry is required")
  }
  const normalized = value.length === 16 ? `${value}:00` : value
  const instant = new Date(`${normalized}${QATAR_OFFSET}`)
  if (Number.isNaN(instant.getTime())) {
    throw new Error("expiry must be a valid date and time")
  }
  return instant.toISOString()
}

export function formatQatar(instant: string): string {
  return new Date(instant).toLocaleString("en-GB", {
    timeZone: QATAR_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  })
}
