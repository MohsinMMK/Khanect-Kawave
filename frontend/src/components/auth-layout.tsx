import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Moon02Icon, Sun01Icon } from "@hugeicons/core-free-icons"

import {
  MarketingAppPreview,
  MarketingBrand,
  MarketingHeader,
} from "@/components/marketing"
import { Button } from "@/components/ui/button"
import { useTheme } from "@/components/theme-provider"
import { WorkspaceTitle } from "@/components/workspace-heading"
import {
  LANDING_PREVIEW_INVOICES,
  LANDING_PREVIEW_TOTALS,
} from "@/features/landing/landing-content"

/**
 * Account pages (sign in, sign up, setup, invites, password reset) share the
 * public landing look: the same edgeless header with the Kawave mark, the
 * form on the start side and, from `lg`, the primary panel with the invoices
 * preview running off its end and bottom edges.
 *
 * `sign-in` is the bare form: the heading is for screen readers only and the
 * column is centred. Other pages keep a visible heading and a top-aligned
 * column so tab panels and errors grow downward without recentring.
 */
export function AuthLayout({
  title,
  description,
  children,
  navigation,
  variant = "default",
}: {
  title: string
  description?: string
  children: ReactNode
  navigation?: ReactNode
  variant?: "default" | "sign-in"
}) {
  const signIn = variant === "sign-in"

  const { resolvedTheme, setTheme } = useTheme()

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <MarketingHeader
        brand={
          <Link to="/" className="min-w-0 outline-offset-4">
            <MarketingBrand />
          </Link>
        }
        actions={
          <>
            {navigation}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
              onClick={() =>
                setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
            >
              <HugeiconsIcon
                icon={resolvedTheme === "dark" ? Sun01Icon : Moon02Icon}
                aria-hidden="true"
              />
            </Button>
          </>
        }
      />
      <div className="mx-auto flex w-full max-w-[96rem] flex-1 gap-4 px-2 pb-2 sm:px-4 sm:pb-4">
        <section
          className={cn(
            "flex min-w-0 flex-1 justify-center px-4 sm:px-8 lg:w-1/2 lg:flex-none",
            signIn && "items-center"
          )}
        >
          <div
            className={cn(
              "flex w-full max-w-sm flex-col gap-6",
              signIn ? "py-12 lg:pb-24" : "pt-10 pb-8 sm:pt-12 lg:pt-20"
            )}
          >
            {signIn ? (
              <h1 className="sr-only">{title}</h1>
            ) : (
              <div className="flex flex-col gap-2">
                <WorkspaceTitle>{title}</WorkspaceTitle>
                {description ? (
                  <p className="text-sm text-muted-foreground">{description}</p>
                ) : null}
              </div>
            )}
            {children}
          </div>
        </section>
        <aside className="relative isolate hidden min-h-[40rem] w-1/2 flex-col gap-10 overflow-hidden rounded-4xl bg-primary text-primary-foreground lg:flex">
          <div className="flex flex-col gap-4 px-12 pt-16 xl:px-16">
            <p className="font-heading text-5xl leading-none font-medium tracking-tight text-balance xl:text-6xl">
              Your shop.
              <br />
              Your next chapter.
            </p>
            <p className="text-lg text-primary-foreground/80">
              Sales · Stock · Accounts
            </p>
          </div>
          {/* Wider than the panel and pinned to the bottom, so it always
              runs off the end and bottom edges like the landing hero. */}
          <div className="mt-auto ps-12 xl:ps-16">
            <MarketingAppPreview
              size="compact"
              label="Example of the Kawave invoices screen, with made-up invoices"
              totals={LANDING_PREVIEW_TOTALS}
              invoices={LANDING_PREVIEW_INVOICES}
            />
          </div>
        </aside>
      </div>
    </div>
  )
}
