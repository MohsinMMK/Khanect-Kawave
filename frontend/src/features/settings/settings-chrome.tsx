import { RecordPanel } from "@/components/ui/record-panel"
import type { ReactNode } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

export function SectionHeader({
  id,
  title,
  description,
  action,
}: {
  id?: string
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-3 @lg/settings:flex-row @lg/settings:items-start @lg/settings:justify-between">
      <div className="min-w-0">
        <h2
          id={id}
          className="font-heading text-xl font-semibold tracking-tight"
        >
          {title}
        </h2>
        <p
          dir="ltr"
          className="mt-1 text-sm leading-relaxed text-muted-foreground"
        >
          {description}
        </p>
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
  return (
    <Alert>
      <AlertTitle>View only</AlertTitle>
      <AlertDescription dir="ltr">{children}</AlertDescription>
    </Alert>
  )
}

export function ComparisonRows({
  rows,
}: {
  rows: { label: string; saved: string; proposed: string }[]
}) {
  return (
    <RecordPanel>
      <div className="grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
        <span>Setting</span>
        <span>Saved</span>
        <span>Proposed</span>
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
    <div className="rounded-xl border bg-muted/30 p-5">
      <p className="font-heading text-lg font-semibold">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </div>
  )
}
