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
        // The preset's hover is primary/80, which leaves white text at 3.5:1
        // on the cyan theme; darkening keeps it above 4.5:1 (WCAG AA).
        default:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary),black_12%)]",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-transparent dark:hover:bg-input/30",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        // Removable applied-filter chip; fades in when the filter is applied.
        "filter-chip":
          "animate-in bg-secondary text-secondary-foreground duration-(--duration-moderate) ease-(--ease-enter) fade-in-0 zoom-in-95 hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
        // A collapsed field (header search) with the InputGroup fill, so it reads as the field it opens.
        field:
          "bg-input/50 text-muted-foreground hover:bg-input/80 hover:text-foreground aria-expanded:bg-input/80 aria-expanded:text-foreground",
        // Inline field help: 24px visual control, 44px pointer target without enlarging the label row.
        "field-help":
          "relative text-muted-foreground before:absolute before:-inset-2.5 hover:bg-muted hover:text-foreground",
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
        // A read value in a label and value row that turns into its field on
        // click (record side sheets).
        "inline-edit-start":
          "max-w-full min-w-0 shrink justify-start rounded-lg text-start font-normal [overflow-wrap:anywhere] whitespace-pre-line text-foreground hover:bg-muted dark:hover:bg-muted/50",
        // A one-tap action in a record header's chip row (Sale, Invoice,
        // Call on the customer sheet): the open register view tab's pill, so
        // the row reads like the Customers page's List and Board.
        "view-chip":
          "bg-muted text-foreground hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_6%)] aria-expanded:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_6%)]",
        // A record's profile picture that opens its profile editor (the
        // customer sheet header): a ring on hover or while open, no fill; a
        // 44px pointer target around the 32px picture.
        "avatar-trigger":
          "relative rounded-full bg-transparent p-0 before:absolute before:-inset-1.5 hover:ring-2 hover:ring-border aria-expanded:ring-2 aria-expanded:ring-ring/50",
      },
      size: {
        "receipt-code": "size-20 p-2",
        "receipt-code-responsive":
          "aspect-square h-auto w-full p-2 print:size-20",
        // Preset sizes, with the 44px touch height below 768px (DESIGN.md).
        default:
          "h-9 gap-1.5 px-3 has-data-[icon=inline-end]:pe-2.5 has-data-[icon=inline-start]:ps-2.5 max-md:h-11",
        xs: "h-6 gap-1 px-2.5 text-xs has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2 max-md:relative max-md:after:absolute max-md:after:-inset-2.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1 px-3 has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2 max-md:h-11 max-md:min-w-11",
        // A labelled view-row button (the reports Period): an icon alone only when
        // the row's labels would not fit on one line (useFitLabels marks the
        // row; the label span carries `in-data-[labels=icons]:hidden`); a
        // 44px target on phones, like the view chips beside it.
        "fit-label":
          "h-8 gap-1.5 px-3 in-data-[labels=icons]:size-8 in-data-[labels=icons]:px-0 max-md:h-11 max-md:in-data-[labels=icons]:size-11",
        lg: "h-10 gap-1.5 px-4 has-data-[icon=inline-end]:pe-3 has-data-[icon=inline-start]:ps-3 max-md:h-11",
        "header-action": "h-10 min-w-11 gap-2 px-2.5 max-md:h-11 md:px-3",
        "text-link": "h-auto gap-1 px-0",
        // A link inside a sentence (an error line's Retry): the sentence's
        // own type size, on its baseline, always underlined so it is not
        // told apart by colour alone.
        "inline-link":
          "h-auto gap-1 px-0 align-baseline text-[length:inherit] underline",
        "menu-row": "min-h-11 w-full gap-2.5 px-2.5 md:min-h-10",
        "summary-card":
          "h-auto min-h-16 w-full gap-1 p-3 max-sm:gap-0.5 max-sm:p-2",
        icon: "size-9 max-md:size-11",
        // Keeps its 24px look on phones; an invisible 44px hit area (owner N1).
        "icon-xs":
          "size-6 max-md:relative max-md:after:absolute max-md:after:-inset-2.5 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 max-md:size-11",
        "icon-lg": "size-10 max-md:size-11",
        // A 28px header button; an invisible 44px-tall hit area on phones.
        "column-sort":
          "-mx-1 h-7 gap-1 px-1 max-md:relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2 [&_svg:not([class*='size-'])]:size-3.5",
        "inline-edit-start":
          "-ms-2 h-auto min-h-8 gap-1.5 px-2 py-1 max-md:min-h-11",
        // Matches a register view tab in the 44px view row; a 44px target
        // on phones (DESIGN touch height).
        "view-chip": "h-8 gap-2 px-2.5 max-md:h-11 max-md:px-3.5",
        // Matches Avatar `default`, the record header's picture.
        avatar: "size-8",
        // Matches Avatar `hero`, the picture under a full record page's header.
        "avatar-hero": "size-16",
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
