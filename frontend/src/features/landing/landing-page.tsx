import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type RefObject,
} from "react"
import { Link } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  BarCode01Icon,
  CreditCardIcon,
  Globe02Icon,
  PrinterIcon,
} from "@hugeicons/core-free-icons"

import {
  MarketingAppPreview,
  MarketingBrand,
  MarketingCallout,
  MarketingCtaPill,
  MarketingFooter,
  MarketingHeader,
  MarketingHero,
  MarketingSection,
  MarketingStrip,
  MarketingThemeToggle,
} from "@/components/marketing"
import {
  AccountingIllustration,
  DeviceIllustration,
  LanguageIllustration,
  MarketingBento,
  MarketingBentoCard,
  QuoteIllustration,
  SaleIllustration,
  SearchIllustration,
  TeamIllustration,
  TradeInIllustration,
} from "@/components/marketing-bento"
import {
  BooksIllustration,
  LaptopIllustration,
  MarketingDeviceCard,
  MarketingDevices,
  MarketingSteps,
  PhoneIllustration,
  SellIllustration,
  SetupIllustration,
  SyncIllustration,
  TabletIllustration,
} from "@/components/marketing-showcase"
import { Button } from "@/components/ui/button"
import { loadMessages } from "@/lib/i18n/i18n"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleIndicator,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

import {
  LANDING_FAQ_GROUPS,
  LANDING_FEATURES,
  LANDING_PREVIEW_INVOICES,
  LANDING_PREVIEW_TOTALS,
  LANDING_SCREENS,
  LANDING_STEPS,
  type LandingFeatureId,
  type LandingScreenId,
  type LandingStepId,
} from "./landing-content"

const SECTIONS = [
  { id: "features", label: "Features" },
  { id: "screens", label: "Any screen" },
  { id: "how-it-works", label: "How it works" },
  { id: "faq", label: "FAQ" },
] as const

const FEATURE_ILLUSTRATIONS: Record<LandingFeatureId, ComponentType> = {
  sale: SaleIllustration,
  devices: DeviceIllustration,
  quotes: QuoteIllustration,
  accounting: AccountingIllustration,
  team: TeamIllustration,
  search: SearchIllustration,
  "trade-ins": TradeInIllustration,
  language: LanguageIllustration,
}

const SCREEN_ILLUSTRATIONS: Record<LandingScreenId, ComponentType> = {
  computer: LaptopIllustration,
  sync: SyncIllustration,
  phone: PhoneIllustration,
  tablet: TabletIllustration,
}

const STEP_ILLUSTRATIONS: Record<LandingStepId, ComponentType> = {
  setup: SetupIllustration,
  sell: SellIllustration,
  books: BooksIllustration,
}

const COPYRIGHT_YEAR = new Date().getFullYear()

/** Public front page of kawave.khanect.com for signed-out visitors. */
export function LandingPage() {
  const heroRef = useRef<HTMLElement>(null)
  const overHero = useHeaderOverHero(heroRef)
  // The route loads the pictures' words for a signed-out visit; a session
  // that ends while Home is open lands here without it.
  useEffect(() => {
    loadMessages("art").catch(() => undefined)
  }, [])
  return (
    <div className="flex min-h-svh flex-col">
      <LandingHeader overHero={overHero} />
      <main id="main" tabIndex={-1} className="flex flex-col outline-none">
        <Hero heroRef={heroRef} />
        <Features />
        <Screens />
        <HowItWorks />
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
                variant="on-primary"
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
              <Link to="/privacy" className="hover:text-foreground">
                Privacy
              </Link>
            </li>
            <li>
              <Link to="/terms" className="hover:text-foreground">
                Terms
              </Link>
            </li>
            <li>
              <Link to="/login" className="hover:text-foreground">
                Sign in
              </Link>
            </li>
            <li>
              <Link to="/console/sign-in" className="hover:text-foreground">
                Console
              </Link>
            </li>
          </ul>
        </nav>
      </MarketingFooter>
    </div>
  )
}

/**
 * Where the header sits against the hero: "clear" at the very top of the
 * page, "tinted" once scrolled while the hero still reaches past the middle of
 * the header (40px from the top), and undefined past the hero.
 */
