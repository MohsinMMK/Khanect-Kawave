import type { Translate } from "@/lib/i18n/i18n"
import type { ShopSettings } from "@/lib/types"

type TaxState = Pick<
  ShopSettings,
  "tax_applied" | "tax_configured" | "tax_status"
>

/**
 * One wording for the shop's tax state on Home and in Settings. A configured
 * shop shows its own tax note; the server's `not_configured` marker never
 * reaches the screen.
 */
export function taxStatusLabel(settings: TaxState, t: Translate): string {
  if (settings.tax_applied) return t("settings.taxStatus.applied")
  const note = settings.tax_status.trim()
  if (!settings.tax_configured || note === "" || note === "not_configured")
    return t("settings.taxStatus.notSetUp")
  const readable = note.replaceAll("_", " ")
  return readable.charAt(0).toUpperCase() + readable.slice(1)
}
