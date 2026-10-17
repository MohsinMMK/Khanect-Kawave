import { ThemeProvider } from "@/components/theme-provider"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"

import {
  LEGAL_CONTACT_EMAIL,
  type LegalDocument,
  PRIVACY_POLICY,
  TERMS_OF_SERVICE,
} from "./legal-content"
import { LegalPage } from "./legal-page"

function renderLegal(path: "/privacy" | "/terms", content: LegalDocument) {
  const root = createRootRoute({
    component: () => (
      <ThemeProvider>
        <Outlet />
      </ThemeProvider>
    ),
  })
  const page = createRoute({
    getParentRoute: () => root,
    path,
    component: () => <LegalPage content={content} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  return render(<RouterProvider router={router} />)
}

describe("LegalPage", () => {
  it("shows the privacy policy with every section and the Google data terms", async () => {
    renderLegal("/privacy", PRIVACY_POLICY)
    expect(
      await screen.findByRole("heading", { level: 1, name: "Privacy Policy" })
    ).toBeInTheDocument()
    for (const section of PRIVACY_POLICY.sections)
      expect(
        screen.getByRole("heading", { level: 2, name: section.heading })
      ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Google API Services User Data Policy, including the Limited Use requirements/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole("main")).toBeInTheDocument()
  })

  it("shows the terms, the contact email and links between the two pages", async () => {
    renderLegal("/terms", TERMS_OF_SERVICE)
    expect(
      await screen.findByRole("heading", { level: 1, name: "Terms of Service" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: LEGAL_CONTACT_EMAIL })
    ).toHaveAttribute("href", `mailto:${LEGAL_CONTACT_EMAIL}`)
    const footer = screen.getByRole("navigation", { name: "Footer" })
    expect(
      within(footer).getByRole("link", { name: "Privacy" })
    ).toHaveAttribute("href", "/privacy")
    expect(within(footer).getByRole("link", { name: "Terms" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })
})
