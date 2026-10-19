import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"

import {
  MarketingBrand,
  MarketingHeader,
  MarketingThemeToggle,
} from "@/components/marketing"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n/i18n"

/**
 * The Console is an account-style page outside the shop workspace: the same
 * edgeless header as the other account pages, with a way back to the app,
 * then the shops register as wide as the site header. The inner padding
 * matches the app shell's, so the shared workspace header lines up as it
 * does in the shop workspace. It brings its own `<main id="main">`, so the
 * shell adds only the skip link (`isConsolePage` in `lib/public-routes.ts`).
 */
export function ConsolePageFrame({ children }: { children: ReactNode }) {
  const t = useT()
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
            <MarketingThemeToggle />
            <Button
              role="link"
              nativeButton={false}
              variant="outline"
              render={<Link to="/" />}
            >
              {t("console.backToApp")}
            </Button>
          </>
        }
      />
      <main
        id="main"
        tabIndex={-1}
        className="page-frame mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 outline-none sm:px-6"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-6 sm:py-2 xl:px-4">
          {children}
        </div>
      </main>
    </div>
  )
}
