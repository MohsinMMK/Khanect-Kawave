import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

import { Separator } from "@/components/ui/separator"

function ItemGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      role="list"
      data-slot="item-group"
      className={cn(
        "group/item-group flex w-full flex-col gap-4 has-data-[size=sm]:gap-2.5 has-data-[size=xs]:gap-2",
        className
      )}
      {...props}
    />
  )
}

function ItemSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="item-separator"
      orientation="horizontal"
      className={cn("my-2", className)}
      {...props}
    />
  )
}

const itemVariants = cva(
  "group/item flex w-full flex-wrap items-center rounded-lg border text-sm transition-colors duration-(--duration-instant) outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/24 [a]:transition-colors [a]:hover:bg-muted",
  {
    variants: {
      variant: {
        default: "border-transparent",
        outline: "border-border",
        muted: "border-transparent bg-muted/72",
        // A row of a divided list in a panel: the list draws the edges, so
        // the row has no corners or border.
        "list-row": "flex-nowrap rounded-none border-0 text-start",
        // A row among others in a Settings group: it draws the line under
        // itself, which the transparent border of the default would hide.
        "group-row": "rounded-none border-0 border-border not-last:border-b",
      },
      size: {
        default: "gap-3.5 px-4 py-3.5",
        sm: "gap-3.5 px-3.5 py-3",
        xs: "gap-2.5 px-3 py-2.5 in-data-[slot=dropdown-menu-content]:p-0",
        list: "gap-4 px-3.5 py-3",
        // List rows: inset in a bordered panel, or flush under a panel title.
        row: "gap-3 px-4 py-3",
        "row-flush": "gap-3 py-3",
      },
      // Item rendered as a button: links already wash through [a]:hover:bg-muted.
      interactive: {
        none: "",
        button: "text-start hover:bg-muted focus-visible:bg-muted",
        // A flush row under a panel title: the text turns primary on hover
        // and while it is the chosen row.
        text: "hover:text-primary disabled:pointer-events-none aria-pressed:text-primary",
      },
      reducedMotion: {
        false: "",
        true: "motion-reduce:transition-none",
      },
    },
    compoundVariants: [
      // An inset row's focus ring sits inside it, clear of the panel edge; a
      // flush row has no side padding, so its ring stays outside the text.
      { variant: "list-row", size: "row", class: "focus-visible:ring-inset" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
      interactive: "none",
      reducedMotion: false,
    },
  }
)

function Item({
  className,
  variant = "default",
  size = "default",
  interactive,
  reducedMotion,
  render,
  ...props
}: useRender.ComponentProps<"div"> & VariantProps<typeof itemVariants>) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(
          itemVariants({ variant, size, interactive, reducedMotion, className })
        ),
      },
      props
    ),
    render,
    state: {
      slot: "item",
      variant,
      size,
    },
  })
}

const itemMediaVariants = cva(
  "flex shrink-0 items-center justify-center gap-2 group-has-data-[slot=item-description]/item:translate-y-0.5 group-has-data-[slot=item-description]/item:self-start [&_svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "[&_svg:not([class*='size-'])]:size-4",
        "action-icon":
          "rounded-lg bg-muted p-2.5 [&_svg:not([class*='size-'])]:size-4",
        image:
          "size-10 overflow-hidden rounded-lg group-data-[size=sm]/item:size-8 group-data-[size=xs]/item:size-6 group-data-[size=xs]/item:rounded-md [&_img]:size-full [&_img]:object-cover",
        /** A numbered checklist step; it turns into a tick when the row is done. */
        step: "size-6 rounded-full border text-xs tabular-nums group-data-done/item:border-transparent group-data-done/item:text-success",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function ItemMedia({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof itemMediaVariants>) {
  return (
    <div
      data-slot="item-media"
      data-variant={variant}
      className={cn(itemMediaVariants({ variant, className }))}
      {...props}
    />
  )
}

function ItemContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-content"
      className={cn(
        "flex flex-1 flex-col gap-1 group-data-[size=xs]/item:gap-0.5 [&+[data-slot=item-content]]:flex-none",
        className
      )}
      {...props}
    />
  )
}

function ItemTitle({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & {
  variant?: "default" | "multiline"
}) {
  return (
    <div
      data-slot="item-title"
      data-variant={variant}
      className={cn(
        "line-clamp-1 flex w-fit items-center gap-2 text-sm leading-snug font-medium underline-offset-4",
        variant === "multiline" && "line-clamp-none",
        className
      )}
      {...props}
    />
  )
}

function ItemDescription({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"p"> & {
  variant?: "default" | "multiline"
}) {
  return (
    <p
      data-slot="item-description"
      data-variant={variant}
      className={cn(
        "line-clamp-2 text-start text-sm font-normal text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        variant === "multiline" && "line-clamp-none",
        className
      )}
      {...props}
    />
  )
}

function ItemActions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-actions"
      className={cn("flex items-center gap-2", className)}
      {...props}
    />
  )
}

function ItemHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-header"
      className={cn(
        "flex basis-full items-center justify-between gap-2",
        className
      )}
      {...props}
    />
  )
}

function ItemFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="item-footer"
      className={cn(
        "flex basis-full items-center justify-between gap-2",
        className
      )}
      {...props}
    />
  )
}

export {
  Item,
  ItemMedia,
  ItemContent,
  ItemActions,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
  ItemDescription,
  ItemHeader,
  ItemFooter,
}
