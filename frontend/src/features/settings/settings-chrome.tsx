import { RecordPanel } from "@/components/ui/record-panel"
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  cloneElement,
  useContext,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  MoreActionItems,
  type WorkspaceToolbarMoreAction,
  type WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { cn } from "@/lib/utils"

import { SettingsBackLinkContext } from "./settings-back-link"
import type { SettingsSection } from "./settings-model"
import { SECTION_OPTIONS } from "./settings-sections"
import { useT } from "@/lib/i18n/i18n"

/**
 * A Settings page's header (owner decision, 12 Dec 2026, replacing the 21 Oct
 * title band): in the page column, a 24px title and one line on what the
 * page does, with the page's actions, More and its one primary action at the
 * end. The line defaults to the section's registry description; pass
 * `description={null}` for none. On phones the Back link to the Settings
 * list sits above the title.
 */
export function SectionHeader({
  id,
  section,
  title,
  description,
  actions,
  primaryAction,
  primaryActionRef,
  moreActions,
}: {
  /** Id of the title, for `aria-labelledby` on the page section. */
  id?: string
  /** The section this header opens; gives the default description. */
  section: SettingsSection
  title: string
  /** The line under the title; `null` hides it, omitted uses the section's. */
  description?: ReactNode
  actions?: ReactNode
  primaryAction?: WorkspaceToolbarPrimaryAction | null
  /** The primary button, so a page can return focus to it after a sheet. */
  primaryActionRef?: Ref<HTMLButtonElement>
  moreActions?: readonly WorkspaceToolbarMoreAction[]
}) {
  const t = useT()
  const backLink = useContext(SettingsBackLinkContext)
  const option = SECTION_OPTIONS.find(
    (candidate) => candidate.value === section
  )
  const line =
    description === undefined
      ? option
        ? t(option.description)
        : null
      : description
  const primary = primaryAction
    ? { ...primaryAction, ref: primaryActionRef ?? primaryAction.ref }
    : null
  const more = moreActions ?? []
  const hasEnd = Boolean(actions) || Boolean(primary) || more.length > 0
  return (
    <header
      data-slot="settings-section-header"
      className="flex min-w-0 flex-col gap-2 pb-2"
    >
      {backLink ? <div className="-ms-2 md:hidden">{backLink}</div> : null}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1.5">
          <h1
            id={id}
            dir="auto"
            data-slot="settings-section-title"
            className="font-heading text-2xl font-medium text-balance"
          >
            {title}
          </h1>
          {line ? (
            <p
              data-slot="settings-section-description"
              className="max-w-xl text-sm text-pretty text-muted-foreground"
            >
              {line}
            </p>
          ) : null}
        </div>
        {hasEnd ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
            {more.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("toolbar.more")}
                    />
                  }
                >
                  <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuGroup>
                    <MoreActionItems actions={more} />
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {primary ? <SectionPrimaryAction action={primary} /> : null}
          </div>
        ) : null}
      </div>
    </header>
  )
}

/** The header's one primary action: a button, or a link styled as one. */
function SectionPrimaryAction({
  action,
}: {
  action: WorkspaceToolbarPrimaryAction
}) {
  const label = (
    <>
      {action.pending ? (
        <Spinner data-icon="inline-start" aria-hidden="true" />
      ) : null}
      <span className="md:hidden" aria-hidden="true">
        {action.shortLabel ?? action.label}
      </span>
      <span className="hidden md:inline" aria-hidden="true">
        {action.label}
      </span>
    </>
  )
  if (action.render) {
    return cloneElement(
      action.render as ReactElement<{
        className?: string
        "aria-label"?: string
        "aria-busy"?: boolean
        children?: ReactNode
      }>,
      {
        className: cn(
          buttonVariants({ variant: "default" }),
          action.render.props.className
        ),
        "aria-label": action.accessibleLabel ?? action.label,
        "aria-busy": action.pending || undefined,
        children: label,
      }
    )
  }
  return (
    <Button
      ref={action.ref}
      type="button"
      data-tour="primary"
      aria-label={action.accessibleLabel ?? action.label}
      aria-describedby={action.describedBy}
      aria-busy={action.pending || undefined}
      disabled={action.disabled || action.pending}
      onClick={action.onClick}
    >
      {label}
    </Button>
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
