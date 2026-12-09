import {
  ComputerIcon,
  InformationCircleIcon,
  Moon02Icon,
  Refresh01Icon,
  Sun01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useNavSidebarActions } from "@/components/nav-pin-actions"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { ThemeChoiceCard } from "@/components/theme-preview"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { RadioGroup } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { useAppearance } from "@/lib/appearance-context"
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearancePreferences,
} from "@/lib/appearance"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import { SectionHeader } from "./settings-chrome"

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

/** The choices on this page; language and dates live in Profile › Preferences. */
const APPEARANCE_KEYS = [
  "theme",
  "sidebar",
  "density",
  "textSize",
  "motion",
] as const satisfies ReadonlyArray<keyof AppearancePreferences>

/** Each switch: its label and help, and the value it sets when on and off. */
const SWITCH_ROWS = [
  {
    key: "sidebar",
    on: "collapsed",
    off: "expanded",
    label: "settings.appearance.sidebar",
    help: "settings.appearance.sidebarHelp",
  },
  {
    key: "density",
    on: "compact",
    off: "comfortable",
    label: "settings.appearance.density",
    help: "settings.appearance.densityHelp",
  },
  {
    key: "textSize",
    on: "larger",
    off: "default",
    label: "settings.appearance.textSize",
    help: "settings.appearance.textSizeHelp",
  },
  {
    key: "motion",
    on: "reduce",
    off: "system",
    label: "settings.appearance.motion",
    help: "settings.appearance.motionHelp",
  },
] as const satisfies ReadonlyArray<{
  key: Exclude<(typeof APPEARANCE_KEYS)[number], "theme">
  on: string
  off: string
  label: MessageKey
  help: MessageKey
}>

/**
 * Settings › Appearance: the theme as drawn cards, then switches for the
 * sidebar, density, text size and motion. Every choice applies at once and
 * stays on this device.
 */
export function AppearanceSection() {
  const { preferences, storageAvailable, setPreferences } = useAppearance()
  const t = useT()
  const sidebar = useNavSidebarActions()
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
            size="sm"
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

      <SettingsGroup title={t("settings.appearance.group")} hideTitle>
        <SettingsRow label={t("settings.appearance.theme")}>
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
              className="grid grid-cols-3"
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
        {SWITCH_ROWS.map((row) => (
          <SettingsRow
            key={row.key}
            inline
            label={t(row.label)}
            description={t(row.help)}
          >
            {(control) => (
              <Switch
                {...control}
                checked={preferences[row.key] === row.on}
                onCheckedChange={(on) =>
                  setPreferences((current) => ({
                    ...current,
                    [row.key]: on ? row.on : row.off,
                  }))
                }
              />
            )}
          </SettingsRow>
        ))}
        <SettingsRow label={t("settings.appearance.sidebarItems")}>
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            onClick={sidebar.reset}
          >
            {t("settings.appearance.resetSidebar")}
          </Button>
        </SettingsRow>
      </SettingsGroup>
    </section>
  )
}
