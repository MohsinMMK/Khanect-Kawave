/**
 * `DatabaseStatementPage`: a page whose body is a statement, not one
 * register (trial balance, profit and loss, balance sheet): several
 * `DatabaseInlineTable` sections and their totals. The shell gives it the
 * same title band as a register page, with More starting at Download, and
 * a scope row (as of, from-to, account) above the page's own content, so
 * the page never builds its own Download.
 *
 * @example
 * <DatabaseStatementPage
 *   title="Trial balance" icon={Invoice03Icon}
 *   moreLabel="More report actions"
 *   download={{ name: "Trial balance", columns, rows }}
 *   scope={<AsOfField … />}
 * >
 *   <DatabaseInlineTable … />
 *   <StatementTotal … />
 * </DatabaseStatementPage>
 */
import type { ReactNode } from "react"
import type { IconSvgElement } from "@hugeicons/react"

import { PermissionAlert } from "@/components/query-state"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
  type WorkspaceToolbarMoreAction,
  type WorkspaceToolbarPrimaryAction,
  type WorkspaceToolbarProps,
} from "@/components/workspace-toolbar"
import { useRegisterDownload } from "@/hooks/use-register-download"

export type DatabaseStatementDownload<R> = Parameters<
  typeof useRegisterDownload<R>
>[0]

export function DatabaseStatementPage<R>({
  title,
  phoneTitle,
  icon,
  moreLabel,
  download,
  moreActions = [],
  onMorePrefetch,
  titleBand,
  scope,
  scopeLabel = "Statement scope",
  access,
  children,
}: {
  title: string
  phoneTitle?: string
  icon: IconSvgElement
  moreLabel: string
  /** The statement's rows for More > Download (or the server's CSV). */
  download: DatabaseStatementDownload<R>
  /** Rows after Download in the More menu. */
  moreActions?: readonly WorkspaceToolbarMoreAction[]
  onMorePrefetch?: () => void
  /** The same title-band pieces a register page takes. */
  titleBand?: {
    view?: ReactNode
    chips?: readonly WorkspaceToolbarChip[]
    primaryAction?: WorkspaceToolbarPrimaryAction | null
    actions?: ReactNode
    filters?: WorkspaceToolbarProps["filters"]
  }
  /** The statement's scope controls: as of, from and to, an account. */
  scope?: ReactNode
  /** The scope row's name for screen readers. */
  scopeLabel?: string
  /** The viewer may see the statement; otherwise it says what is blocked. */
  access?: { allowed: boolean; action: string }
  /** The statement: its sections and totals. */
  children: ReactNode
}) {
  const allowed = access?.allowed ?? true
  const downloadAction = useRegisterDownload<R>({
    ...download,
    disabled: !allowed || download.disabled,
  })
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        title={title}
        phoneTitle={phoneTitle}
        titleIcon={icon}
        moreLabel={moreLabel}
        moreActions={allowed ? [downloadAction, ...moreActions] : undefined}
        onMorePrefetch={onMorePrefetch}
        view={titleBand?.view}
        chips={titleBand?.chips}
        primaryAction={titleBand?.primaryAction}
        actions={titleBand?.actions}
        filters={titleBand?.filters}
      />
      {!allowed ? (
        <PermissionAlert action={access?.action ?? "view this"} />
      ) : (
        <>
          {scope ? (
            <div
              role="group"
              aria-label={scopeLabel}
              className="flex min-w-0 flex-wrap items-end gap-3"
            >
              {scope}
            </div>
          ) : null}
          {children}
        </>
      )}
    </div>
  )
}
