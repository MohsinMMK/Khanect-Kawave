import { RouterProvider, type AnyRouter } from "@tanstack/react-router"

import { ThemeProvider } from "@/components/theme-provider"

/** A public page with the providers it needs, for the build (`render.ts`). */
export function PublicPageRoot({ router }: { router: AnyRouter }) {
  return (
    <ThemeProvider defaultTheme="light">
      <RouterProvider router={router} />
    </ThemeProvider>
  )
}
