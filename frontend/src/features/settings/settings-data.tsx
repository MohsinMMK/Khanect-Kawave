import { Download04Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"

import { toast } from "@/lib/toast"

import { ErrorAlert } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
  SettingsRow,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useT } from "@/lib/i18n/i18n"
import { formatShop } from "@/lib/shop-time"
import { downloadShopRecords } from "@/lib/support-api"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { SectionHeader } from "./settings-chrome"
import { fetchImportHistory, SETTINGS_DATA_KEYS } from "./settings-data-api"
import { settingsDataRetry } from "./settings-states-model"

/**
 * Settings › Help › Your data (owners): download every record of the shop
 * as a ZIP of CSV files, built when asked. Passwords and sign-in secrets
 * are left out by the server.
 */
export function DataSection() {
  const t = useT()
  const download = useMutation({
    mutationFn: downloadShopRecords,
    onSuccess: () => toast.success(t("settings.data.downloaded")),
  })

  return (
    <section
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="data-heading"
    >
      <SectionHeader
        section="data"
        id="data-heading"
        title={t("settings.section.data")}
      />
      <SettingsGroup title={t("settings.data.exports")}>
        <SettingsRow label={t("settings.data.records")}>
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={download.isPending}
              onClick={() => download.mutate()}
            >
              {download.isPending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : (
                <HugeiconsIcon
                  icon={Download04Icon}
                  data-icon="inline-start"
                  aria-hidden="true"
                />
              )}
              {download.isPending
                ? t("settings.data.preparing")
                : t("settings.data.download")}
            </Button>
          </div>
        </SettingsRow>
      </SettingsGroup>
      {download.isError ? (
        <ErrorAlert
          error={download.error}
          title={t("settings.data.notDownloaded")}
        />
      ) : null}
      <ImportHistory />
    </section>
  )
}

/**
 * The shop's past imports, newest first, when the server keeps them
 * (`/api/imports/history`); a server without the list shows nothing here.
 */
function ImportHistory() {
  const t = useT()
  const history = useQuery({
    queryKey: SETTINGS_DATA_KEYS.importHistory,
    queryFn: fetchImportHistory,
    retry: settingsDataRetry,
  })
  if (!history.data) return null
  const imports = [...history.data.imports].sort((one, other) =>
    other.at.localeCompare(one.at)
  )
  return (
    <SettingsGroup title={t("settings.data.history")}>
      {imports.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("settings.data.noImports")}
        </p>
      ) : (
        <SettingsList>
          {imports.map((entry) => (
            <SettingsListItem
              key={entry.id}
              title={t("settings.data.importTitle", {
                kind: t(`settings.data.kind.${entry.kind}`),
                rows: String(entry.rows),
              })}
              description={[entry.by_name, formatShop(entry.at)]
                .filter(Boolean)
                .join(" · ")}
              actions={<Badge variant="outline">{entry.status}</Badge>}
            />
          ))}
        </SettingsList>
      )}
    </SettingsGroup>
  )
}
