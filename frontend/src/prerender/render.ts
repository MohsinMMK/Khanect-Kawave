import { createElement, type ReactNode } from "react"
import { renderToString } from "react-dom/server"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router"

import {
  LANDING_FAQ_GROUPS,
  LANDING_FEATURES,
  LANDING_SCREENS,
  LANDING_STEPS,
} from "@/features/landing/landing-content"
import { LandingPage } from "@/features/landing/landing-page"
import {
  LEGAL_CONTACT_EMAIL,
  PRIVACY_POLICY,
  TERMS_OF_SERVICE,
} from "@/features/legal/legal-content"
import { LegalPage } from "@/features/legal/legal-page"
import { loadMessages } from "@/lib/i18n/i18n"
import {
  APP_TITLE,
  PUBLIC_PAGES,
  SITE_URL,
  type PublicPage,
} from "@/lib/public-pages"
import { PublicPageRoot } from "@/prerender/public-page-root"

/**
 * Draws the public pages to HTML at build time, for `qa/prerender.ts`. Only
 * that build step imports this file; the app never loads it.
 */

export { APP_TITLE, PUBLIC_PAGES, SITE_URL }

const SCREENS: Record<PublicPage["path"], () => ReactNode> = {
  "/": () => createElement(LandingPage),
  "/privacy": () => createElement(LegalPage, { content: PRIVACY_POLICY }),
  "/terms": () => createElement(LegalPage, { content: TERMS_OF_SERVICE }),
}

/** The page as the shell frames it when signed out (`components/app-shell.tsx`). */
export async function renderPage(path: PublicPage["path"]): Promise<string> {
  // The landing pictures' words.
  await loadMessages("art", "en")
  const root = createRootRoute({
    component: () =>
      createElement(
        "div",
        { className: "min-h-svh bg-background text-foreground" },
        createElement(Outlet)
      ),
  })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path,
        component: SCREENS[path],
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  return renderToString(createElement(PublicPageRoot, { router }))
}

const ORGANIZATION = {
  "@type": "Organization",
  "@id": "https://khanect.com/#organization",
  name: "Khanect AI",
  url: "https://khanect.com/",
  email: LEGAL_CONTACT_EMAIL,
}

const questions = LANDING_FAQ_GROUPS.flatMap((group) => group.questions)

/**
 * schema.org facts for one page. Each repeats what the page itself shows: no
 * price, rating or review until real ones exist.
 */
export function structuredData(page: PublicPage): object {
  const url = SITE_URL + page.path
  const site = { "@id": `${SITE_URL}/#website` }
  const webPage = {
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: page.title,
    description: page.description,
    inLanguage: "en",
    isPartOf: site,
  }
  if (page.path !== "/")
    return { "@context": "https://schema.org", "@graph": [webPage] }
  return {
    "@context": "https://schema.org",
    "@graph": [
      ORGANIZATION,
      {
        "@type": "WebSite",
        ...site,
        name: APP_TITLE,
        alternateName: "Kawave",
        url,
        inLanguage: "en",
        publisher: { "@id": ORGANIZATION["@id"] },
      },
      { ...webPage, about: { "@id": `${SITE_URL}/#software` } },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: APP_TITLE,
        url,
        description: page.description,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Any modern web browser",
        featureList: LANDING_FEATURES.map((feature) => feature.title),
        image: `${SITE_URL}/share.png`,
        publisher: { "@id": ORGANIZATION["@id"] },
        sameAs: "https://khanect.com/kawave",
      },
      {
        "@type": "FAQPage",
        "@id": `${url}#faq`,
        isPartOf: { "@id": webPage["@id"] },
        mainEntity: questions.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
        })),
      },
    ],
  }
}

/** Text that must be in a page's HTML before any script runs. */
export function requiredText(path: PublicPage["path"]): string[] {
  if (path === "/privacy")
    return PRIVACY_POLICY.sections.map((section) => section.heading)
  if (path === "/terms")
    return TERMS_OF_SERVICE.sections.map((section) => section.heading)
  return [
    ...LANDING_FEATURES.map((feature) => feature.description),
    ...questions.flatMap((item) => [item.question, item.answer]),
  ]
}

/** `/llms.txt`: the landing page as plain text for AI assistants. */
export function llmsText(): string {
  const list = (items: readonly { title: string; description: string }[]) =>
    items.map((item) => `- **${item.title}:** ${item.description}`)
  return [
    `# ${APP_TITLE}`,
    "",
    `> ${PUBLIC_PAGES[0]!.description}`,
    "",
    "Kawave is made by Khanect (https://khanect.com). It runs in the browser; there is nothing to install.",
    "",
    "## What it does",
    "",
    ...list(LANDING_FEATURES),
    "",
    "## Where it runs",
    "",
    ...list(LANDING_SCREENS),
    "",
    "## How it works",
    "",
    ...list(LANDING_STEPS),
    "",
    "## Questions",
    "",
    ...questions.flatMap((item) => [
      `### ${item.question}`,
      "",
      item.answer,
      "",
    ]),
    "## Pages",
    "",
    `- [Overview](${SITE_URL}/): features, screens, how it works and questions`,
    `- [Get started](${SITE_URL}/signup): set up a shop`,
    `- [Privacy policy](${SITE_URL}/privacy)`,
    `- [Terms of service](${SITE_URL}/terms)`,
    "- [Khanect's page about Kawave](https://khanect.com/kawave)",
    "",
    `Contact: ${LEGAL_CONTACT_EMAIL}`,
    "",
  ].join("\n")
}
