import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-4xl border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        "receipt-code":
          "rounded-lg border-border bg-white text-black hover:bg-white print:focus-visible:border-border print:focus-visible:ring-0",
        default:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary),black_12%)]",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-transparent dark:hover:bg-input/30",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        // Removable applied-filter chip; fades in when the filter is applied.
        "filter-chip":
          "animate-in bg-secondary text-secondary-foreground duration-200 fade-in-0 zoom-in-95 hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        // A collapsed field (header search) with the InputGroup fill, so it reads as the field it opens.
        field:
          "bg-input/50 text-muted-foreground hover:bg-input/80 hover:text-foreground aria-expanded:bg-input/80 aria-expanded:text-foreground",
        // Inline field help: 24px visual control, 44px pointer target without enlarging the label row.
        "field-help":
          "relative text-muted-foreground before:absolute before:-inset-2.5 hover:bg-muted hover:text-foreground",
        // Secondary register controls (+ View, Filters, Display): a faint
        // outline and muted text, so the open view and records stay first.
        quiet:
          "border-border/60 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
        // Solid light button on a primary-coloured panel (landing hero).
        "on-primary":
          "bg-primary-foreground text-primary hover:bg-[color-mix(in_oklch,var(--primary-foreground),var(--primary)_8%)]",
        "menu-row":
          "justify-start rounded-2xl bg-transparent text-foreground hover:bg-accent focus-visible:bg-accent aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground",
        // Register summary card that doubles as a pressed filter (aria-pressed).
        "summary-card":
          "flex-col items-stretch justify-start rounded-2xl border-border bg-background text-start whitespace-normal hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:ring-1 aria-pressed:ring-primary dark:bg-transparent dark:hover:bg-input/30 dark:aria-pressed:bg-primary/15",
        // A sortable column heading: keeps the heading's own type and colour,
        // with no fill on hover (headings are labels, not records).
        "column-sort":
          "rounded-lg font-[inherit] text-[length:inherit] text-inherit",
        // A read value that turns into its field on click (record side panels).
        "inline-edit":
          "max-w-full justify-end rounded-lg text-end font-normal break-words whitespace-normal text-foreground hover:bg-muted dark:hover:bg-muted/50",
      },
      size: {
        "receipt-code": "size-20 p-2",
        "receipt-code-responsive":
          "aspect-square h-auto w-full p-2 print:size-20",
        default:
          "h-9 gap-1.5 px-3 has-data-[icon=inline-end]:pe-2.5 has-data-[icon=inline-start]:ps-2.5 max-md:h-11",
        xs: "h-6 gap-1 px-2.5 text-xs has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1 px-3 has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2",
        // Icon button on phones that shows its text label from the tablet
        // breakpoint (the label span carries `max-md:hidden`).
        "label-from-md": "h-9 gap-1.5 px-3 max-md:size-11 max-md:px-0",
        lg: "h-10 gap-1.5 px-4 has-data-[icon=inline-end]:pe-3 has-data-[icon=inline-start]:ps-3 max-md:h-11",
        // Full-width submit of a short account form; matches Input `lg`.
        "account-submit": "h-11 gap-1.5 px-5 text-base",
        "header-action": "h-10 min-w-11 gap-2 px-2.5 max-md:h-11 md:px-3",
        "header-status":
          "h-10 w-9 min-w-11 gap-2 px-0 max-md:size-11 md:w-auto md:min-w-0 md:px-3",
        "text-link": "h-auto gap-1 px-0",
        "password-toggle": "h-9 gap-1 px-2 max-md:h-11",
        "menu-row": "min-h-11 w-full gap-2.5 px-2.5 md:min-h-10",
        "summary-card":
          "h-auto min-h-16 w-full gap-1 p-3 max-sm:gap-0.5 max-sm:p-2",
        // Icon over a short label in a record's one-tap action row
        // (sale, invoice, call, email on the customer sheet).
        "quick-action":
          "h-auto min-h-16 w-full flex-col gap-1 px-1 py-2.5 text-xs",
        icon: "size-9 max-md:size-11",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8",
        "icon-lg": "size-10 max-md:size-11",
        "column-sort":
          "-mx-1 h-7 gap-1 px-1 [&_svg:not([class*='size-'])]:size-3.5",
        "inline-edit": "-me-2 h-auto min-h-8 gap-1.5 px-2 py-1 max-md:min-h-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
