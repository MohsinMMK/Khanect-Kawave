import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { cn } from "cn"
import type { CSSProperties, ReactNode } from "react"

import { Button } from "@/components/ui/button"

/*
 * Settings › Appearance theme choices: a small drawing of the app in each
 * theme. The drawings use fixed light and dark greys on purpose, so each
 * card shows its own theme whatever theme the page is in.
 */

const SCHEMES = {
  light: {
    window: "bg-white",
    sidebar: "bg-neutral-100 border-neutral-200",
    line: "bg-neutral-200",
    strong: "bg-neutral-300",
  },
  dark: {
    window: "bg-neutral-900",
    sidebar: "bg-neutral-800 border-neutral-700",
    line: "bg-neutral-700",
    strong: "bg-neutral-600",
  },
} as const

function MiniWindow({ scheme }: { scheme: keyof typeof SCHEMES }) {
  const colors = SCHEMES[scheme]
  return (
    <div className={cn("flex h-full min-w-0 flex-1", colors.window)}>
      <div
        className={cn(
          "flex w-1/4 flex-col gap-1 border-e p-1.5",
          colors.sidebar
        )}
      >
        <span className={cn("h-1 w-3/4 rounded-full", colors.strong)} />
        <span className={cn("h-1 w-full rounded-full", colors.line)} />
        <span className={cn("h-1 w-2/3 rounded-full", colors.line)} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-1.5">
        <span className="h-1.5 w-1/2 rounded-full bg-primary" />
        <span className={cn("h-1 w-full rounded-full", colors.line)} />
        <span className={cn("h-1 w-5/6 rounded-full", colors.line)} />
        <span className={cn("h-1 w-2/3 rounded-full", colors.line)} />
      </div>
    </div>
  )
}

/** The drawing for one theme; System shows light and dark side by side. */
function ThemePreview({ theme }: { theme: "light" | "dark" | "system" }) {
  return (
    <div
      aria-hidden="true"
      className="flex aspect-[16/9] w-full overflow-hidden rounded-md border"
    >
      {theme === "system" ? (
        <>
          <MiniWindow scheme="light" />
          <MiniWindow scheme="dark" />
        </>
      ) : (
        <MiniWindow scheme={theme} />
      )}
    </div>
  )
}

/**
 * One theme as a radio card inside a `RadioGroup`: the drawing, then an icon
 * and the theme's name. It takes the coss choice-card look (the one
 * `FieldLabel` gives a card): a rounded border, filled and primary-edged when
 * chosen.
 */
export function ThemeChoiceCard({
  value,
  icon,
  children,
  className,
  ...props
}: Omit<RadioPrimitive.Root.Props, "value" | "children"> & {
  value: "light" | "dark" | "system"
  icon: IconSvgElement
  children: ReactNode
}) {
  return (
    <RadioPrimitive.Root
      value={value}
      data-slot="theme-choice-card"
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg border bg-background p-2 text-start transition-colors duration-(--duration-instant) outline-none hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/24 data-checked:border-primary/48 data-checked:bg-accent/50",
        className
      )}
      {...props}
    >
      <ThemePreview theme={value} />
      <span className="flex min-w-0 items-center gap-1.5 px-0.5 text-sm">
        <HugeiconsIcon
          icon={icon}
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="truncate">{children}</span>
      </span>
    </RadioPrimitive.Root>
  )
}

/**
 * One colour choice as a round radio inside a `RadioGroup` (Settings ›
 * Preferences accents, Invoices & quotes document accents). An app accent
 * passes `accent` and fills from that token set's `primary`; a document
 * accent passes its paper colour as `color`. The chosen one gets a ring.
 */