function useHeaderOverHero(heroRef: RefObject<HTMLElement | null>) {
  const [overHero, setOverHero] = useState<HeaderOverHero>("clear")
  useEffect(() => {
    const hero = heroRef.current
    if (!hero) return
    const update = () => {
      if (hero.getBoundingClientRect().bottom <= 40) setOverHero(undefined)
      else setOverHero(window.scrollY > 0 ? "tinted" : "clear")
    }
    update()
    window.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    return () => {
      window.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [heroRef])
  return overHero
}

type HeaderOverHero = ComponentProps<typeof MarketingHeader>["overHero"]

function LandingHeader({ overHero }: { overHero: HeaderOverHero }) {
  return (
    <MarketingHeader
      overHero={overHero}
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
          <MarketingThemeToggle />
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
            variant={overHero ? "on-primary" : "default"}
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

function Hero({ heroRef }: { heroRef: RefObject<HTMLElement | null> }) {
  return (
    <>
      <MarketingHero
        ref={heroRef}
        title="Run your phone shop from one screen."
        lead="Sell at the counter, track every device by IMEI, send invoices and quotes, and keep your books up to date, all in the browser."
        action={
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
        }
        preview={
          <MarketingAppPreview
            label="Example of the Kawave invoices screen, with made-up invoices"
            totals={LANDING_PREVIEW_TOTALS}
            invoices={LANDING_PREVIEW_INVOICES}
          />
        }
      />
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
      <MarketingBento>
        {LANDING_FEATURES.map((feature) => {
          const Illustration = FEATURE_ILLUSTRATIONS[feature.id]
          return (
            <MarketingBentoCard
              key={feature.id}
              title={feature.title}
              description={feature.description}
              span={feature.span}
              illustration={<Illustration />}
            />
          )
        })}
      </MarketingBento>
    </MarketingSection>
  )
}

function Screens() {
  return (
    <MarketingSection
      id="screens"
      tone="muted"
      eyebrow="Any screen"
      title="Works on the screens you already have"
      description="Kawave runs in the browser on a computer, tablet or phone, so there is nothing to install."
    >
      <MarketingDevices>
        {LANDING_SCREENS.map((screen) => {
          const Illustration = SCREEN_ILLUSTRATIONS[screen.id]
          return (
            <MarketingDeviceCard
              key={screen.id}
              title={screen.title}
              description={screen.description}
              span={screen.span}
              illustration={<Illustration />}
            />
          )
        })}
      </MarketingDevices>
    </MarketingSection>
  )
}

function HowItWorks() {
  return (
    <MarketingSection
      id="how-it-works"
      eyebrow="How it works"
      title="From opening the shop to closing the books"
      description="Three steps, the same every day."
    >
      <MarketingSteps
        steps={LANDING_STEPS.map((step) => {
          const Illustration = STEP_ILLUSTRATIONS[step.id]
          return {
            title: step.title,
            description: step.description,
            illustration: <Illustration />,
          }
        })}
      />
    </MarketingSection>
  )
}

function Faq() {
  // One answer open at a time, across every group.
  const [openQuestion, setOpenQuestion] = useState<string | null>(null)
  return (
    <MarketingSection
      id="faq"
      tone="muted"
      layout="split"
      eyebrow="FAQ"
      title="Questions shop owners ask"
      description="Straight answers about what Kawave does and does not do."
      aside={
        <div className="flex flex-col items-start gap-3 border-t border-border pt-6">
          <h3 className="font-medium">Still have a question?</h3>
          <p className="text-sm text-muted-foreground">
            Once your shop is open, write to us from Settings › Contact support.
            We answer by email.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              role="link"
              nativeButton={false}
              render={<Link to="/signup" />}
            >
              Get started
            </Button>
            <Button
              role="link"
              nativeButton={false}
              variant="outline"
              render={<Link to="/login" />}
            >
              Sign in
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {LANDING_FAQ_GROUPS.map((group) => (
          <div key={group.title} className="flex flex-col gap-3">
            <h3 className="text-sm font-medium text-muted-foreground">
              {group.title}
            </h3>
            <div className="border-t border-border">
              {group.questions.map((item) => (
                <Collapsible
                  key={item.question}
                  variant="faq"
                  open={openQuestion === item.question}
                  onOpenChange={(open) =>
                    setOpenQuestion(open ? item.question : null)
                  }
                >
                  <h4>
                    <CollapsibleTrigger variant="faq">
                      {item.question}
                      <CollapsibleIndicator />
                    </CollapsibleTrigger>
                  </h4>
                  {/* Closed answers stay in the page for search engines. */}
                  <CollapsibleContent variant="faq" keepMounted>
                    <p>{item.answer}</p>
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </div>
          </div>
        ))}
      </div>
    </MarketingSection>
  )
}
