"use client"

import { Field as FieldPrimitive } from "@base-ui/react/field"
import { cva, type VariantProps } from "class-variance-authority"
import type React from "react"
import { useMemo } from "react"
import { cn } from "@/lib/utils"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"

// The app's fields are plain groups: each control keeps its own id, label and
// error text, and nothing validates on blur. Base UI's own Field (root, item,
// control, validity) stays available below as FieldPrimitive for new code that
// wants its validation.

export function FieldSet({
  className,
  density = "default",
  ...props
}: React.ComponentProps<"fieldset"> & {
  density?: "default" | "compact" | "form"
}): React.ReactElement {
  return (
    <fieldset
      className={cn(
        "flex flex-col gap-6 has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3",
        density === "compact" && "gap-3",
        density === "form" && "gap-4",
        className
      )}
      data-density={density}
      data-slot="field-set"
      {...props}
    />
  )
}

export function FieldLegend({
  className,
  variant = "legend",
  ...props
}: React.ComponentProps<"legend"> & {
  variant?: "legend" | "label"
}): React.ReactElement {
  return (
    <legend
      className={cn(
        "mb-3 font-medium text-foreground data-[variant=label]:text-sm data-[variant=legend]:text-base",
        className
      )}
      data-slot="field-legend"
      data-variant={variant}
      {...props}
    />
  )
}

type FieldGroupProps = React.ComponentProps<"div"> & {
  density?: "default" | "compact" | "comfortable" | "form" | "form-compact"
  /**
   * `rows`: Settings rows under a group heading, separated by spacing only
   * (owner decision, 20 Oct 2026). `record-rows`: an add form's property lines,
   * close together like a database page's (owner decision, 13 Nov 2026).
   */
  layout?: "stack" | "responsive-two-column" | "rows" | "record-rows"
}

export function FieldGroup({
  className,
  density = "default",
  layout = "stack",
  ...props
}: FieldGroupProps): React.ReactElement {
  return (
    <div
      className={cn(
        "group/field-group @container/field-group flex w-full flex-col gap-7 data-[slot=checkbox-group]:gap-3 *:data-[slot=field-group]:gap-4",
        density === "compact" && "gap-3",
        density === "comfortable" && "gap-5",
        density === "form" && "gap-4 md:gap-6",
        density === "form-compact" && "gap-4 md:gap-5",
        layout === "responsive-two-column" && "grid sm:grid-cols-2",
        layout === "rows" && "gap-5",
        layout === "record-rows" && "gap-0.5",
        className
      )}
      data-density={density}
      data-layout={layout}
      data-slot="field-group"
      {...props}
    />
  )
}

const fieldVariants = cva(
  "group/field flex w-full min-w-0 gap-2 data-[invalid=true]:text-destructive-foreground",
  {
    defaultVariants: {
      orientation: "vertical",
    },
    variants: {
      orientation: {
        horizontal:
          "flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
        responsive:
          "flex-col *:w-full @md/field-group:flex-row @md/field-group:items-center @md/field-group:*:w-auto @md/field-group:has-[>[data-slot=field-content]]:items-start @md/field-group:*:data-[slot=field-label]:flex-auto [&>.sr-only]:w-auto @md/field-group:has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
        vertical: "flex-col *:w-full [&>.sr-only]:w-auto",
      },
    },
  }
)

