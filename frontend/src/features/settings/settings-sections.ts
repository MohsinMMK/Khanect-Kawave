import {
  ApiIcon,
  AiMagicIcon,
  ArrowDataTransferHorizontalIcon,
  BedDoubleIcon,
  CustomerSupportIcon,
  Delete02Icon,
  GridViewIcon,
  InformationCircleIcon,
  Invoice03Icon,
  LockPasswordIcon,
  Motorbike01Icon,
  Notification01Icon,
  PaletteIcon,
  PrinterIcon,
  PropertyEditIcon,
  RestaurantTableIcon,
  Shield01Icon,
  SidebarLeftIcon,
  SparklesIcon,
  StoreLocation01Icon,
  Tag01Icon,
  Task01Icon,
  Store01Icon,
  UserCircleIcon,
  UserGroupIcon,
  UserShield01Icon,
  WorkHistoryIcon,
  WorkflowSquare04Icon,
} from "@hugeicons/core-free-icons"

import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { useAuth } from "@/lib/auth"
import { useShop } from "@/lib/business-type"
import type { MessageKey } from "@/lib/i18n/i18n"

import { settingsSectionVisible, type SettingsSection } from "./settings-model"

/**
 * Settings pages in display order, shared by the sidebar and `/settings`.
 * Groups (owner decision, 12 Dec 2026): You, Shop, Customise, Data, then
 * Help at the bottom. Ids never change; deep links depend on them.
 */
export type SectionGroupName = "You" | "Shop" | "Customise" | "Data" | "Help"

export const SECTION_GROUP_ORDER: readonly SectionGroupName[] = [
  "You",
  "Shop",
  "Customise",
  "Data",
  "Help",
]

export type SectionOption = {
  value: SettingsSection
  label: MessageKey
  /** The one line under the page title, also matched by Quick search. */
  description: MessageKey
  group: SectionGroupName
  icon: typeof Store01Icon
}

export const SECTION_GROUP_LABELS: Record<SectionGroupName, MessageKey> = {
  You: "settings.group.you",
  Shop: "settings.group.shop",
  Customise: "settings.group.customise",
  Data: "settings.group.data",
  Help: "settings.group.help",
}

function option(
  value: SettingsSection,
  key: string,
  group: SectionGroupName,
  icon: typeof Store01Icon
): SectionOption {
  return {
    value,
    label: `settings.section.${key}` as MessageKey,
    description: `settings.sectionHint.${key}` as MessageKey,
    group,
    icon,
  }
}

export const SECTION_OPTIONS: SectionOption[] = [
  option("profile", "profile", "You", UserCircleIcon),
  option("appearance", "appearance", "You", PaletteIcon),
  option("communication", "communication", "You", Notification01Icon),
  option("security", "security", "You", LockPasswordIcon),
  option("shop", "shop", "Shop", Store01Icon),
  option("locations", "locations", "Shop", StoreLocation01Icon),
  option("team", "team", "Shop", UserGroupIcon),
  option("roles", "roles", "Shop", UserShield01Icon),
  option("documents", "documents", "Shop", Invoice03Icon),
  option("devices", "devices", "Shop", PrinterIcon),
  option("capabilities", "capabilities", "Customise", WorkflowSquare04Icon),
  option("sidebar", "sidebar", "Customise", SidebarLeftIcon),
  option("custom-fields", "customFields", "Customise", PropertyEditIcon),
  option("tags", "tags", "Customise", Tag01Icon),
  option("ai", "ai", "Customise", SparklesIcon),
  option("agents", "agents", "Customise", AiMagicIcon),
  option("warranty", "warranty", "Customise", Shield01Icon),
  option("quick-keys", "quickKeys", "Customise", GridViewIcon),
  option("tables", "tables", "Customise", RestaurantTableIcon),
  option("rooms", "rooms", "Customise", BedDoubleIcon),
  option("delivery-apps", "deliveryApps", "Customise", Motorbike01Icon),
  option("data", "data", "Data", ArrowDataTransferHorizontalIcon),
  option("integrations", "integrations", "Data", ApiIcon),
  option("activity", "activity", "Data", WorkHistoryIcon),
  option("trash", "trash", "Data", Delete02Icon),
  option("readiness", "readiness", "Help", Task01Icon),
  option("support", "support", "Help", CustomerSupportIcon),
  option("system", "system", "Help", InformationCircleIcon),
]

/**
 * Sections whose name or one-line description holds every word of `query`
 * (case and accents ignored), for the sidebar's Quick search and the phone
 * index. An empty query keeps them all.
 */
export function matchSections<Section extends SectionOption>(
  sections: readonly Section[],
  query: string,
  translate: (key: MessageKey) => string
): Section[] {
  const words = normalise(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...sections]
  return sections.filter((section) => {
    // A description still loading (it comes with the Settings text) reads
    // as its key; it matches nothing until it arrives.
    const description = translate(section.description)
    const haystack = normalise(
      `${translate(section.label)} ${description === section.description ? "" : description}`
    )
    return words.every((word) => haystack.includes(word))
  })
}

function normalise(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase()
}

export function isSettingsSection(value: unknown): value is SettingsSection {
  return SECTION_OPTIONS.some((section) => section.value === value)
}

/**
 * The Settings pages this person may open, grouped as You, Shop, Customise,
 * Data and Help.
 * `warrantyPending` is true until shop settings say whether warranties are on.
 */
export function useSettingsSections() {
  const { user } = useAuth()
  // Like the shell: a shop waiting for approval, or a person who still has
  // to create a first password, reads nothing yet.
  const open =
    Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user)
  const { features, pending } = useShop({ enabled: open })
  const visible = SECTION_OPTIONS.filter((section) => {
    if (!user) {
      if (
        section.value === "readiness" ||
        section.value === "support" ||
        section.value === "data" ||
        section.value === "roles" ||
        section.value === "custom-fields" ||
        section.value === "tags" ||
        section.value === "agents" ||
        section.value === "ai" ||
        section.value === "integrations" ||
        section.value === "activity" ||
        section.value === "trash"
      )
        return false
      if (section.value === "warranty") return features.warranties
      if (section.value === "tables") return false
      if (section.value === "rooms") return false
      if (section.value === "delivery-apps") return false
      return true
    }
    return settingsSectionVisible(section.value, {
      role: user.role,
      capabilities: user.capabilities,
      warrantiesEnabled: features.warranties,
      managed: user.identity?.kind === "managed",
      tableServiceEnabled: features.table_service,
      roomsEnabled: features.rooms,
      deliveryEnabled: features.delivery,
    })
  })
  // You, Shop, Customise, Data, then Help, always (owner decision, 12 Dec 2026).
  const groups = SECTION_GROUP_ORDER.map((name) => ({
    name,
    sections: visible.filter((section) => section.group === name),
  })).filter((group) => group.sections.length > 0)
  return {
    groups,
    visible: groups.flatMap((group) => group.sections),
    warrantyPending: pending,
  }
}
