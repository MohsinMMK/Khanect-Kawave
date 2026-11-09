import type {
  MarketingPreviewInvoice,
  MarketingPreviewTotal,
} from "@/components/marketing"
/**
 * Public landing copy for kawave.khanect.com.
 *
 * Features, screens, steps and FAQ answers describe what the app does today
 * (docs/product.md "Authorized scope"); keep them in step with it. Pricing
 * and customer quotes are left out until the owner has real prices and real,
 * consented quotes.
 */

export type LandingFeatureId =
  | "sale"
  | "devices"
  | "quotes"
  | "accounting"
  | "team"
  | "search"
  | "trade-ins"
  | "language"

type LandingFeature = {
  id: LandingFeatureId
  title: string
  description: string
  span?: "wide" | "tablet-wide"
}

/** In bento order: three across on desktop, the first card twice as wide. */
export const LANDING_FEATURES: readonly LandingFeature[] = [
  {
    id: "sale",
    title: "New sale in seconds",
    description:
      "Scan, take payment and print. Hold a sale for later, and open and close the till with a guided cash count.",
    span: "wide",
  },
  {
    id: "devices",
    title: "Every device by IMEI",
    description:
      "Track each phone by IMEI or serial number, from purchase to sale to warranty. Dual-IMEI phones stay one device.",
  },
  {
    id: "quotes",
    title: "Invoices and quotes",
    description:
      "Share quotes customers can approve from a link, turn them into invoices and see what each customer still owes.",
  },
  {
    id: "accounting",
    title: "Accounting built in",
    description:
      "Every sale, purchase and payment lands in your books. Cash, card payouts and reports without a second app.",
  },
  {
    id: "team",
    title: "Your team, your rules",
    description:
      "Owner, accountant and cashier roles, with per-person permissions on top. Costs and profit stay with owners and accountants.",
  },
  {
    id: "search",
    title: "Find anything as you type",
    description:
      "Press Ctrl or ⌘ K from any screen to find an invoice, quote, customer, supplier, product or device.",
  },
  {
    id: "trade-ins",
    title: "Trade-ins and buying",
    description:
      "Buy from suppliers or from customers, take trade-ins at the counter and return goods to suppliers.",
  },
  {
    id: "language",
    title: "English and العربية",
    description:
      "Switch the menus, Home and Settings to Arabic, laid out right to left. More screens follow.",
    span: "tablet-wide",
  },
]

export type LandingScreenId = "computer" | "sync" | "phone" | "tablet"

type LandingScreen = {
  id: LandingScreenId
  title: string
  description: string
  span?: "wide"
}

export const LANDING_SCREENS: readonly LandingScreen[] = [
  {
    id: "computer",
    title: "At the counter",
    description:
      "Sell, print receipts and count the till from the shop computer, with your scanner and printer.",
    span: "wide",
  },
  {
    id: "sync",
    title: "Everyone sees the same numbers",
    description:
      "Every change is saved straight away, so the whole team works from the same records.",
  },
  {
    id: "phone",
    title: "On your phone",
    description:
      "Check invoices, stock and what customers owe when you are away from the shop.",
  },
  {
    id: "tablet",
    title: "On a tablet",
    description:
      "Look up a device or take a sale anywhere on the shop floor. Nothing to install.",
    span: "wide",
  },
]

export type LandingStepId = "setup" | "sell" | "books"

type LandingStep = {
  id: LandingStepId
  title: string
  description: string
}

export const LANDING_STEPS: readonly LandingStep[] = [
  {
    id: "setup",
    title: "Set up your shop",
    description:
      "Pick your country for the currency and time zone, invite your team and add what you sell.",
  },
  {
    id: "sell",
    title: "Sell and buy",
    description:
      "Scan or type to find an item, take payment, and buy stock or trade-ins the same way.",
  },
  {
    id: "books",
    title: "Know where you stand",
    description:
      "Your books, stock and what customers owe are up to date after every sale.",
  },
]

type LandingQuestion = {
  question: string
  answer: string
}

type LandingQuestionGroup = {
  title: string
  questions: readonly LandingQuestion[]
}

