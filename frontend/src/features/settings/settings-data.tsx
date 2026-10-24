import { Download04Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { ErrorAlert } from "@/components/query-state"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useT } from "@/lib/i18n/i18n"
import { downloadShopRecords } from "@/lib/support-api"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { SectionHeader } from "./settings-chrome"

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
      <SettingsGroup hideTitle title={t("settings.section.data")}>
        <SettingsRow
          label={t("settings.data.records")}
          description={t("settings.data.recordsHelp")}
        >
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
    </section>
  )
}
