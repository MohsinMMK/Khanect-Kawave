import { AppSelect } from "@/components/app-select"
import {
  SettingsFieldPair,
  SettingsGroup,
  SettingsRow,
} from "@/components/settings-rows"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import type { AppearancePreferences } from "@/lib/appearance"
import { useAppearance } from "@/lib/appearance-context"
import { zoneLabel } from "@/lib/countries"
import { LANGUAGE_OPTIONS, useT } from "@/lib/i18n/i18n"
import { formatShop } from "@/lib/shop-time"
import { shopTimeZone } from "@/lib/shop-location"

/** A fixed moment for the examples: 14 Oct 2026, 11:05 UTC. */
const EXAMPLE_INSTANT = "2026-10-14T11:05:00Z"

/**
 * Settings › Profile › Preferences: how dates, times and words read on this
 * device. Every choice applies at once and is kept in this browser; the
 * shop's records and business dates never change. The time zone is the
 * shop's, shown read-only.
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
        <SettingsRow
          label={t("settings.preferences.timeZone")}
          htmlFor="preferences-time-zone"
        >
          {(control) => (
            <Input {...control} readOnly value={zoneLabel(shopTimeZone())} />
          )}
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
      <SettingsFieldPair>
        <SettingsRow
          label={t("settings.preferences.weekStart")}
          htmlFor="preferences-week-start"
        >
          {(control) => (
            <AppSelect
              id="preferences-week-start"
              aria-describedby={control["aria-describedby"]}
              value={preferences.weekStart}
              options={(["sunday", "saturday", "monday"] as const).map(
                (value) => ({
                  value,
                  label: t(`settings.preferences.weekStart.${value}`),
                })
              )}
              placeholder={t("settings.preferences.weekStart")}
              onChange={(value) =>
                change("weekStart", value as AppearancePreferences["weekStart"])
              }
            />
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.preferences.dateFormat")}
          htmlFor="preferences-date-format"
        >
          {(control) => (
            <AppSelect
              id="preferences-date-format"
              aria-describedby={control["aria-describedby"]}
              value={preferences.dateFormat}
              options={(["medium", "dmy", "iso"] as const).map((value) => ({
                value,
                label: t(`settings.preferences.dateFormat.${value}`),
              }))}
              placeholder={t("settings.preferences.dateFormat")}
              onChange={(value) =>
                change(
                  "dateFormat",
                  value as AppearancePreferences["dateFormat"]
                )
              }
            />
          )}
        </SettingsRow>
      </SettingsFieldPair>
      <SettingsRow
        inline
        label={t("settings.preferences.clock")}
        description={t("settings.preferences.clockHelp", {
          example: formatShop(EXAMPLE_INSTANT),
        })}
      >
        {(control) => (
          <Switch
            {...control}
            checked={preferences.clock === "24h"}
            onCheckedChange={(on) => change("clock", on ? "24h" : "12h")}
          />
        )}
      </SettingsRow>
    </SettingsGroup>
  )
}
