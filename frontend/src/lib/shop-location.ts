/// Where the signed-in shop is (`docs/policies.md`, Shop location): its
/// country, IANA time zone and book currency at that currency's minor units.
/// The session sets it from `GET /api/auth/me` `current_business.location`
/// before subscribers re-render, so the shared money and date helpers read it
/// without each caller passing it. Until a session is known, and for a value
/// the browser cannot use, it is the Qatar default every existing shop has.
/// A customer link page has no session; while it is open, the location its
/// response carries wins over the session's (`setCustomerLinkLocation`).

export type ShopLocation = {
  /** ISO 3166-1 alpha-2, such as "QA". */
  country_code: string
  /** IANA zone, such as "Asia/Qatar". */
  time_zone: string
  /** ISO 4217, such as "QAR". */
  base_currency: string
  /** The currency's minor units: 0 (JPY), 2 (QAR) or 3 (KWD). */
  money_scale: number
}

export const DEFAULT_SHOP_LOCATION: Readonly<ShopLocation> = Object.freeze({
  country_code: "QA",
  time_zone: "Asia/Qatar",
  base_currency: "QAR",
  money_scale: 2,
})

let current: Readonly<ShopLocation> = DEFAULT_SHOP_LOCATION
let customerLink: Readonly<ShopLocation> | null = null

function knownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

function usable(next: ShopLocation): boolean {
  return (
    /^[A-Z]{2}$/.test(next.country_code) &&
    /^[A-Z]{3}$/.test(next.base_currency) &&
    Number.isInteger(next.money_scale) &&
    next.money_scale >= 0 &&
    next.money_scale <= 3 &&
    knownTimeZone(next.time_zone)
  )
}

/** Set by the session runtime whenever the signed-in shop changes. */
export function setShopLocation(next: ShopLocation | null | undefined): void {
  if (!next || !usable(next)) {
    current = DEFAULT_SHOP_LOCATION
    return
  }
  if (
    next.country_code === current.country_code &&
    next.time_zone === current.time_zone &&
    next.base_currency === current.base_currency &&
    next.money_scale === current.money_scale
  )
    return
  current = Object.freeze({
    country_code: next.country_code,
    time_zone: next.time_zone,
    base_currency: next.base_currency,
    money_scale: next.money_scale,
  })
}

/**
 * Set by a customer invoice or quote page from its response, and cleared
 * (null) when the page closes, so a signed-in visitor's own shop never
 * colours the customer's amounts and dates. A value the browser cannot use
 * shows the session's location instead.
 */
export function setCustomerLinkLocation(
  next: ShopLocation | null | undefined
): void {
  customerLink =
    next && usable(next)
      ? Object.freeze({
          country_code: next.country_code,
          time_zone: next.time_zone,
          base_currency: next.base_currency,
          money_scale: next.money_scale,
        })
      : null
}

export function shopLocation(): Readonly<ShopLocation> {
  return customerLink ?? current
}

export const shopTimeZone = (): string => shopLocation().time_zone
export const shopCurrency = (): string => shopLocation().base_currency
export const shopMoneyScale = (): number => shopLocation().money_scale
