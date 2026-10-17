import { Link } from "@tanstack/react-router"

import {
  MarketingArticle,
  MarketingArticleList,
  MarketingArticleSection,
  MarketingBrand,
  MarketingFooter,
  MarketingHeader,
  MarketingThemeToggle,
} from "@/components/marketing"
import { Button } from "@/components/ui/button"

import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_UPDATED,
  type LegalDocument,
} from "./legal-content"

const COPYRIGHT_YEAR = new Date().getFullYear()

/**
 * Public reading page for the privacy policy and terms. It shares the
 * landing page's header and footer and, like the landing page, brings its
 * own `<main>` (docs/workspaces.md "Public landing page").
 */
export function LegalPage({ content }: { content: LegalDocument }) {
  return (
    <div className="flex min-h-svh flex-col">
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
              variant="ghost"
              render={<Link to="/login" />}
            >
              Sign in
            </Button>
          </>
        }
      />
      <main id="main" tabIndex={-1} className="outline-none">
        <MarketingArticle
          title={content.title}
          summary={content.summary}
          meta={`Last updated ${LEGAL_UPDATED}`}
          footnote={
            <>
              Questions? Email{" "}
              <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>
                {LEGAL_CONTACT_EMAIL}
              </a>
              .
            </>
          }
        >
          {content.sections.map((section) => (
            <MarketingArticleSection
              key={section.id}
              id={section.id}
              heading={section.heading}
            >
              {section.paragraphs?.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              {section.items ? (
                <MarketingArticleList items={section.items} />
              ) : null}
              {section.after?.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </MarketingArticleSection>
          ))}
        </MarketingArticle>
      </main>
      <MarketingFooter>
        <p>© {COPYRIGHT_YEAR} Khanect · kawave.khanect.com</p>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            <li>
              <Link to="/" className="hover:text-foreground">
                Home
              </Link>
            </li>
            <li>
              <Link
                to="/privacy"
                className="hover:text-foreground"
                activeProps={{ "aria-current": "page" }}
              >
                Privacy
              </Link>
            </li>
            <li>
              <Link
                to="/terms"
                className="hover:text-foreground"
                activeProps={{ "aria-current": "page" }}
              >
                Terms
              </Link>
            </li>
          </ul>
        </nav>
      </MarketingFooter>
    </div>
  )
}
