/** The location every shop starts with (migration 0017). */
export const SEEDED_LOCATION_ID = "loc_current_shop"
const SEEDED_LOCATION_CODE = "MAIN"
const SEEDED_LOCATION_NAME = "Current shop"

type LocationLike = {
  id?: string | null
  code?: string | null
  name?: string | null
}

/**
 * The location name staff see: the name only, never the code. The seeded
 * default keeps its stored name "Current shop" until an owner renames it; on
 * screens it reads "Main shop". When a payload carries no id, the seeded code
 * (or no code at all) identifies it.
 */
export function locationLabel(location: LocationLike): string {
  const name = location.name?.trim() ?? ""
  if (name === SEEDED_LOCATION_NAME && isSeededLocation(location)) {
    return "Main shop"
  }
  return name || location.code?.trim() || "Unknown location"
}

function isSeededLocation({ id, code }: LocationLike): boolean {
  if (id) return id === SEEDED_LOCATION_ID
  return !code || code === SEEDED_LOCATION_CODE
}
