import {
  ComputerIcon,
  InformationCircleIcon,
  Moon02Icon,
  Refresh01Icon,
  Sun01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { SegmentedChoice } from "@/components/segmented-choice"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import {
  AccentPreviewDrawing,
  LinesChoiceCard,
  SwatchChoice,
  ThemeChoiceCard,
} from "@/components/theme-preview"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { RadioGroup } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { useAppearance } from "@/lib/appearance-context"
import {
  ACCENT_VALUES,
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearancePreferences,
} from "@/lib/appearance"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { formatShop } from "@/lib/shop-time"
import { SectionHeader } from "./settings-chrome"

/** A fixed moment for the clock example: 14 Oct 2026, 11:05 UTC. */
const EXAMPLE_INSTANT = "2026-10-14T11:05:00Z"

const THEME_OPTIONS = [
  { value: "light", label: "settings.appearance.theme.light", icon: Sun01Icon },
  { value: "dark", label: "settings.appearance.theme.dark", icon: Moon02Icon },
  {
    value: "system",
    label: "settings.appearance.theme.system",
    icon: ComputerIcon,
  },
] as const satisfies ReadonlyArray<{
  value: AppearancePreferences["theme"]
  label: MessageKey
  icon: unknown
}>

/**
 * Text sizes. The coss scale's smallest step is already the 10px floor
 * (DESIGN.md Typography), so there is no Small: Default and Large only.
 */
const TEXT_SIZES = [
  { value: "default", label: "settings.appearance.textSize.default" },
  { value: "larger", label: "settings.appearance.textSize.larger" },
] as const satisfies ReadonlyArray<{
  value: AppearancePreferences["textSize"]
  label: MessageKey
}>

const DENSITIES = [
  {
    value: "comfortable",
    label: "settings.appearance.density.roomy",
    lines: 3,
  },
  { value: "compact", label: "settings.appearance.density.compact", lines: 5 },
] as const satisfies ReadonlyArray<{
  value: AppearancePreferences["density"]
  label: MessageKey
  lines: number
}>

/** The choices on this page; Reset defaults puts back only these. */
const APPEARANCE_KEYS = [
  "theme",
  "accent",
  "density",
  "textSize",
  "motion",
  "weekStart",
  "dateFormat",
  "clock",
] as const satisfies ReadonlyArray<keyof AppearancePreferences>

/**
 * Settings › Preferences: the theme as drawn tiles, the accent swatches with
 * a small preview, text size, density and motion, then how dates read. Every
 * choice applies at once and stays in this browser.
 */
export function AppearanceSection() {
  const { preferences, storageAvailable, setPreferences } = useAppearance()
  const t = useT()
  const atDefaults = APPEARANCE_KEYS.every(
    (key) => preferences[key] === DEFAULT_APPEARANCE_PREFERENCES[key]
  )

  function change<Key extends keyof AppearancePreferences>(
    key: Key,
    value: AppearancePreferences[Key]
  ) {
    setPreferences((current) => ({ ...current, [key]: value }))
  }

  function resetAppearance() {
    setPreferences((current) => {
      const next = { ...current }
      for (const key of APPEARANCE_KEYS) {
        Object.assign(next, { [key]: DEFAULT_APPEARANCE_PREFERENCES[key] })
      }
      return next
    })
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="appearance-heading"
    >
      <SectionHeader
        section="appearance"
        id="appearance-heading"
        title={t("settings.section.appearance")}
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={atDefaults}
            onClick={resetAppearance}
          >
            <HugeiconsIcon icon={Refresh01Icon} data-icon="inline-start" />
            {t("settings.appearance.resetDefaults")}
          </Button>
        }
      />

      {!storageAvailable ? (
        <Alert>
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertTitle>{t("settings.appearance.storageUnavailable")}</AlertTitle>
          <AlertDescription>
            {t("settings.appearance.storageUnavailableHelp")}
          </AlertDescription>
        </Alert>
      ) : null}

      <SettingsGroup title={t("settings.appearance.look")}>
        <SettingsRow
          label={t("settings.appearance.theme")}
          description={t("settings.appearance.themeHelp")}
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={preferences.theme}
              onValueChange={(value) => {
                const option = THEME_OPTIONS.find(
                  (item) => item.value === value
                )
                if (option) change("theme", option.value)
              }}
              className="grid grid-cols-3 @md/field-group:w-80!"
            >
              {THEME_OPTIONS.map((option) => (
                <ThemeChoiceCard
                  key={option.value}
                  value={option.value}
                  icon={option.icon}
                >
                  {t(option.label)}
                </ThemeChoiceCard>
              ))}
            </RadioGroup>
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.appearance.accent")}
          description={t("settings.appearance.accentHelp")}
          control="stack"
        >
          {(control) => (
            <>
              <RadioGroup
                {...control}
                value={preferences.accent}
                onValueChange={(value) => {
                  const accent = ACCENT_VALUES.find((item) => item === value)
                  if (accent) change("accent", accent)
                }}
                className="flex flex-row flex-wrap"
              >
                {ACCENT_VALUES.map((accent) => (
                  <SwatchChoice
                    key={accent}
                    value={accent}
                    accent={accent}
                    label={t(`settings.appearance.accent.${accent}`)}
                  />
                ))}
              </RadioGroup>
              <AccentPreview />
            </>
          )}
        </SettingsRow>
        <SettingsRow label={t("settings.appearance.textSize")}>
          <div className="flex @md/field-group:justify-end">
            <SegmentedChoice
              label={t("settings.appearance.textSize")}
              value={preferences.textSize}
              size="default"
              options={TEXT_SIZES.map((size) => ({
                value: size.value,
                text: t(size.label),
              }))}
              onValueChange={(value) => {
                const size = TEXT_SIZES.find((item) => item.value === value)
                if (size) change("textSize", size.value)
              }}
            />
          </div>
        </SettingsRow>
        <SettingsRow
          label={t("settings.appearance.density")}
          description={t("settings.appearance.densityHelp")}
        >
          {(control) => (
            <RadioGroup
              {...control}
              value={preferences.density}
              onValueChange={(value) => {
                const density = DENSITIES.find((item) => item.value === value)
                if (density) change("density", density.value)
              }}
              className="grid grid-cols-2 @md/field-group:w-48!"
            >
              {DENSITIES.map((density) => (
                <LinesChoiceCard
                  key={density.value}
                  value={density.value}
                  lines={density.lines}
                >
                  {t(density.label)}
                </LinesChoiceCard>
              ))}
            </RadioGroup>
          )}
        </SettingsRow>
        <SettingsRow
          inline
          label={t("settings.appearance.motion")}
          description={t("settings.appearance.motionHelp")}
        >
          {(control) => (
            <Switch
              {...control}
              checked={preferences.motion === "reduce"}
              onCheckedChange={(on) =>
                change("motion", on ? "reduce" : "system")
              }
            />
          )}
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t("settings.appearance.formats")}>
        <SettingsRow
          label={t("settings.preferences.dateFormat")}
          htmlFor="preferences-date-format"
          control="compact"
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
        <SettingsRow
          label={t("settings.preferences.weekStart")}
          htmlFor="preferences-week-start"
          control="compact"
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
    </section>
  )
}

/** The accent at work, as a still drawing in the reader's words. */
function AccentPreview() {
  const t = useT()
  return (
    <div data-slot="settings-accent-preview">
      <AccentPreviewDrawing
        title={t("settings.appearance.preview.title")}
        line={t("settings.appearance.preview.line")}
        primary={t("settings.appearance.preview.primary")}
        later={t("settings.appearance.preview.later")}
        chart={t("settings.appearance.preview.chart")}
      />
    </div>
  )
}
