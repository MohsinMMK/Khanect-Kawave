import { SquareLock02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import {
  SettingsFieldPair,
  SettingsGroup,
  SettingsRow,
} from "@/components/settings-rows"
import type { AppearancePreferences } from "@/lib/appearance"
import { useAppearance } from "@/lib/appearance-context"
import { zoneLabel } from "@/lib/countries"
import { LANGUAGE_OPTIONS, useT } from "@/lib/i18n/i18n"
import { shopTimeZone } from "@/lib/shop-location"

/**
 * Settings › Profile › Preferences: the language this device reads in, beside
 * the shop's time zone (read-only). Date and time formats moved to Settings ›
 * Preferences › Formats (12 Dec 2026 designs). The choice applies at once and
 * is kept in this browser.
 */
export function ProfilePreferences() {
  const t = useT()
  const { preferences, setPreferences } = useAppearance()

  function change<Key extends keyof AppearancePreferences>(
    key: Key,
    value: AppearancePreferences[Key]
  ) {
    setPreferences((current) => ({ ...current, [key]: value }))
  }

  return (
    <SettingsGroup
      title={t("settings.preferences.title")}
      description={t("settings.preferences.help")}
    >
      <SettingsFieldPair>
        <SettingsRow inline label={t("settings.preferences.timeZone")}>
          <span className="flex items-center gap-2 text-sm">
            <HugeiconsIcon
              icon={SquareLock02Icon}
              aria-hidden="true"
              className="size-3.5 text-muted-foreground"
            />
            <span dir="auto">{zoneLabel(shopTimeZone())}</span>
          </span>
        </SettingsRow>
        <SettingsRow
          label={t("settings.appearance.language")}
          description={t("settings.appearance.languageHelp")}
          htmlFor="preferences-language"
        >
          {(control) => (
            <AppSelect
              id="preferences-language"
              aria-describedby={control["aria-describedby"]}
              value={preferences.language}
              options={LANGUAGE_OPTIONS.map((option) => ({ ...option }))}
              placeholder={t("settings.appearance.language")}
              onChange={(value) =>
                change("language", value as AppearancePreferences["language"])
              }
            />
          )}
        </SettingsRow>
      </SettingsFieldPair>
    </SettingsGroup>
  )
}