export function SwatchChoice({
  value,
  label,
  accent,
  color,
  className,
  ...props
}: Omit<RadioPrimitive.Root.Props, "value" | "children" | "color"> & {
  value: string
  /** The swatch's name for screen readers and its tooltip. */
  label: string
  /** An app accent set (`data-accent`), filled from its `primary`. */
  accent?: string
  /** A printed paper colour from a fixed allow-list. */
  color?: string
}) {
  return (
    <RadioPrimitive.Root
      value={value}
      aria-label={label}
      title={label}
      data-slot="swatch-choice"
      data-accent={accent}
      className={cn(
        "relative inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-border outline-none after:absolute after:-inset-2 focus-visible:ring-3 focus-visible:ring-ring/48 data-checked:ring-2 data-checked:ring-foreground data-checked:ring-offset-2 data-checked:ring-offset-background",
        accent ? "bg-primary" : undefined,
        color ? "bg-(--swatch-color)" : undefined,
        className
      )}
      style={color ? ({ "--swatch-color": color } as CSSProperties) : undefined}
      {...props}
    />
  )
}

/**
 * Density or document-layout choice: a small drawing of rows above its name,
 * the chosen one primary-edged (the theme card's look). `lines` sets how many
 * rows the drawing shows; `variant` draws a document layout instead.
 */
export function LinesChoiceCard({
  value,
  lines = 3,
  paper = false,
  children,
  className,
  ...props
}: Omit<RadioPrimitive.Root.Props, "value" | "children"> & {
  value: string
  lines?: number
  /** Draw the rows on white paper (a printed document), not the app. */
  paper?: boolean
  children: ReactNode
}) {
  return (
    <RadioPrimitive.Root
      value={value}
      data-slot="lines-choice-card"
      className={cn(
        "group/lines flex min-w-0 flex-col items-center gap-1.5 rounded-lg text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/24 data-checked:text-foreground",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-12 w-full flex-col justify-center gap-1 rounded-md border px-2 transition-colors duration-(--duration-instant) group-hover/lines:bg-accent/50 group-data-checked/lines:border-primary/64",
          paper ? "bg-white" : "bg-muted",
          lines > 3 ? "gap-0.5" : "gap-1.5"
        )}
      >
        {Array.from({ length: lines }, (_, index) => (
          <span
            key={index}
            className={cn(
              "h-1 rounded-full",
              paper ? "bg-black/20" : "bg-foreground/16",
              index === 0 && paper ? "w-1/2" : "w-full"
            )}
          />
        ))}
      </span>
      <span className="truncate">{children}</span>
    </RadioPrimitive.Root>
  )
}

/** Sample bar heights for the accent preview's little chart, oldest first. */
const PREVIEW_BARS = [10, 14, 9, 16, 12, 18, 15, 22] as const

/**
 * A still drawing of the chosen accent at work: a notice with its primary
 * button and a small chart whose latest bar is the accent. It is a picture,
 * hidden from assistive technology and never focusable, so the page around
 * it keeps no real primary action of its own.
 */
export function AccentPreviewDrawing({
  title,
  line,
  primary,
  later,
  chart,
}: {
  title: string
  line: string
  primary: string
  later: string
  chart: string
}) {
  return (
    <div
      aria-hidden="true"
      inert
      className="flex min-w-0 items-center justify-between gap-4 rounded-lg border bg-muted/40 p-3"
    >
      <div className="flex min-w-0 flex-col gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
          <span className="size-1.5 shrink-0 rounded-full bg-primary" />
          <span className="truncate">{title}</span>
        </p>
        <p className="truncate text-xs text-muted-foreground">{line}</p>
        <div className="flex gap-1.5">
          <Button type="button" size="xs" tabIndex={-1}>
            {primary}
          </Button>
          <Button type="button" size="xs" variant="outline" tabIndex={-1}>
            {later}
          </Button>
        </div>
      </div>
      <div className="hidden w-36 shrink-0 flex-col gap-1 rounded-md bg-muted p-2 sm:flex">
        <span className="text-3xs text-muted-foreground uppercase">
          {chart}
        </span>
        <span className="flex h-6 items-end gap-0.5">
          {PREVIEW_BARS.map((height, index) => (
            <span
              key={index}
              className={
                index === PREVIEW_BARS.length - 1
                  ? "h-(--bar-height) flex-1 rounded-xs bg-primary"
                  : "h-(--bar-height) flex-1 rounded-xs bg-primary/24"
              }
              style={{ "--bar-height": `${height}px` } as CSSProperties}
            />
          ))}
        </span>
      </div>
    </div>
  )
}
