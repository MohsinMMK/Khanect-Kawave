import { PinIcon, ViewOffIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { useNavMemory } from "@/components/nav-memory"
import {
  pinLabel,
  useNavPinActions,
  useNavSidebarActions,
} from "@/components/nav-pin-actions"
import {
  SettingsGroup,
  SettingsList,
  SettingsListIcon,
  SettingsListItem,
  SettingsRow,
} from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAppearance } from "@/lib/appearance-context"
import { useT } from "@/lib/i18n/i18n"

import { SectionHeader } from "./settings-chrome"

/** A hidden row's name from its id (`page:/customers`, `group:sell`). */
function hiddenRowName(id: string) {
  const [, rest = id] = id.split(/:(.*)/s)
  const last = rest.split("?")[0]!.split("/").filter(Boolean).pop() ?? rest
  const words = decodeURIComponent(last).replaceAll(/[-_]/g, " ")
  return words.charAt(0).toLocaleUpperCase() + words.slice(1)
}

/**
 * Settings › Sidebar: this person's own sidebar on this browser, the same
 * memory the panel's menus change (pins, hidden rows). Unpin, Show and
 * Reset sidebar each come with Undo, as they do in the panel.
 */
export function SidebarSettingsSection() {
  const t = useT()
  const memory = useNavMemory()
  const pins = useNavPinActions()
  const sidebar = useNavSidebarActions()
  const { preferences, setPreferences } = useAppearance()
  const hidden = memory.hiddenRows
  const somethingToReset = hidden.length > 0 || memory.hiddenSell.length > 0

  return (
    <>
      <SectionHeader section="sidebar" title={t("settings.section.sidebar")} />
      <SettingsGroup title={t("settings.sidebar.pinned")}>
        {memory.pinned.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.sidebar.noPins")}
          </p>
        ) : (
          <SettingsList>
            {memory.pinned.map((entry) => {
              const label = pinLabel(entry)
              return (
                <SettingsListItem
                  key={entry.href}
                  media={
                    <SettingsListIcon>
                      <HugeiconsIcon icon={PinIcon} />
                    </SettingsListIcon>
                  }
                  title={<span dir="auto">{label}</span>}
                  actions={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("settings.sidebar.unpinNamed", {
                        name: label,
                      })}
                      onClick={() => pins.unpin(entry.href, label)}
                    >
                      {t("settings.sidebar.unpin")}
                    </Button>
                  }
                />
              )
            })}
          </SettingsList>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("settings.sidebar.hidden")}>
        {hidden.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.sidebar.noHidden")}
          </p>
        ) : (
          <SettingsList>
            {hidden.map((id) => {
              const name = hiddenRowName(id)
              return (
                <SettingsListItem
                  key={id}
                  media={
                    <SettingsListIcon>
                      <HugeiconsIcon icon={ViewOffIcon} />
                    </SettingsListIcon>
                  }
                  title={<span dir="auto">{name}</span>}
                  actions={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t("shell.showRow", { name })}
                      onClick={() => sidebar.show(id)}
                    >
                      {t("settings.sidebar.show")}
                    </Button>
                  }
                />
              )
            })}
          </SettingsList>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("settings.sidebar.start")}>
        <SettingsRow
          inline
          label={t("settings.appearance.sidebar")}
          description={t("settings.appearance.sidebarHelp")}
        >
          {(control) => (
            <Switch
              {...control}
              checked={preferences.sidebar === "collapsed"}
              onCheckedChange={(on) =>
                setPreferences((current) => ({
                  ...current,
                  sidebar: on ? "collapsed" : "expanded",
                }))
              }
            />
          )}
        </SettingsRow>
        <SettingsRow
          inline
          label={t("shell.resetSidebar")}
          description={t("settings.sidebar.resetHint")}
        >
          {(control) => (
            <Button
              {...control}
              type="button"
              variant="outline"
              disabled={!somethingToReset}
              onClick={sidebar.reset}
            >
              {t("settings.sidebar.reset")}
            </Button>
          )}
        </SettingsRow>
      </SettingsGroup>
    </>
  )
}
