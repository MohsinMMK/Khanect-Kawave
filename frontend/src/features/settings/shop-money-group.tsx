import { SquareLock02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { countryByCode } from "@/lib/countries"
import { useT } from "@/lib/i18n/i18n"
import type { ShopSettings } from "@/lib/types"

/**
 * General › Money: the shop's country and book currency, read only. Both are
 * set when the shop is made (the currency locks at the first posting), so
 * the row shows them with a lock instead of a control.
 */
export function ShopMoneyGroup({ settings }: { settings: ShopSettings }) {
  const t = useT()
  const country = countryByCode(settings.country_code)
  const value = [country?.name ?? settings.country_code, settings.base_currency]
    .filter(Boolean)
    .join(" · ")
  if (!value) return null
  return (
    <SettingsGroup title={t("settings.shop.money.title")}>
      <SettingsRow
        inline
        label={t("settings.shop.money.country")}
        description={t("settings.shop.money.countryHelp")}
      >
        <span className="flex items-center gap-2 text-sm">
          <HugeiconsIcon
            icon={SquareLock02Icon}
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
          />
          <span dir="auto">{value}</span>
        </span>
      </SettingsRow>
    </SettingsGroup>
  )
}
