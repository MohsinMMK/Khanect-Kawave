import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { Moon02Icon, Sun01Icon } from "@hugeicons/core-free-icons"

import { AccountHelp } from "@/components/account-fields"
import { Button } from "@/components/ui/button"
import { useTheme } from "@/components/theme-provider"

export function AuthLayout({
  title,
  description,
  children,
  navigation,
}: {
  title: string
  description: string
  children: ReactNode
  navigation?: ReactNode
}) {
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <div className="grid min-h-svh lg:grid-cols-5">
      <aside className="hidden flex-col justify-between gap-8 bg-muted px-12 py-10 lg:col-span-2 lg:flex">
        <Link
          to="/login"
          className="w-fit font-heading text-lg font-semibold tracking-tight outline-offset-4"
        >
          Khanect Kawave
        </Link>
        <div className="flex flex-col gap-6 py-12">
          <h2 className="max-w-sm font-heading text-4xl leading-tight font-semibold tracking-tight">
            Your business.
            <br />
            Your next chapter.
          </h2>
          <p className="text-sm text-muted-foreground">
            Sales · Stock · Accounts
          </p>
        </div>
        <p className="text-xs text-muted-foreground">kawave.khanect.com</p>
      </aside>
      <section className="flex min-w-0 flex-col px-6 py-6 sm:px-10 lg:col-span-3 lg:px-12 lg:py-10">
        <div className="flex items-center justify-between gap-2 lg:justify-end lg:gap-3">
          <Link
            to="/login"
            className="min-w-0 font-heading text-sm font-semibold tracking-tight outline-offset-4 sm:text-lg lg:hidden"
          >
            Khanect Kawave
          </Link>
          <div className="flex shrink-0 items-center gap-1 sm:gap-3">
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
          </div>
        </div>
        {/* Top-aligned account column: tab panels/errors grow downward, never recenter heading or tabs. */}
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col gap-6 pt-10 pb-8 sm:pt-12 lg:pt-16">
          <div className="flex items-center gap-3">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
              {title}
            </h1>
            <AccountHelp label="About account access">
              {description}
            </AccountHelp>
          </div>
          {children}
        </div>
      </section>
    </div>
  )
}