/** Landing questions, grouped the way a shop owner thinks about them. */
export const LANDING_FAQ_GROUPS: readonly LandingQuestionGroup[] = [
  {
    title: "Getting started",
    questions: [
      {
        question: "Do I need to install anything?",
        answer:
          "No. Kawave runs in the browser on a computer, tablet or phone. Barcode scanners that type like a keyboard work straight away, and receipts print from the browser.",
      },
      {
        question: "Does it work without internet?",
        answer:
          "No. Kawave needs an internet connection so every sale, payment and stock change is saved straight away and seen by the whole team.",
      },
      {
        question: "Is the app in Arabic?",
        answer:
          "Partly. Choose العربية in Settings: the menus, Home and Settings switch to Arabic and the layout turns right to left. Other screens and printed receipts stay in English for now.",
      },
    ],
  },
  {
    title: "Selling and money",
    questions: [
      {
        question: "Can it take card payments?",
        answer:
          "Keep using your card machine. Record the terminal reference with the sale, then match card payouts when they reach your bank.",
      },
      {
        question: "Does Kawave work out tax for me?",
        answer:
          "No. Kawave records prices as you set them and does not guess tax rules. Talk to your accountant about what applies to your shop.",
      },
    ],
  },
  {
    title: "Your shop and team",
    questions: [
      {
        question: "Can I run more than one shop?",
        answer:
          "Each business is one shop with its own locations, such as a counter and a store room. If you own separate shops, each has its own business and you switch between them.",
      },
      {
        question: "Who can see costs and profit?",
        answer:
          "Owners and accountants. Cashiers see what they need to sell, and the owner can turn individual permissions on or off for each person.",
      },
    ],
  },
]

/**
 * Made-up Open / Overdue / Paid totals for the landing drawing, worded like
 * the app's summary cards (amount, invoice count, what the amount sums).
 */
export const LANDING_PREVIEW_TOTALS: readonly MarketingPreviewTotal[] = [
  {
    label: "Open",
    amount: "QAR 15,280.00",
    count: "9 invoices",
    caption: "still owed",
  },
  {
    label: "Overdue",
    amount: "QAR 4,320.00",
    count: "1 invoice",
    caption: "still owed",
  },
  {
    label: "Paid",
    amount: "QAR 48,215.00",
    count: "118 invoices",
    caption: "fully paid",
  },
]

/**
 * Made-up register for the hero's picture of the Invoices screen's Table
 * view: newest first, with the payment words and dot colours the real
 * register uses (Overdue and Partly paid are warnings, Unpaid is muted).
 */
export const LANDING_PREVIEW_INVOICES: readonly MarketingPreviewInvoice[] = [
  {
    number: "SI-140",
    customer: "Walk-in customer",
    date: "6 Nov 2026",
    payment: { label: "Paid", tone: "success" },
    owed: "—",
    total: "QAR 3,099.00",
  },
  {
    number: "SI-139",
    customer: "Al Sadd Trading",
    date: "6 Nov 2026",
    due: "20 Nov 2026",
    payment: { label: "Partly paid", tone: "warning" },
    owed: "QAR 1,200.00",
    total: "QAR 2,450.00",
  },
  {
    number: "SI-138",
    customer: "Fatima A.",
    date: "5 Nov 2026",
    due: "19 Nov 2026",
    payment: { label: "Unpaid", tone: "muted" },
    owed: "QAR 899.00",
    total: "QAR 899.00",
  },
  {
    number: "SI-137",
    customer: "Walk-in customer",
    date: "5 Nov 2026",
    payment: { label: "Paid", tone: "success" },
    owed: "—",
    total: "QAR 249.00",
  },
  {
    number: "SI-136",
    customer: "Corniche Electronics",
    date: "4 Nov 2026",
    due: "18 Nov 2026",
    payment: { label: "Unpaid", tone: "muted" },
    owed: "QAR 5,600.00",
    total: "QAR 5,600.00",
  },
  {
    number: "SI-135",
    customer: "Omar K.",
    date: "4 Nov 2026",
    payment: { label: "Paid", tone: "success" },
    owed: "—",
    total: "QAR 1,149.00",
  },
  {
    number: "SI-134",
    customer: "Pearl Office Supplies",
    date: "3 Nov 2026",
    due: "17 Nov 2026",
    payment: { label: "Partly paid", tone: "warning" },
    owed: "QAR 640.00",
    total: "QAR 1,890.00",
  },
  {
    number: "SI-133",
    customer: "Walk-in customer",
    date: "3 Nov 2026",
    payment: { label: "Paid", tone: "success" },
    owed: "—",
    total: "QAR 75.00",
  },
  {
    number: "SI-132",
    customer: "Bayview Hotel",
    date: "20 Oct 2026",
    due: "3 Nov 2026",
    payment: { label: "Overdue", tone: "warning" },
    owed: "QAR 4,320.00",
    total: "QAR 4,320.00",
  },
  {
    number: "SI-131",
    customer: "Sara M.",
    date: "2 Nov 2026",
    payment: { label: "Paid", tone: "success" },
    owed: "—",
    total: "QAR 2,199.00",
  },
  {
    number: "SI-130",
    customer: "Walk-in customer",
    date: "2 Nov 2026",
    payment: { label: "Paid", tone: "success" },
    owed: "—",
    total: "QAR 129.00",
  },
  {
    number: "SI-129",
    customer: "Lusail Logistics",
    date: "1 Nov 2026",
    due: "15 Nov 2026",
    payment: { label: "Unpaid", tone: "muted" },
    owed: "QAR 3,780.00",
    total: "QAR 3,780.00",
  },
]
