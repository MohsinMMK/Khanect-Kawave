import { RecordPanel } from "@/components/ui/record-panel"
import { useContext, type ReactNode, type Ref } from "react"
import { createPortal } from "react-dom"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarMoreAction,
  type WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"

import {
  SettingsBackLinkContext,
  SettingsHeaderSlotContext,
} from "./settings-back-link"
import type { SettingsSection } from "./settings-model"
import { SECTION_OPTIONS } from "./settings-sections"
import { useT } from "@/lib/i18n/i18n"

/**
 * A Settings page's header (owner decision, 21 Oct 2026): the shared
 * workspace header every other page uses, as a title band without views.
 * The page's icon and title (its name in the sidebar) with More beside them,
 * then `actions` and the page's one primary action at the end. No text
 * under the title. On phones the back link to the Settings list leads.
 */
export function SectionHeader({
  id,
  section,
  title,
  actions,
  primaryAction,
  primaryActionRef,
  moreActions,
}: {
  /** Id of the title, for `aria-labelledby` on the page section. */
  id?: string
  /** The section this header opens; gives the title its icon. */
  section: SettingsSection
  title: string
  actions?: ReactNode
  primaryAction?: WorkspaceToolbarPrimaryAction | null
  /** The primary button, so a page can return focus to it after a sheet. */
  primaryActionRef?: Ref<HTMLButtonElement>
  moreActions?: readonly WorkspaceToolbarMoreAction[]
}) {
  const backLink = useContext(SettingsBackLinkContext)
  const slot = useContext(SettingsHeaderSlotContext)
  const icon = SECTION_OPTIONS.find((option) => option.value === section)?.icon
  const header = (
    <WorkspaceToolbar
      titleBand
      title={title}
      titleIcon={icon}
      titleProps={id ? { id } : undefined}
      leading={backLink ? <div className="md:hidden">{backLink}</div> : null}
      actions={actions}
      moreActions={moreActions}
      primaryAction={
        primaryAction && primaryActionRef
          ? { ...primaryAction, ref: primaryActionRef }
          : primaryAction
      }
    />
  )
  return slot ? createPortal(header, slot) : header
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
      <Table>
        <TableHeader variant="muted">
          <TableRow>
            <TableHead scope="col">{t("settings.chrome.setting")}</TableHead>
            <TableHead scope="col">{t("settings.chrome.saved")}</TableHead>
            <TableHead scope="col">{t("settings.chrome.proposed")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.label}>
              <TableCell wrap>{row.label}</TableCell>
              <TableCell wrap dir="auto">
                {row.saved}
              </TableCell>
              <TableCell wrap dir="auto">
                {row.proposed}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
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
