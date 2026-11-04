import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { cn } from "cn"
import type { ReactNode } from "react"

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
