import { RecordPanel } from "@/components/ui/record-panel"
import { useContext, type ReactNode } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarMoreAction,
  type WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { useIsMobile } from "@/hooks/use-mobile"

import { SettingsBackLinkContext } from "./settings-back-link"
import type { SettingsSection } from "./settings-model"
import { SECTION_OPTIONS } from "./settings-sections"
import { useT } from "@/lib/i18n/i18n"

/**
 * A Settings page's header, the shared register header (`WorkspaceToolbar`):
 * the page's own title (its name in the sidebar) after the section's icon,
 * More beside the title for secondary actions and the page's one primary
 * action. On phones the back link to the Settings list leads the title and
 * the description follows the header. `actions` are visible buttons under
 * the header.
 */
export function SectionHeader({
  id,
  section,
  title,
  description,
  actions,
  primaryAction,
  moreActions,
}: {
  id?: string
  /** Picks the section's sidebar icon for the title. */
  section: SettingsSection
  title: string
  description?: string
  actions?: ReactNode
  primaryAction?: WorkspaceToolbarPrimaryAction | null
  moreActions?: readonly WorkspaceToolbarMoreAction[]
}) {
  const backLink = useContext(SettingsBackLinkContext)
  // The toolbar shows the description only from the tablet breakpoint.
  const phone = useIsMobile()
  const icon = SECTION_OPTIONS.find((option) => option.value === section)?.icon
  return (
    <>
      <WorkspaceToolbar
        viewRow
        title={title}
        titleIcon={icon}
        titleProps={id ? { id } : undefined}
        description={phone ? undefined : description}
        leading={
          backLink ? (
            <div className="-ms-2 shrink-0 md:hidden">{backLink}</div>
          ) : undefined
        }
        moreActions={moreActions}
        primaryAction={primaryAction}
      />
      {phone && description ? (
        <p className="-mt-3 text-sm text-muted-foreground">{description}</p>
      ) : null}
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </>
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
