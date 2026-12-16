import type { ComponentProps } from "react"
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
        "min-w-0 font-heading text-xl font-medium",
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
  /** The one question a page asks (the checkout's steps). */
  lg: "text-xl",
  default: "text-lg",
  sm: "text-sm",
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

/**
 * The two full-width rules of a register header meet the page frame's
 * gutter, so they take the sidebar colour and read as part of the shell. Dark
 * mode keeps the border token, which already sits on the gutter's tone (owner
 * direction, 18 Oct 2026).
 */
export const REGISTER_RULE = "border-b border-sidebar dark:border-border"

export function WorkspaceHeader({
  className,
  rule = false,
  band = false,
  ...props
}: ComponentProps<"header"> & {
  /** The header ends in the register rule (compact layouts). */
  rule?: boolean
  /**
   * The tablet and desktop title band: the shared `--header-band`, rule
   * included, reaching the page frame's edges (it cancels the frame's
   * padding), so its buttons sit level with the sidebar rail's toggle.
   */
  band?: boolean
}) {
  return (
    <header
      data-slot="workspace-header"
      className={cn(
        "no-print sticky top-0 z-20 -mx-4 -mt-6 flex min-h-(--header-band) items-center gap-3 bg-background px-4 py-1.5 sm:-mx-6 sm:-mt-8 sm:px-6 md:static md:z-auto md:mx-0 md:mt-0 md:min-h-9 md:flex-wrap md:justify-between md:gap-4 md:px-0 md:py-0",
        (rule || band) && REGISTER_RULE,
        // One line only: the band's height is fixed, so a second line would
        // hang over the page.
        band &&
          "md:-mx-6 md:-mt-8 md:h-(--header-band) md:flex-nowrap md:px-6 md:pb-0 xl:-mx-10 xl:px-10",
        className
      )}
      {...props}
    />
  )
}
