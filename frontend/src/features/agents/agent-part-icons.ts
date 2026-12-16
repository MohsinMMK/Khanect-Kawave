import {
  Analytics01Icon,
  Clock01Icon,
  File01Icon,
  Idea01Icon,
  Invoice01Icon,
  Mail01Icon,
  Money01Icon,
  Package01Icon,
  ShoppingBag01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import type { AgentPartIcon } from "./agent-message-parts"

/** The picture behind each icon a message part or suggestion may name. */
export const PART_ICONS: Record<AgentPartIcon, IconSvgElement> = {
  thinking: Idea01Icon,
  customers: UserGroupIcon,
  invoice: Invoice01Icon,
  payments: Money01Icon,
  email: Mail01Icon,
  file: File01Icon,
  time: Clock01Icon,
  stock: Package01Icon,
  reports: Analytics01Icon,
  supplier: ShoppingBag01Icon,
}
