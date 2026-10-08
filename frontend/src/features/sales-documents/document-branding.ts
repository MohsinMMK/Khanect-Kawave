import { businessLogoAssetUrl, businessLogoUrl } from "@/lib/api"
import type { RenderIssuerPresentation, ShopSettings } from "@/lib/types"

/**
 * Business presentation drawn on customer paper: logo, payment details,
 * return policy and footer line. Issued documents use what was frozen at
 * issue; drafts preview the current Invoices & quotes settings.
 */
export type PaperPresentation = {
  /** Same-origin image URL (staff cookie or object URL). */
  logoSrc?: string
  paymentDetails?: string
  returnPolicy?: string
  footerText?: string
}

function text(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function compact(presentation: PaperPresentation): PaperPresentation | null {
  const entries = Object.entries(presentation).filter(
    ([, value]) => value !== undefined
  )
  return entries.length
    ? (Object.fromEntries(entries) as PaperPresentation)
    : null
}

/** Current settings, for draft previews only (never for issued documents). */
export function currentPaperPresentation(
  settings: ShopSettings | undefined
): PaperPresentation | null {
  if (!settings) return null
  return compact({
    logoSrc: settings.logo
      ? `${businessLogoUrl()}?v=${encodeURIComponent(settings.logo.sha256)}`
      : undefined,
    paymentDetails: text(settings.payment_details_text),
    returnPolicy: text(settings.return_policy_text),
    footerText: text(settings.receipt_footer_text),
  })
}

/**
 * Presentation frozen in an issued invoice or quote revision. By default the
 * frozen logo loads from the staff asset URL; the anonymous customer page
 * passes its own object URL instead (or null while it is unavailable).
 */
export function frozenPaperPresentation(
  frozen: RenderIssuerPresentation | null | undefined,
  logoSrc?: string | null
): PaperPresentation | null {
  if (!frozen) return null
  const staffLogo = frozen.logo
    ? businessLogoAssetUrl(frozen.logo.asset_id)
    : undefined
  return compact({
    logoSrc: frozen.logo
      ? logoSrc === undefined
        ? staffLogo
        : (logoSrc ?? undefined)
      : undefined,
    paymentDetails: text(frozen.payment_details),
    returnPolicy: text(frozen.return_policy),
    footerText: text(frozen.footer_text),
  })
}
