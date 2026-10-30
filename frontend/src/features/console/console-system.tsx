import { ServerStack01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useEffect } from "react"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordRow, RecordSection } from "@/components/record-profile"
import { Badge } from "@/components/ui/badge"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { AppearanceLanguage } from "@/lib/appearance"

import {
  consoleGone,
  consoleKeys,
  fetchConsoleSystem,
  type ConsoleOperator,
} from "./console-api"
import {
  formatConsoleDate,
  formatConsoleDateTime,
  formatConsoleNumber,
  useConsoleWords,
} from "./console-format"
import { useConsoleEnded } from "./console-session"
import {
  BACKUP_STATE_KEYS,
  BACKUP_TONE,
  CREDENTIAL_KEYS,
  CREDENTIAL_LEVEL_KEYS,
  CREDENTIAL_TONE,
  MAIL_MODE_KEYS,
} from "./console-system-words"

/** "12.4 MB": decimal units, one decimal from MB up. */
function formatBytes(bytes: number, language: AppearanceLanguage): string {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  const digits = unit >= 2 ? 1 : 0
  const number = formatConsoleNumber(value, language, {
    maximumFractionDigits: digits,
  })
  return `${number} ${units[unit]}`
}

/**
 * Console › System: the release running now, the data versions, the
 * database size, the background jobs, which services are set up, the last
 * backup and the credentials that end on a known day. Read only.
 */
export function ConsoleSystem({ operator }: { operator: ConsoleOperator }) {
  const { t, language } = useConsoleWords()
  const ended = useConsoleEnded()
  const system = useQuery({
    queryKey: consoleKeys.system,
    queryFn: ({ signal }) => fetchConsoleSystem(signal),
    refetchInterval: 5 * 60_000,
    retry: false,
  })
  const gone = consoleGone(system.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  const dateTime = (value: string) =>
    formatConsoleDateTime(value, language, operator.time_zone)
  const yesNo = (on: boolean) =>
    t(on ? "console.system.on" : "console.system.off")

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.system")}
        titleIcon={ServerStack01Icon}
        moreLabel={t("console.system.more")}
        moreActions={[
          {
            label: t("console.system.refresh"),
            onSelect: () => void system.refetch(),
          },
        ]}
      />
      {system.isPending || gone ? (
        <LoadingBlock label={t("console.system.loading")} />
      ) : system.isError && !system.data ? (
        <ErrorAlert
          error={system.error}
          title={t("console.system.loadFailed")}
          onRetry={() => void system.refetch()}
          isRetrying={system.isFetching}
        />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
          <RecordSection title={t("console.system.release")}>
            <RecordRow label={t("console.system.release.name")}>
              {system.data.release.name ?? t("console.system.release.local")}
            </RecordRow>
            <RecordRow label={t("console.system.release.commit")}>
              {system.data.release.commit
                ? system.data.release.commit.slice(0, 7)
                : "—"}
            </RecordRow>
            <RecordRow
              label={t("console.system.data.control")}
              hint={
                system.data.data.control_applied <
                system.data.data.control_latest
                  ? t("console.system.data.behind")
                  : null
              }
            >
              {t("console.system.data.of", {
                applied: system.data.data.control_applied,
                latest: system.data.data.control_latest,
              })}
            </RecordRow>
            <RecordRow label={t("console.system.data.shop")}>
              {system.data.data.shop_latest}
            </RecordRow>
            <RecordRow label={t("console.system.database")}>
              {formatBytes(system.data.database_bytes, language)}
            </RecordRow>
          </RecordSection>
          <RecordSection title={t("console.system.backup")}>
            <RecordRow
              label={t("console.system.backup.last")}
              hint={
                system.data.backup.finished_at
                  ? dateTime(system.data.backup.finished_at)
                  : null
              }
            >
              <Badge variant={BACKUP_TONE[system.data.backup.state]}>
                {t(BACKUP_STATE_KEYS[system.data.backup.state])}
              </Badge>
            </RecordRow>
            {system.data.backup.size_bytes === null ? null : (
              <RecordRow label={t("console.system.backup.size")}>
                {formatBytes(system.data.backup.size_bytes, language)}
              </RecordRow>
            )}
            {system.data.credentials.map((credential) => (
              <RecordRow
                key={credential.key}
                label={
                  CREDENTIAL_KEYS[credential.key]
                    ? t(CREDENTIAL_KEYS[credential.key])
                    : credential.key
                }
                hint={t("console.credential.ends", {
                  date: formatConsoleDate(
                    `${credential.expires_on}T12:00:00Z`,
                    language
                  ),
                })}
              >
                <Badge variant={CREDENTIAL_TONE[credential.level]}>
                  {t(CREDENTIAL_LEVEL_KEYS[credential.level], {
                    count: credential.days_left,
                  })}
                </Badge>
              </RecordRow>
            ))}
          </RecordSection>
          <RecordSection title={t("console.system.jobs")}>
            <RecordRow
              label={t("console.system.jobs.email")}
              hint={
                system.data.jobs.email_oldest_pending_at
                  ? t("console.email.oldest", {
                      date: dateTime(system.data.jobs.email_oldest_pending_at),
                    })
                  : null
              }
            >
              {formatConsoleNumber(system.data.jobs.email_pending, language)}
            </RecordRow>
            <RecordRow label={t("console.system.jobs.totals")}>
              {system.data.jobs.totals_last_day
                ? formatConsoleDate(
                    `${system.data.jobs.totals_last_day}T12:00:00Z`,
                    language
                  )
                : t("console.system.jobs.totals.none")}
            </RecordRow>
          </RecordSection>
          <RecordSection title={t("console.system.services")}>
            <RecordRow label={t("console.system.services.mail")}>
              {t(MAIL_MODE_KEYS[system.data.services.mail])}
            </RecordRow>
            <RecordRow label={t("console.system.services.google")}>
              {yesNo(system.data.services.google_sign_in)}
            </RecordRow>
            <RecordRow label={t("console.system.services.registration")}>
              {yesNo(system.data.services.registration_open)}
            </RecordRow>
            <RecordRow label={t("console.system.services.approver")}>
              {yesNo(system.data.services.approver_email)}
            </RecordRow>
            <RecordRow label={t("console.system.services.renderer")}>
              {yesNo(system.data.services.document_renderer)}
            </RecordRow>
          </RecordSection>
        </div>
      )}
    </div>
  )
}
