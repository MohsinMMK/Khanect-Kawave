/**
 * Kawave's own privacy policy and terms (`/privacy`, `/terms`). Google's
 * sign-in consent screen links to both, so they describe what Kawave does
 * today: accounts, Google sign-in, shop records, cookies and email. The main
 * khanect.com website keeps its own policy for the agency site.
 */

export const LEGAL_CONTACT_EMAIL = "connect@khanect.com"

/** Shown as "Last updated"; change it whenever either document changes. */
export const LEGAL_UPDATED = "28 December 2026"

type LegalSection = {
  id: string
  heading: string
  paragraphs?: readonly string[]
  items?: readonly string[]
  /** Paragraphs that follow the list. */
  after?: readonly string[]
}

export type LegalDocument = {
  title: string
  summary: string
  sections: readonly LegalSection[]
}

export const PRIVACY_POLICY: LegalDocument = {
  title: "Privacy Policy",
  summary:
    "How Khanect Kawave collects, uses and protects personal information, including information from Sign in with Google.",
  sections: [
    {
      id: "about",
      heading: "About this policy",
      paragraphs: [
        "This policy explains how Khanect AI Automation Agency (“Khanect”, “we”, “us”) handles personal information in Khanect Kawave (“Kawave”), the sales, stock and accounting app for shops at kawave.khanect.com.",
        "The main Khanect website, khanect.com, has its own privacy policy. This one covers only Kawave.",
      ],
    },
    {
      id: "responsibility",
      heading: "Who is responsible",
      paragraphs: [
        "Khanect is responsible for Kawave accounts and sign-in.",
        "Each shop decides what it records about its customers, suppliers and staff, and is responsible for that information. We handle it on the shop’s behalf and only to provide Kawave to that shop.",
      ],
    },
    {
      id: "collect",
      heading: "What we collect",
      items: [
        "Account details: your name, email address, username, role and the shops you belong to. Passwords are stored only as a secure one-way hash, never in readable form.",
        "Google sign-in: if you choose Continue with Google, Google shares your name, your email address, whether Google has confirmed that email, and your Google account ID. We never receive your Google password, contacts, files, calendar or any other Google data.",
        "Shop records: what a shop enters, such as products, device IMEI and serial numbers, sales, invoices, quotes, purchases, payments, and customer and supplier contact details.",
        "Activity and security records: sign-in times, a history of the changes staff make in a shop, and technical details such as IP address and browser type, used to keep accounts secure and stop misuse.",
      ],
    },
    {
      id: "use",
      heading: "How we use it",
      items: [
        "To create your account, sign you in and keep you signed in.",
        "To run the features your shop uses, such as sales, stock, invoices, quotes and the books.",
        "To send account and shop emails, such as invitations, password resets and documents a shop sends to its customers.",
        "To protect accounts, prevent misuse and look into problems you report.",
        "To meet our legal obligations.",
      ],
      after: [
        "We do not sell personal information, use it for advertising, or use shop records to train AI models.",
      ],
    },
    {
      id: "google",
      heading: "Information from Google",
      paragraphs: [
        "Kawave uses information from Google only to sign you in, to create your account or accept an invitation with the email Google confirms, and to confirm sensitive changes to your account. Your Google account ID links your Google account to your Kawave account; your name and email fill in your Kawave account.",
        "We do not share information from Google with anyone else unless the law requires it, and we do not use it for advertising. People at Khanect do not read it except to keep Kawave secure, to fix a problem you report, or where the law requires.",
        "You can disconnect Google from Profile in Kawave at any time, once your account has a password. You can also remove Kawave’s access in your Google Account at myaccount.google.com/permissions.",
        "Kawave’s use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.",
      ],
    },
    {
      id: "cookies",
      heading: "Cookies and browser storage",
      paragraphs: [
        "Kawave uses only the cookies it needs to work: one keeps you signed in, one protects forms against forged requests, and a short-lived one protects the Google sign-in step.",
        "Your browser also remembers choices you make in Kawave, such as light or dark mode. Kawave has no advertising or analytics cookies.",
      ],
    },
    {
      id: "sharing",
      heading: "Who we share it with",
      items: [
        "The companies that host Kawave and its encrypted backups, and the email provider that delivers Kawave’s emails, only so they can run the service for us.",
        "Google, when you choose to sign in with Google.",
        "Applications the shop’s owner connects in Settings › Integrations. They receive only the kinds of records the owner chose, which can include customers’ names, phone numbers and purchases, until the owner removes them.",
        "Authorities, when the law requires it.",
      ],
      after: [
        "Inside a shop, the people the owner adds can see the shop’s records their role allows.",
      ],
    },
    {
      id: "security",
      heading: "How we protect it",
      paragraphs: [
        "Kawave is reached only over encrypted connections (HTTPS). Passwords are hashed, each shop’s records are kept apart from other shops’, sensitive changes ask you to confirm who you are, and backups are encrypted. No system is completely secure, so tell us straight away if you think your account has been misused.",
      ],
    },
    {
      id: "retention",
      heading: "How long we keep it",
      paragraphs: [
        "We keep account details and shop records while the shop’s account is open. Shops often need to keep financial records for several years, so Kawave does not delete posted sales or entries in the books on its own.",
        "When a shop closes its account, we delete its records, or give the owner a copy first, on request, unless the law requires us to keep them. Copies in backups are removed as the backups are replaced.",
      ],
    },
    {
      id: "rights",
      heading: "Your choices",
      paragraphs: [
        `You can view and change your details in Profile, and connect or disconnect Google there. To ask for a copy of your information, a correction or deletion, email ${LEGAL_CONTACT_EMAIL}.`,
        "If a shop holds your details as its customer or supplier, ask that shop first. We will help the shop respond.",
      ],
    },
    {
      id: "children",
      heading: "Children",
      paragraphs: [
        "Kawave is a business tool for shop staff and is not meant for children.",
      ],
    },
    {
      id: "changes",
      heading: "Changes to this policy",
      paragraphs: [
        "When the way we handle information changes, we update this page and the date at the top. For important changes we also tell shop owners by email.",
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      paragraphs: [
        `Khanect AI Automation Agency. Email ${LEGAL_CONTACT_EMAIL} with any question about this policy.`,
      ],
    },
  ],
}

export const TERMS_OF_SERVICE: LegalDocument = {
  title: "Terms of Service",
  summary: "The terms for using Khanect Kawave for your shop.",
  sections: [
    {
      id: "about",
      heading: "About these terms",
      paragraphs: [
        "These terms cover your use of Khanect Kawave (“Kawave”), provided by Khanect AI Automation Agency (“Khanect”, “we”, “us”). By creating an account, signing in or using Kawave you agree to them. If you use Kawave for a shop, you accept them for that shop.",
      ],
    },
    {
      id: "accounts",
      heading: "Accounts",
      paragraphs: [
        `Give accurate details, keep your password private, and email ${LEGAL_CONTACT_EMAIL} if you think someone else can get into your account.`,
        "The shop owner decides who joins the shop and what each person can do, and is responsible for what happens in the shop’s account. A new shop may need our approval before it opens.",
      ],
    },
    {
      id: "records",
      heading: "Your shop’s records",
      paragraphs: [
        "Your shop owns the records it puts into Kawave. You let us store and process them only to provide Kawave to your shop, as the Privacy Policy describes.",
        "You are responsible for having the right to record your customers’, suppliers’ and staff’s details, and for the accuracy of what your shop records.",
      ],
    },
    {
      id: "use",
      heading: "Using Kawave properly",
      items: [
        "Do not use Kawave to break the law or to record goods you have no right to sell.",
        "Do not use Kawave’s emails to send spam.",
        "Do not try to get into other shops’ accounts, test Kawave’s security, or disrupt the service.",
        "Do not copy, resell or rebuild Kawave.",
      ],
    },
    {
      id: "advice",
      heading: "Records, tax and payments",
      paragraphs: [
        "Kawave helps you keep sales, stock and the books, but it is not accounting, tax or legal advice. Your shop remains responsible for its tax and legal obligations and for checking its records.",
        "Kawave does not take card payments. It records payments you take on your own card machine.",
      ],
    },
    {
      id: "fees",
      heading: "Fees",
      paragraphs: [
        "Any fees for Kawave are agreed with your shop separately. We will not charge your shop without that agreement.",
      ],
    },
    {
      id: "availability",
      heading: "Availability and changes",
      paragraphs: [
        "We work to keep Kawave available and your records safe, but it may sometimes be unavailable for maintenance or for reasons outside our control. We may improve, change or remove features.",
        "Keep your own copies of records you must keep, such as invoice PDFs.",
      ],
    },
    {
      id: "third-parties",
      heading: "Other companies’ services",
      paragraphs: [
        "Sign in with Google and email delivery are provided by other companies under their own terms. We are not responsible for their outages or changes.",
        "If you connect another application to your shop, you decide what it receives, and its own terms and privacy policy cover what it does with it. Keep its keys private and remove what you no longer use.",
      ],
    },
    {
      id: "ending",
      heading: "Ending your use",
      paragraphs: [
        `You can stop using Kawave at any time. To close a shop’s account, email ${LEGAL_CONTACT_EMAIL}.`,
        "We may suspend or close an account that breaks these terms or puts other shops or Kawave at risk, and we will tell you why where we can. After an account closes, we handle its records as the Privacy Policy describes.",
      ],
    },
    {
      id: "liability",
      heading: "Liability",
      paragraphs: [
        "Kawave is provided as it is. As far as the law allows, Khanect is not liable for indirect or consequential loss, such as lost profit, lost data or lost business, and our total liability to a shop is limited to the fees that shop paid for Kawave in the 12 months before the claim.",
        "Nothing in these terms limits liability that the law does not allow us to limit.",
      ],
    },
    {
      id: "changes",
      heading: "Changes to these terms",
      paragraphs: [
        "We may update these terms. Changes take effect when they are posted here with a new date, and we tell shop owners about important changes by email. Using Kawave after a change means you accept it.",
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      paragraphs: [
        `Khanect AI Automation Agency. Email ${LEGAL_CONTACT_EMAIL} with any question about these terms.`,
      ],
    },
  ],
}
