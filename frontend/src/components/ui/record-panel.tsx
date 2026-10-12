import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const recordPanelVariants = cva("min-w-0 text-sm", {
  variants: {
    variant: {
      outline: "rounded-2xl border border-border bg-background",
      muted: "rounded-2xl border border-transparent bg-muted/50",
      plain: "",
    },
    padding: {
      none: "",
      sm: "p-3",
      default: "p-4",
      roomy: "p-5",
      row: "px-4 py-3",
    },
    scroll: {
      none: "overflow-hidden",
      horizontal: "overflow-x-auto",
      auto: "overflow-auto",
    },
    spacing: {
      none: "",
      tight: "gap-2",
      compact: "gap-3",
      default: "gap-4",
      summary: "gap-4 sm:gap-6",
    },
    divided: { true: "divide-y divide-border", false: "" },
  },
  defaultVariants: { variant: "outline", padding: "none", scroll: "none" },
})

/** Flat records/facts surface. Card remains reserved for full Card anatomy. */
export function RecordPanel({
  className,
  variant,
  padding,
  scroll,
  spacing,
  divided,
  render,
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof recordPanelVariants>) {
  return useRender({
    defaultTagName: "div",
    render,
    props: mergeProps<"div">(
      {
        className: cn(
          recordPanelVariants({ variant, padding, scroll, spacing, divided }),
          className
        ),
      },
      props
    ),
    state: { slot: "record-panel" },
  })
}
