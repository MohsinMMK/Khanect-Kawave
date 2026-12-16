import {
  Activity01Icon,
  CustomerSupportIcon,
  DashboardSquare01Icon,
  Layers01Icon,
  LockPasswordIcon,
  Login03Icon,
  Mail01Icon,
  Megaphone01Icon,
  ServerStack01Icon,
  SparklesIcon,
  UserGroupIcon,
  UserIcon,
  UserLock01Icon,
} from "@hugeicons/core-free-icons"

import type { MessageKey } from "@/lib/i18n/i18n"

import {
  CONSOLE_SECTION_ICONS,
  CONSOLE_SECTION_LABEL_KEYS,
  type ConsoleSection,
} from "./console-register"

type Icon = typeof Activity01Icon

/** The sidebar's headings, in order. */
export const CONSOLE_NAV_GROUPS = [
  { id: "run", label: "console.nav.run" },
  { id: "watch", label: "console.nav.watch" },
  { id: "you", label: "console.nav.you" },
] as const satisfies readonly { id: string; label: MessageKey }[]
type ConsoleNavGroup = (typeof CONSOLE_NAV_GROUPS)[number]["id"]

type ConsolePath =
  | "/console"
  | "/console/overview"
  | "/console/support"
  | "/console/plans"
  | "/console/ai"
  | "/console/signup"
  | "/console/announcements"
  | "/console/team"
  | "/console/activity"
  | "/console/sign-ins"
  | "/console/email"
  | "/console/system"
  | "/console/profile"
  | "/console/security"

export type ConsoleNavKey =
  | ConsoleSection
  | "overview"
  | "support"
  | "plans"
  | "ai"
  | "signup"
  | "announcements"
  | "team"
  | "activity"
  | "signIns"
  | "email"
  | "system"
  | "profile"
  | "security"

export type ConsoleNavItem = {
  key: ConsoleNavKey
  label: MessageKey
  icon: Icon
  group: ConsoleNavGroup
  to: ConsolePath
  /** Approvals and Shops are one page, `/console`, switched by view. */
  section?: ConsoleSection
}

const SECTION_ITEMS: ConsoleNavItem[] = (
  ["approvals", "shops"] as const satisfies readonly ConsoleSection[]
).map((section) => ({
  key: section,
  label: CONSOLE_SECTION_LABEL_KEYS[section],
  icon: CONSOLE_SECTION_ICONS[section],
  group: "run",
  to: "/console",
  section,
}))

/**
 * Every Console page once: the sidebar's rows, the search's page list and
 * the page the address belongs to are all read from here, the way the shop
 * shell reads its `NavDestination` list.
 */
export const CONSOLE_NAV: readonly ConsoleNavItem[] = [
  {
    key: "overview",
    label: "console.nav.overview",
    icon: DashboardSquare01Icon,
    group: "run",
    to: "/console/overview",
  },
  ...SECTION_ITEMS,
  {
    key: "support",
    label: "console.nav.support",
    icon: CustomerSupportIcon,
    group: "run",
    to: "/console/support",
  },
  {
    key: "plans",
    label: "console.nav.plans",
    icon: Layers01Icon,
    group: "run",
    to: "/console/plans",
  },
  {
    key: "ai",
    label: "console.nav.ai",
    icon: SparklesIcon,
    group: "run",
    to: "/console/ai",
  },
  {
    key: "signup",
    label: "console.nav.signup",
    icon: Login03Icon,
    group: "run",
    to: "/console/signup",
  },
  {
    key: "announcements",
    label: "console.nav.announcements",
    icon: Megaphone01Icon,
    group: "run",
    to: "/console/announcements",
  },
  {
    key: "team",
    label: "console.nav.team",
    icon: UserGroupIcon,
    group: "run",
    to: "/console/team",
  },
  {
    key: "activity",
    label: "console.nav.activity",
    icon: Activity01Icon,
    group: "watch",
    to: "/console/activity",
  },
  {
    key: "signIns",
    label: "console.nav.signIns",
    icon: UserLock01Icon,
    group: "watch",
    to: "/console/sign-ins",
  },
  {
    key: "email",
    label: "console.nav.email",
    icon: Mail01Icon,
    group: "watch",
    to: "/console/email",
  },
  {
    key: "system",
    label: "console.nav.system",
    icon: ServerStack01Icon,
    group: "watch",
    to: "/console/system",
  },
  {
    key: "profile",
    label: "console.profile.title",
    icon: UserIcon,
    group: "you",
    to: "/console/profile",
  },
  {
    key: "security",
    label: "console.security.title",
    icon: LockPasswordIcon,
    group: "you",
    to: "/console/security",
  },
]
