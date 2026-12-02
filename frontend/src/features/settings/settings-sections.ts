import {
  CustomerSupportIcon,
  DatabaseExportIcon,
  GridViewIcon,
  Invoice03Icon,
  LockPasswordIcon,
  Mail01Icon,
  Motorbike01Icon,
  PaletteIcon,
  PrinterIcon,
  RestaurantTableIcon,
  Settings01Icon,
  Shield01Icon,
  StoreLocation01Icon,
  Task01Icon,
  Store01Icon,
  UserCircleIcon,
  UserGroupIcon,
  WorkflowSquare04Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { useAuth } from "@/lib/auth"
import type { MessageKey } from "@/lib/i18n/i18n"
import { settingsQueryOptions } from "@/lib/settings-query"

import { settingsSectionVisible, type SettingsSection } from "./settings-model"

/** Settings pages in display order, shared by the sidebar and `/settings`. */
export type SectionGroupName = "You" | "Shop" | "Help"

export type SectionOption = {
  value: SettingsSection
  label: MessageKey
  group: SectionGroupName
  icon: typeof Store01Icon
}

export const SECTION_GROUP_LABELS: Record<SectionGroupName, MessageKey> = {
  You: "settings.group.you",
  Shop: "settings.group.shop",
  Help: "settings.group.help",
}

export const SECTION_OPTIONS: SectionOption[] = [
  {
    value: "profile",
    label: "settings.section.profile",
    group: "You",
    icon: UserCircleIcon,
  },
  {
    value: "security",
    label: "settings.section.security",
    group: "You",
    icon: LockPasswordIcon,
  },
  {
    value: "communication",
    label: "settings.section.communication",
    group: "You",
    icon: Mail01Icon,
  },
  {
    value: "appearance",
    label: "settings.section.appearance",
    group: "You",
    icon: PaletteIcon,
  },
  {
    value: "devices",
    label: "settings.section.devices",
    group: "You",
    icon: PrinterIcon,
  },
  {
    value: "shop",
    label: "settings.section.shop",
    group: "Shop",
    icon: Store01Icon,
  },
  {
    value: "locations",
    label: "settings.section.locations",
    group: "Shop",
    icon: StoreLocation01Icon,
  },
  {
    value: "documents",
    label: "settings.section.documents",
    group: "Shop",
    icon: Invoice03Icon,
  },
  {
    value: "warranty",
    label: "settings.section.warranty",
    group: "Shop",
    icon: Shield01Icon,
  },
  {
    value: "quick-keys",
    label: "settings.section.quickKeys",
    group: "Shop",
    icon: GridViewIcon,
  },
  {
    value: "tables",
    label: "settings.section.tables",
    group: "Shop",
    icon: RestaurantTableIcon,
  },
  {
    value: "delivery-apps",
    label: "settings.section.deliveryApps",
    group: "Shop",
    icon: Motorbike01Icon,
  },
  {
    value: "team",
    label: "settings.section.team",
    group: "Shop",
    icon: UserGroupIcon,
  },
  {
    value: "capabilities",
    label: "settings.section.capabilities",
    group: "Shop",
    icon: WorkflowSquare04Icon,
  },
  {
    value: "readiness",
    label: "settings.section.readiness",
    group: "Help",
    icon: Task01Icon,
  },
  {
    value: "support",
    label: "settings.section.support",
    group: "Help",
    icon: CustomerSupportIcon,
  },
  {
    value: "data",
    label: "settings.section.data",
    group: "Help",
    icon: DatabaseExportIcon,
  },
  {
    value: "system",
    label: "settings.section.system",
    group: "Help",
    icon: Settings01Icon,
  },
]

export function isSettingsSection(value: unknown): value is SettingsSection {
  return SECTION_OPTIONS.some((section) => section.value === value)
}

/**
 * The Settings pages this person may open, grouped as You, Shop and Help.
 * `warrantyPending` is true until shop settings say whether warranties are on.
 */
export function useSettingsSections() {
  const { user } = useAuth()
  // Like the shell: a shop waiting for approval, or a person who still has
  // to create a first password, reads nothing yet.
  const open =
    Boolean(user) && !waitingForAccess(user) && !needsFirstPassword(user)
  const settings = useQuery({ ...settingsQueryOptions(), enabled: open })
  const warrantiesEnabled = settings.data
    ? settings.data.capabilities.warranties
    : undefined
  const visible = SECTION_OPTIONS.filter((section) => {
    if (!user) {
      if (
        section.value === "readiness" ||
        section.value === "support" ||
        section.value === "data"
      )
        return false
      if (section.value === "warranty") return warrantiesEnabled !== false
      if (section.value === "tables") return false
      if (section.value === "delivery-apps") return false
      return true
    }
    return settingsSectionVisible(section.value, {
      role: user.role,
      capabilities: user.capabilities,
      warrantiesEnabled,
      managed: user.identity?.kind === "managed",
      tableServiceEnabled: settings.data?.capabilities.table_service,
      deliveryEnabled: settings.data?.capabilities.delivery,
    })
  })
  const sectionsIn = (group: SectionGroupName) =>
    visible.filter((section) => section.group === group)
  const you = { name: "You" as const, sections: sectionsIn("You") }
  const shop = { name: "Shop" as const, sections: sectionsIn("Shop") }
  const help = { name: "Help" as const, sections: sectionsIn("Help") }
  // You, then Shop, then Help, always (owner decision, 21 Oct 2026).
  const groups = [you, shop, help].filter((group) => group.sections.length > 0)
  return {
    groups,
    visible: groups.flatMap((group) => group.sections),
    warrantyPending: settings.isPending,
  }
}
