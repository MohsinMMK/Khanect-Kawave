import type { MessageKey } from "@/lib/i18n/i18n"
import { parseStaffMoney } from "@/lib/money"
import type {
  BusinessProfile,
  RetailCapabilities,
  StarterOffer,
  StarterPart,
} from "@/lib/types"

/** The parts of the starter setup the owner turned off, for one shop type. */
export type StarterChoice = {
  type: BusinessProfile | null
  skipped: readonly StarterPart[]
  /** What a night costs, as the owner typed it. */
  roomPrice?: string
}

const NOTHING_SKIPPED: StarterChoice = { type: null, skipped: [] }

export const STARTER_LABELS: Record<StarterPart, MessageKey> = {
  sections: "settings.starter.sections",
  tables: "settings.starter.tables",
  options: "settings.starter.options",
  rooms: "settings.starter.rooms",
}

/** What a shop can start with: no tables or rooms where those are off. */
export function starterOffers(
  offers: readonly StarterOffer[] | undefined,
  features: RetailCapabilities
): StarterOffer[] {
  return (offers ?? []).filter(
    (offer) =>
      offer.part in STARTER_LABELS &&
      (offer.part !== "tables" || features.table_service) &&
      (offer.part !== "rooms" || features.rooms)
  )
}

/** Another shop type starts with everything on. */
export function skippedParts(
  choice: StarterChoice,
  type: BusinessProfile
): readonly StarterPart[] {
  return choice.type === type ? choice.skipped : []
}

/** What a night costs: null when nothing is typed, or it is not a price. */
export function roomPrice(choice: StarterChoice, scale?: number) {
  const price = parseStaffMoney(choice.roomPrice ?? "", scale)
  return price !== null && Number(price) > 0 ? price : null
}

export function keptParts(
  offers: readonly StarterOffer[] | undefined,
  features: RetailCapabilities,
  choice: StarterChoice,
  type: BusinessProfile
): StarterPart[] {
  const skipped = skippedParts(choice, type)
  return starterOffers(offers, features)
    .map((offer) => offer.part)
    .filter((part) => !skipped.includes(part))
}

/*
 * The server takes the choice only when setup finishes, two steps later, so
 * this browser tab keeps it until then: a refresh must not add what the
 * owner turned off.
 */
const storageKey = (businessId: string) => `kawave.starter.${businessId}`

export function readStarterChoice(businessId: string): StarterChoice {
  try {
    const saved: unknown = JSON.parse(
      window.sessionStorage.getItem(storageKey(businessId)) ?? "null"
    )
    if (typeof saved !== "object" || saved === null) return NOTHING_SKIPPED
    const { type, skipped, roomPrice } = saved as Partial<StarterChoice>
    return type && Array.isArray(skipped)
      ? {
          type,
          skipped: skipped.filter((part) => part in STARTER_LABELS),
          ...(typeof roomPrice === "string" ? { roomPrice } : {}),
        }
      : NOTHING_SKIPPED
  } catch {
    return NOTHING_SKIPPED
  }
}

export function saveStarterChoice(
  businessId: string,
  choice: StarterChoice | null
) {
  try {
    if (choice)
      window.sessionStorage.setItem(
        storageKey(businessId),
        JSON.stringify(choice)
      )
    else window.sessionStorage.removeItem(storageKey(businessId))
  } catch {
    // Storage can be unavailable (private window); the choice still holds
    // while the page stays open.
  }
}
