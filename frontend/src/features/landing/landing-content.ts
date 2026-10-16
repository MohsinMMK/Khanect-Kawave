import type {
  MarketingPreviewInvoice,
  MarketingPreviewTotal,
} from "@/components/marketing"
import {
  Calculator01Icon,
  Exchange01Icon,
  Invoice01Icon,
  LanguageSquareIcon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"

/**
 * Public landing copy for kawave.khanect.com.
 *
 * Features and FAQ answers describe what the app does today (docs/product.md
 * "Authorized scope"); keep them in step with it. Pricing and customer quotes
 * are left out until the owner has real prices and real, consented quotes.
 */

export type LandingFeature = {
  icon: typeof ShoppingCart01Icon
  title: string
  description: string
}

export const LANDING_FEATURES: readonly LandingFeature[] = [
  {
    icon: ShoppingCart01Icon,
    title: "New sale in seconds",
    description:
      "Scan, take payment and print. Hold a sale for later, and open and close the till with a guided cash count.",
  },
  {
    icon: SmartPhone01Icon,
    title: "Every device by IMEI",
    description:
      "Track each phone by IMEI or serial number, from purchase to sale to warranty. Dual-IMEI phones stay one device.",
  },
  {
    icon: Invoice01Icon,
    title: "Invoices and quotes",
    description:
      "Share quotes customers can approve from a link, turn them into invoices and see what each customer still owes.",
  },
  {
    icon: Exchange01Icon,
    title: "Trade-ins and buying",
    description:
      "Buy from suppliers or from customers, take trade-ins at the counter and return goods to suppliers.",
  },
  {
    icon: Calculator01Icon,
    title: "Accounting built in",
    description:
      "Every sale, purchase and payment lands in your books. Cash, card payouts and reports without a second app.",
  },
  {
    icon: UserGroupIcon,
    title: "Your team, your rules",
    description:
      "Owner, accountant and cashier roles, with per-person permissions on top. Cashiers see only what they need.",
  },
  {
    icon: LanguageSquareIcon,
    title: "English and العربية",
    description:
      "Switch the menus, Home and Settings to Arabic, laid out right to left. More screens follow.",
  },
]

export type LandingQuestion = {
  question: string
  answer: string
}

export const LANDING_FAQ: readonly LandingQuestion[] = [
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
    question: "Can it take card payments?",
    answer:
      "Keep using your card machine. Record the terminal reference with the sale, then match card payouts when they reach your bank.",
  },
  {
    question: "Does Kawave work out tax for me?",
    answer:
      "No. Kawave records prices as you set them and does not guess tax rules. Talk to your accountant about what applies to your shop.",
  },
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
  {
    question: "Is the app in Arabic?",
    answer:
      "Partly. Choose العربية in Settings: the menus, Home and Settings switch to Arabic and the layout turns right to left. Other screens and printed receipts stay in English for now.",
  },
]

/**
 * Made-up register for the hero's picture of the Invoices screen. The totals
 * add up from the rows (Open = unpaid and partly paid still owed).
 */
export const LANDING_PREVIEW_TOTALS: readonly MarketingPreviewTotal[] = [
  { label: "Open", amount: "QAR 2,099.00", caption: "2 invoices · still owed" },
  {
    label: "Overdue",
    amount: "QAR 5,600.00",
    caption: "1 invoice · still owed",
  },
  { label: "Paid", amount: "QAR 4,248.00", caption: "2 invoices · fully paid" },
]

export const LANDING_PREVIEW_INVOICES: readonly MarketingPreviewInvoice[] = [
  {
    number: "SI-128",
    customer: "Walk-in customer",
    date: "16 Oct 2026",
    payment: { label: "Paid", variant: "success" },
    owed: "—",
    total: "QAR 3,099.00",
  },
  {
    number: "SI-127",
    customer: "Al Sadd Trading",
    date: "15 Oct 2026",
    payment: { label: "Partly paid", variant: "warning" },
    due: "29 Oct 2026",
    owed: "QAR 1,200.00",
    total: "QAR 2,450.00",
  },
  {
    number: "SI-126",
    customer: "Fatima A.",
    date: "14 Oct 2026",
    payment: { label: "Unpaid", variant: "secondary" },
    due: "28 Oct 2026",
    owed: "QAR 899.00",
    total: "QAR 899.00",
  },
  {
    number: "SI-125",
    customer: "Corniche Electronics",
    date: "2 Oct 2026",
    payment: { label: "Overdue", variant: "warning" },
    due: "9 Oct 2026",
    owed: "QAR 5,600.00",
    total: "QAR 5,600.00",
  },
  {
    number: "SI-124",
    customer: "Walk-in customer",
    date: "1 Oct 2026",
    payment: { label: "Paid", variant: "success" },
    owed: "—",
    total: "QAR 1,149.00",
  },
]
