"use client"

import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import {
  ArrowLeft01Icon,
  ArrowLeftDoubleIcon,
  ArrowRight01Icon,
  ArrowRightDoubleIcon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type * as React from "react"
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui/button"

export function Pagination({
  className,
  ...props
}: React.ComponentProps<"nav">): React.ReactElement {
  return (
    <nav
      aria-label="pagination"
      className={cn("mx-auto flex w-full justify-center", className)}
      data-slot="pagination"
      {...props}
    />
  )
}

export function PaginationContent({
  className,
  ...props
}: React.ComponentProps<"ul">): React.ReactElement {
  return (
    <ul
      className={cn("flex flex-row items-center gap-1", className)}
      data-slot="pagination-content"
      {...props}
    />
  )
}

export function PaginationItem({
  ...props
}: React.ComponentProps<"li">): React.ReactElement {
  return <li data-slot="pagination-item" {...props} />
}

export type PaginationLinkProps = {
  isActive?: boolean
  size?: React.ComponentProps<typeof Button>["size"]
} & useRender.ComponentProps<"a">

export function PaginationLink({
  className,
  isActive,
  size = "icon",
  render,
  ...props
}: PaginationLinkProps): React.ReactElement {
  const defaultProps = {
    "aria-current": isActive ? ("page" as const) : undefined,
    className: render
      ? className
      : cn(
          buttonVariants({
            size,
            variant: isActive ? "outline" : "ghost",
          }),
          className
        ),
    "data-active": isActive,
    "data-slot": "pagination-link",
  }

  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(defaultProps, props),
    render,
  })
}

/**
 * A page control that acts in place (a real button), for a table pager: the
 * current page is `aria-current="page"`. `PaginationLink` is for pages that
 * have an address.
 */
export function PaginationButton({
  className,
  isActive,
  size = "icon-sm",
  ...props
}: { isActive?: boolean } & Omit<
  React.ComponentProps<typeof Button>,
  "variant"
>): React.ReactElement {
  return (
    <Button
      aria-current={isActive ? "page" : undefined}
      className={cn("tabular-nums", className)}
      data-active={isActive}
      data-slot="pagination-button"
      size={size}
      type="button"
      variant={isActive ? "outline" : "ghost"}
      {...props}
    />
  )
}

/** Jumps to the first page; the arrows turn over in right-to-left text. */
export function PaginationFirst({
  label,
  ...props
}: Omit<React.ComponentProps<typeof PaginationButton>, "children"> & {
  label: string
}): React.ReactElement {
  return (
    <PaginationButton aria-label={label} {...props}>
      <HugeiconsIcon
        aria-hidden="true"
        className="rtl:rotate-180"
        icon={ArrowLeftDoubleIcon}
        strokeWidth={2}
      />
    </PaginationButton>
  )
}

/** Jumps to the last page. */
export function PaginationLast({
  label,
  ...props
}: Omit<React.ComponentProps<typeof PaginationButton>, "children"> & {
  label: string
}): React.ReactElement {
  return (
    <PaginationButton aria-label={label} {...props}>
      <HugeiconsIcon
        aria-hidden="true"
        className="rtl:rotate-180"
        icon={ArrowRightDoubleIcon}
        strokeWidth={2}
      />
    </PaginationButton>
  )
}

export function PaginationPrevious({
  className,
  text = "Previous",
  ...props
}: React.ComponentProps<typeof PaginationLink> & {
  text?: string
}): React.ReactElement {
  return (
    <PaginationLink
      aria-label="Go to previous page"
      className={cn("max-sm:aspect-square max-sm:p-0", className)}
      size="default"
      {...props}
    >
      <HugeiconsIcon
        className="sm:-ms-1 rtl:rotate-180"
        icon={ArrowLeft01Icon}
        strokeWidth={2}
      />
      <span className="max-sm:hidden">{text}</span>
    </PaginationLink>
  )
}

export function PaginationNext({
  className,
  text = "Next",
  ...props
}: React.ComponentProps<typeof PaginationLink> & {
  text?: string
}): React.ReactElement {
  return (
    <PaginationLink
      aria-label="Go to next page"
      className={cn("max-sm:aspect-square max-sm:p-0", className)}
      size="default"
      {...props}
    >
      <span className="max-sm:hidden">{text}</span>
      <HugeiconsIcon
        className="sm:-me-1 rtl:rotate-180"
        icon={ArrowRight01Icon}
        strokeWidth={2}
      />
    </PaginationLink>
  )
}

export function PaginationEllipsis({
  className,
  ...props
}: React.ComponentProps<"span">): React.ReactElement {
  return (
    <span
      aria-hidden
      className={cn("flex min-w-7 justify-center", className)}
      data-slot="pagination-ellipsis"
      {...props}
    >
      <HugeiconsIcon
        className="size-5 sm:size-4"
        icon={MoreHorizontalIcon}
        strokeWidth={2}
      />
      <span className="sr-only">More pages</span>
    </span>
  )
}
