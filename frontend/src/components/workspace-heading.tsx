import type { ComponentProps, ReactNode } from "react"
import { cn } from "cn"

export function WorkspaceTitle({
  className,
  compact = false,
  wrapOnPhone = false,
  ...props
}: ComponentProps<"h1"> & {
  compact?: boolean
  /** Compact size that wraps on phones instead of truncating (record numbers). */
  wrapOnPhone?: boolean
}) {
  return (
    <h1
      data-slot="workspace-title"
      className={cn(
        "min-w-0 font-heading text-xl font-medium tracking-tight md:text-3xl",
        compact && !wrapOnPhone
          ? "truncate text-nowrap md:text-balance md:break-words md:whitespace-normal"
          : "text-balance break-words",
        className
      )}
      {...props}
    />
  )
}

const sectionTitleSizes = {
  default: "text-lg",
  sm: "text-base",
} as const

/**
 * Section heading below the page title: DESIGN.md `title-section` (default)
 * or `title-card` (`sm`). Feature headings use this instead of their own
 * font, size and weight classes.
 */
export function SectionTitle({
  className,
  level = 2,
  size = "default",
  ...props
}: ComponentProps<"h2"> & {
  level?: 2 | 3 | 4
  size?: keyof typeof sectionTitleSizes
}) {
  const Heading = `h${level}` as const
  return (
    <Heading
      data-slot="section-title"
      data-size={size}
      className={cn(
        "min-w-0 font-heading font-medium",
        sectionTitleSizes[size],
        className
      )}
      {...props}
    />
  )
}

export function WorkspaceHeader({
  className,
  ...props
}: ComponentProps<"header">) {
  return (
    <header
      data-slot="workspace-header"
      className={cn(
        "no-print sticky top-0 z-20 -mx-4 -mt-6 flex min-h-16 items-center gap-3 bg-background px-4 py-2 sm:-mx-6 sm:-mt-8 sm:px-6 md:static md:z-auto md:mx-0 md:mt-0 md:min-h-9 md:flex-wrap md:justify-between md:gap-4 md:px-0 md:py-0",
        className
      )}
      {...props}
    />
  )
}

type CenteredWorkspaceHeaderProps = Omit<
  ComponentProps<typeof WorkspaceHeader>,
  "children" | "title"
> & {
  title: ReactNode
  leading: ReactNode
  trailing?: ReactNode
  afterTitle?: ReactNode
  description?: ReactNode
}

/**
 * @deprecated Being replaced page by page by `WorkspaceToolbar`
 * (`components/workspace-toolbar.tsx`), the one page header for every
 * workspace except Settings (owner decision, 13 Oct 2026). Do not use it on
 * new pages; see the migration guide in docs/workspaces.md.
 */
export function CenteredWorkspaceHeader({
  title,
  leading,
  trailing,
  afterTitle,
  description,
  className,
  ...props
}: CenteredWorkspaceHeaderProps) {
  return (
    <WorkspaceHeader
      className={cn(
        "max-md:grid max-md:grid-cols-[2.75rem_minmax(0,1fr)_auto] max-md:gap-2 min-[361px]:max-md:grid-cols-[minmax(2.75rem,1fr)_minmax(0,max-content)_minmax(2.75rem,1fr)] min-[361px]:max-md:gap-0",
        className
      )}
      {...props}
    >
      <div className="flex min-w-0 items-center justify-start md:hidden">
        {leading}
      </div>
      <div className="min-w-0 text-center md:flex md:flex-1 md:items-center md:gap-5 md:text-start">
        {description ? (
          <div className="min-w-0">
            <WorkspaceTitle className="truncate md:whitespace-normal">
              {title}
            </WorkspaceTitle>
            <p className="mt-2 hidden text-sm text-muted-foreground md:block">
              {description}
            </p>
          </div>
        ) : (
          <WorkspaceTitle className="truncate md:whitespace-normal">
            {title}
          </WorkspaceTitle>
        )}
        {afterTitle && (
          <div className="hidden md:flex md:items-center md:gap-5">
            {afterTitle}
          </div>
        )}
      </div>
      <div className="flex min-w-0 items-center justify-end md:contents">
        {trailing}
      </div>
    </WorkspaceHeader>
  )
}
