import { RecordPanel } from "@/components/ui/record-panel"
import { useContext, type ReactNode } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { WorkspaceTitle } from "@/components/workspace-heading"

import { SettingsBackLinkContext } from "./settings-back-link"
import { useT } from "@/lib/i18n/i18n"

/**
 * A Settings page's own title (the name it has in the sidebar), its
 * description and page-level action. On phones the title follows the back
 * link to the Settings list.
 */
export function SectionHeader({
  id,
  title,
  description,
  action,
}: {
  id?: string
  title: string
  description?: string
  action?: ReactNode
}) {
  const backLink = useContext(SettingsBackLinkContext)
  return (
    <header className="flex flex-col gap-3 @lg/settings:flex-row @lg/settings:items-start @lg/settings:justify-between">
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1">
          {backLink ? (
            <div className="-ms-2 shrink-0 md:hidden">{backLink}</div>
          ) : null}
          <WorkspaceTitle id={id}>{title}</WorkspaceTitle>
        </div>
        {description ? (
          <p className="mt-1 text-sm text-muted-foreground md:mt-2">
            {description}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="flex shrink-0 flex-wrap gap-2">{action}</div>
      ) : null}
    </header>
  )
}

export function SettingsPermissionNotice({
  children,
}: {
  children: ReactNode
}) {
  const t = useT()
  return (
    <Alert>
      <AlertTitle>{t("settings.chrome.viewOnly")}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}

export function ComparisonRows({
  rows,
}: {
  rows: { label: string; saved: string; proposed: string }[]
}) {
  const t = useT()
  return (
    <RecordPanel>
      <div className="grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
        <span>{t("settings.chrome.setting")}</span>
        <span>{t("settings.chrome.saved")}</span>
        <span>{t("settings.chrome.proposed")}</span>
      </div>
      <dl className="divide-y">
        {rows.map((row) => (
          <div
            key={row.label}
            className="grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 px-3 py-3 text-sm"
          >
            <dt className="font-medium">{row.label}</dt>
            <dd
              className="min-w-0 break-words text-muted-foreground"
              dir="auto"
            >
              {row.saved}
            </dd>
            <dd className="min-w-0 break-words" dir="auto">
              {row.proposed}
            </dd>
          </div>
        ))}
      </dl>
    </RecordPanel>
  )
}

export function SuccessMessage({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <RecordPanel variant="muted" padding="roomy">
      <p className="text-lg font-medium">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </RecordPanel>
  )
}