export function Field({
  className,
  orientation = "vertical",
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof fieldVariants>): React.ReactElement {
  return (
    <div
      className={cn(fieldVariants({ orientation }), className)}
      data-orientation={orientation}
      data-slot="field"
      role="group"
      {...props}
    />
  )
}

export function FieldContent({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      className={cn(
        "group/field-content flex flex-1 flex-col gap-1 leading-snug",
        className
      )}
      data-slot="field-content"
      {...props}
    />
  )
}

export function FieldLabel({
  className,
  ...props
}: React.ComponentProps<typeof Label>): React.ReactElement {
  return (
    <Label
      className={cn(
        // A label that wraps a whole field (a choice card) takes the coss card
        // look: rounded border, filled when its radio or checkbox is checked.
        "group/field-label peer/field-label flex w-fit gap-2 group-data-[disabled=true]/field:opacity-64 has-data-checked:bg-accent/50 has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col has-[>[data-slot=field]]:rounded-lg has-[>[data-slot=field]]:border has-[>[data-slot=field]]:bg-background has-[>[data-slot=field]]:not-has-[:disabled,[data-disabled]]:hover:bg-accent/50 has-[>[data-slot=field]]:has-data-checked:border-primary/48 has-[>[data-slot=field]]:has-[:focus-visible]:border-ring has-[>[data-slot=field]]:has-[:focus-visible]:ring-[3px] has-[>[data-slot=field]]:has-[:focus-visible]:ring-ring/24 *:data-[slot=field]:p-4",
        className
      )}
      data-slot="field-label"
      {...props}
    />
  )
}

export function FieldTitle({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      className={cn(
        "flex w-fit items-center gap-2 text-sm font-medium group-data-[disabled=true]/field:opacity-64",
        className
      )}
      data-slot="field-label"
      {...props}
    />
  )
}

export function FieldSeparator({
  children,
  className,
  ...props
}: React.ComponentProps<"div"> & {
  children?: React.ReactNode
}): React.ReactElement {
  return (
    <div
      className={cn(
        "relative -my-2 h-5 text-sm group-data-[variant=outline]/field-group:-mb-2",
        className
      )}
      data-content={!!children}
      data-slot="field-separator"
      {...props}
    >
      <Separator className="absolute inset-0 top-1/2" />
      {children && (
        <span
          className="relative mx-auto block w-fit bg-background px-2 text-muted-foreground"
          data-slot="field-separator-content"
        >
          {children}
        </span>
      )}
    </div>
  )
}

export function FieldDescription({
  className,
  ...props
}: React.ComponentProps<"p">): React.ReactElement {
  return (
    <p
      className={cn(
        "text-start text-xs text-muted-foreground group-has-data-horizontal/field:text-balance [[data-variant=legend]+&]:-mt-1.5",
        "last:mt-0 nth-last-2:-mt-1",
        // In a property row the hint lines up with the field's text.
        "in-data-[slot=property-value]:px-3 in-data-[slot=property-value]:pb-1.5",
        "[&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        className
      )}
      data-slot="field-description"
      {...props}
    />
  )
}

export function FieldError({
  className,
  children,
  errors,
  ...props
}: React.ComponentProps<"div"> & {
  errors?: Array<{ message?: string } | undefined>
}): React.ReactElement | null {
  const content = useMemo(() => {
    if (children) {
      return children
    }

    if (!errors?.length) {
      return null
    }

    const uniqueErrors = [
      ...new Map(errors.map((error) => [error?.message, error])).values(),
    ]

    if (uniqueErrors.length === 1) {
      return uniqueErrors[0]?.message
    }

    return (
      <ul className="ms-4 flex list-disc flex-col gap-1">
        {uniqueErrors.map(
          (error, index) =>
            error?.message && <li key={index}>{error.message}</li>
        )}
      </ul>
    )
  }, [children, errors])

  if (!content) {
    return null
  }

  return (
    <div
      className={cn(
        "text-xs text-destructive-foreground in-data-[slot=property-value]:px-3 in-data-[slot=property-value]:pb-1.5",
        className
      )}
      data-slot="field-error"
      role="alert"
      {...props}
    >
      {content}
    </div>
  )
}

export function FieldItem({
  className,
  ...props
}: FieldPrimitive.Item.Props): React.ReactElement {
  return (
    <FieldPrimitive.Item
      className={cn("flex", className)}
      data-slot="field-item"
      {...props}
    />
  )
}

export const FieldControl: typeof FieldPrimitive.Control =
  FieldPrimitive.Control
export const FieldValidity: typeof FieldPrimitive.Validity =
  FieldPrimitive.Validity

export { FieldPrimitive }
