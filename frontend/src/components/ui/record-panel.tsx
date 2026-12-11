import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const recordPanelVariants = cva("min-w-0", {
  variants: {
    variant: {
      outline: "rounded-2xl border border-border bg-background",
      muted: "rounded-2xl border border-transparent bg-muted/50",
      plain: "",
      // A Sell product card: no outline, on the sidebar's darker tone so
      // cards stand apart from the page (owner direction, 5 Dec 2026);
      // ringed while its add-on panel is open under it (data-open).
      item: "rounded-xl border border-transparent bg-sidebar transition-[border-color,box-shadow] data-[open=true]:border-primary data-[open=true]:ring-2 data-[open=true]:ring-primary/16 motion-reduce:transition-none",
    },
    size: {
      default: "text-sm",
      xs: "text-xs",
    },
    tone: {
      default: "",
      muted: "text-muted-foreground",
      soft: "text-foreground/80",
      subdued: "text-foreground/70",
    },
    padding: {
      none: "",
      sm: "p-3",
      default: "p-4",
      roomy: "p-5",
      row: "px-4 py-3",
      // Sell List row: a 48px photo and one control row inside 8px.
      rowTight: "p-2",
      // A Settings group's rows (owner decision, 12 Dec 2026): each direct
      // child is a padded row; a nested list or pair (data-flush) pads its
      // own rows; an empty live region takes no row.
      settingsRows:
        "*:min-w-0 *:px-4 *:py-3 *:empty:hidden [&>[data-flush]]:p-0",
      // Divided field rows (the checkout's panels): the first has no rule.
      fields: "px-4 pb-1 [&>*:first-child]:border-t-0",
      tile: "px-2 py-3 md:px-2 md:py-4",
      // Board column: no top padding, so a 44px heading row sits on the
      // same step as the view row above it and the sidebar rows beside it.
      column: "px-3 pb-3",
    },
    scroll: {
      none: "overflow-hidden",
      horizontal: "overflow-x-auto",
      auto: "overflow-auto",
    },
    spacing: {
      none: "",
      xs: "gap-1",
      tight: "gap-2",
      compact: "gap-3",
      default: "gap-4",
      summary: "gap-4 sm:gap-6",
      tile: "gap-2 md:gap-6",
      cartLine: "gap-x-3 gap-y-2",
    },
    interactive: {
      none: "",
      // Whole panel is a link or button: hover wash and a visible focus ring.
      true: "transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
      // Same, plus a primary-tinted border on hover (kanban cards).
      card: "transition-colors outline-none hover:border-primary/50 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
      // Home action tile: the wash also shows on focus, and the panel is flat from md up.
      tile: "transition-colors outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none md:bg-transparent",
      // Pick-one list row driven by data-selected.
      selectable:
        "cursor-pointer transition-colors hover:bg-muted/60 data-[selected=true]:border-primary data-[selected=true]:bg-primary/8",
      // Board column during a card drag, driven by data-drop (allowed or
      // refused) and data-over: a dashed primary edge marks where a card can
      // land, a dashed destructive edge marks a refused column under the card.
      dropTarget:
        "transition-colors data-[drop=allowed]:border-dashed data-[drop=allowed]:border-primary/40 data-[drop=allowed]:data-over:border-primary data-[drop=allowed]:data-over:bg-primary/5 data-[drop=refused]:data-over:border-dashed data-[drop=refused]:data-over:border-destructive/50 motion-reduce:transition-none",
      // Dashboard card while its dashboard is being arranged, driven by
      // data-editing, data-dragging (the card in hand) and data-over (where
      // it will land).
      arrange:
        "transition-[border-color,opacity] data-dragging:opacity-60 data-editing:border-primary/40 data-over:border-primary data-over:ring-2 data-over:ring-primary/24 motion-reduce:transition-none",
    },
    divided: { true: "divide-y divide-border", false: "" },
    layout: {
      none: "",
      // Home action tile: icon over the title on phones, a row with the
      // description and a trailing arrow from md up.
      task: "group flex min-h-20 flex-col items-center justify-center text-center md:min-h-22 md:flex-row md:justify-start md:text-start",
    },
  },
  defaultVariants: {
    variant: "outline",
    size: "default",
    tone: "default",
    padding: "none",
    scroll: "none",
    interactive: "none",
    layout: "none",
  },
})

/** Flat records/facts surface. Card remains reserved for full Card anatomy. */
export function RecordPanel({
  className,
  variant,
  size,
  tone,
  padding,
  scroll,
  spacing,
  interactive,
  divided,
  layout,
  render,
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof recordPanelVariants>) {
  return useRender({
    defaultTagName: "div",
    render,
    props: mergeProps<"div">(
      {
        className: cn(
          recordPanelVariants({
            variant,
            size,
            tone,
            padding,
            scroll,
            spacing,
            interactive,
            divided,
            layout,
          }),
          className
        ),
      },
      props
    ),
    state: { slot: "record-panel" },
  })
}
