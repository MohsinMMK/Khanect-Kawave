import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

// Named variants on top of the preset's own classes in Empty.
const emptyVariants = cva("", {
  variants: {
    variant: {
      default: "",
      compact: "p-4",
      // Fills a record panel's tab, so the message sits mid-panel.
      panel: "min-h-[45svh]",
      // A page's whole content (an empty register, a restricted page): the
      // page column fills the frame (index.css), so it sits mid-page.
      page: "min-h-64",
    },
    kind: {
      "nothing-yet": "",
      "no-results": "",
      "read-only": "text-muted-foreground",
    },
  },
  defaultVariants: { variant: "default" },
})

/**
 * The preset's spacing; `kind` names the situation and only sets tone.
 * Compose caller-provided EmptyHeader, EmptyTitle and EmptyDescription; use
 * EmptyContent for an allowed action
 * (e.g. Clear filters for no-results, or a permitted next step for nothing-yet).
 * Read-only descriptions explain who can act; never add an unavailable action.
 */
function Empty({
  className,
  variant = "default",
  kind,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof emptyVariants>) {
  return (
    <div
      data-slot="empty"
      data-variant={variant}
      data-kind={kind}
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-2xl border-dashed p-12 text-center text-balance",
        emptyVariants({ variant, kind }),
        className
      )}
      {...props}
    />
  )
}

function EmptyHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-header"
      className={cn("flex max-w-sm flex-col items-center gap-2", className)}
      {...props}
    />
  )
}

const emptyMediaVariants = cva(
  "mb-2 flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function EmptyMedia({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof emptyMediaVariants>) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={cn(emptyMediaVariants({ variant, className }))}
      {...props}
    />
  )
}

function EmptyTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-title"
      className={cn(
        "font-heading text-lg font-medium tracking-tight",
        className
      )}
      {...props}
    />
  )
}

function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <div
      data-slot="empty-description"
      className={cn(
        "text-sm/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        className
      )}
      {...props}
    />
  )
}

function EmptyContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-content"
      className={cn(
        "flex w-full max-w-sm min-w-0 flex-col items-center gap-4 text-sm text-balance",
        className
      )}
      {...props}
    />
  )
}

export {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
}
