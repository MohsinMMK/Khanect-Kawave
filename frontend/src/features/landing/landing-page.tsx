import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  BarCode01Icon,
  CreditCardIcon,
  Globe02Icon,
  Moon02Icon,
  PrinterIcon,
  Sun01Icon,
} from "@hugeicons/core-free-icons"

import {
  MarketingAnnouncement,
  MarketingAppPreview,
  MarketingBrand,
  MarketingCallout,
  MarketingCtaPill,
  MarketingDisplay,
  MarketingFeature,
  MarketingFeatureGrid,
  MarketingFooter,
  MarketingHeader,
  MarketingHero,
  MarketingLead,
  MarketingSection,
  MarketingStrip,
} from "@/components/marketing"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

import {
  LANDING_FAQ,
  LANDING_FEATURES,
  LANDING_PREVIEW_INVOICES,
  LANDING_PREVIEW_TOTALS,
} from "./landing-content"

const SECTIONS = [
  { id: "features", label: "Features" },
  { id: "faq", label: "FAQ" },
] as const

const COPYRIGHT_YEAR = new Date().getFullYear()

/** Public front page of kawave.khanect.com for signed-out visitors. */
export function LandingPage() {
  return (
    <div className="flex min-h-svh flex-col">
      <LandingHeader />
      <main id="main" tabIndex={-1} className="flex flex-col outline-none">
        <Hero />
        <Features />
        <Faq />
        <MarketingCallout
          title="Ready to open the till?"
          description="Set up your shop in a few minutes. Your first sale can follow straight after."
          actions={
            <>
              <Button
                role="link"
                nativeButton={false}
                size="lg"
                variant="secondary"
                render={<Link to="/signup" />}
              >
                Get started
              </Button>
              <Link to="/login">Sign in</Link>
            </>
          }
        />
      </main>
      <MarketingFooter>
        <p>© {COPYRIGHT_YEAR} Khanect · kawave.khanect.com</p>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="hover:text-foreground">
                  {section.label}
                </a>
              </li>
            ))}
            <li>
              <Link to="/login" className="hover:text-foreground">
                Sign in
              </Link>
            </li>
          </ul>
        </nav>
      </MarketingFooter>
    </div>
  )
}

function LandingHeader() {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <MarketingHeader
      brand={
        <Link to="/" className="min-w-0 outline-offset-4">
          <MarketingBrand />
        </Link>
      }
      nav={
        <nav aria-label="Page sections" className="hidden md:block">
          <ul className="flex items-center gap-1">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <Button
                  role="link"
                  nativeButton={false}
                  variant="ghost"
                  size="sm"
                  render={<a href={`#${section.id}`} />}
                >
                  {section.label}
                </Button>
              </li>
            ))}
          </ul>
        </nav>
      }
      actions={
        <>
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
          <Button
            role="link"
            nativeButton={false}
            variant="ghost"
            render={<Link to="/login" />}
          >
            Sign in
          </Button>
          <Button
            role="link"
            nativeButton={false}
            className="max-sm:hidden"
            render={<Link to="/signup" />}
          >
            Get started
          </Button>
        </>
      }
    />
  )
}

function Hero() {
  return (
    <>
      <MarketingHero
        preview={
          <MarketingAppPreview
            label="Example of the Kawave invoices screen, with made-up invoices"
            totals={LANDING_PREVIEW_TOTALS}
            invoices={LANDING_PREVIEW_INVOICES}
          />
        }
      >
        <MarketingAnnouncement
          action={
            <a href="#features">
              See features
              <HugeiconsIcon icon={ArrowRight01Icon} aria-hidden="true" />
            </a>
          }
        >
          For Qatar phone shops
        </MarketingAnnouncement>
        <MarketingDisplay>
          Run your phone shop from one screen.
        </MarketingDisplay>
        <MarketingLead>
          Sell at the counter, track every device by IMEI, send invoices and
          quotes, and keep your books up to date, all in the browser.
        </MarketingLead>
        <MarketingCtaPill label="Set up your shop in a few minutes.">
          <Button
            role="link"
            nativeButton={false}
            size="lg"
            variant="on-primary"
            render={<Link to="/signup" />}
          >
            Get started
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              data-icon="inline-end"
              aria-hidden="true"
              className="rtl:-scale-x-100"
            />
          </Button>
        </MarketingCtaPill>
      </MarketingHero>
      <MarketingStrip title="Works with what is already on your counter">
        <li>
          <HugeiconsIcon icon={BarCode01Icon} aria-hidden="true" />
          USB barcode scanners
        </li>
        <li>
          <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
          Receipt printers
        </li>
        <li>
          <HugeiconsIcon icon={CreditCardIcon} aria-hidden="true" />
          Your card machine
        </li>
        <li>
          <HugeiconsIcon icon={Globe02Icon} aria-hidden="true" />
          Any modern browser
        </li>
      </MarketingStrip>
    </>
  )
}

function Features() {
  return (
    <MarketingSection
      id="features"
      eyebrow="Features"
      title="Everything the counter and the back office need"
      description="Sales, stock and accounts in one place, so nothing has to be typed twice."
    >
      <MarketingFeatureGrid>
        {LANDING_FEATURES.map((feature) => (
          <MarketingFeature
            key={feature.title}
            title={feature.title}
            icon={<HugeiconsIcon icon={feature.icon} aria-hidden="true" />}
          >
            {feature.description}
          </MarketingFeature>
        ))}
      </MarketingFeatureGrid>
    </MarketingSection>
  )
}

function Faq() {
  return (
    <MarketingSection
      id="faq"
      tone="muted"
      width="reading"
      eyebrow="FAQ"
      title="Questions shop owners ask"
      description="Straight answers about what Kawave does and does not do."
    >
      <div className="border-t border-border">
        {LANDING_FAQ.map((item) => (
          <Collapsible key={item.question} variant="faq">
            <h3>
              <CollapsibleTrigger variant="faq">
                {item.question}
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-180 motion-reduce:transition-none"
                />
              </CollapsibleTrigger>
            </h3>
            <CollapsibleContent variant="faq">{item.answer}</CollapsibleContent>
          </Collapsible>
        ))}
      </div>
    </MarketingSection>
  )
}
