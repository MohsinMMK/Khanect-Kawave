import type { IconSvgElement } from "@hugeicons/react"
import {
  ArrowUpRight01Icon,
  Call02Icon,
  Copy01Icon,
  GoogleIcon,
  Mail01Icon,
  WhatsappIcon,
} from "@hugeicons/core-free-icons"

import {
  copyText,
  gmailComposeHref,
  mailtoHref,
  telHref,
  webHref,
  whatsAppHref,
} from "@/lib/contact-links"
import { formatPhone } from "@/lib/phone-number"

/** The kinds of value a cell offers quick actions for. */
export type CellActionKind = "phone" | "email" | "url"

/** One quick action on a cell's value: a link to open or a thing to do. */
export type CellAction = {
  label: string
  icon: IconSvgElement
} & ({ href: string; newTab?: boolean } | { run: () => void })

/** The pill's first button and the menu behind ⋯. */
export type CellActions = { copy: CellAction; menu: CellAction[] }

/**
 * What a phone, email or link cell offers (owner decision 15 Nov 2026):
 * Copy first, then the ways to reach it. A number WhatsApp cannot read gets
 * no WhatsApp; a link that is not http or https is only copied.
 */
export function defaultCellActions(
  kind: CellActionKind,
  value: string
): CellActions | null {
  const text = value.trim()
  if (!text) return null
  if (kind === "phone") {
    const number = formatPhone(text)
    const chat = whatsAppHref(text)
    return {
      copy: {
        label: "Copy number",
        icon: Copy01Icon,
        run: () => void copyText(number, "Mobile number copied."),
      },
      menu: [
        { label: "Call", icon: Call02Icon, href: telHref(text) },
        ...(chat
          ? [
              {
                label: "WhatsApp",
                icon: WhatsappIcon,
                href: chat,
                newTab: true,
              },
            ]
          : []),
      ],
    }
  }
  if (kind === "email")
    return {
      copy: {
        label: "Copy email address",
        icon: Copy01Icon,
        run: () => void copyText(text, "Email address copied."),
      },
      menu: [
        { label: "Open in mail app", icon: Mail01Icon, href: mailtoHref(text) },
        {
          label: "Open in Gmail",
          icon: GoogleIcon,
          href: gmailComposeHref(text),
          newTab: true,
        },
      ],
    }
  const open = webHref(text)
  return {
    copy: {
      label: "Copy link",
      icon: Copy01Icon,
      run: () => void copyText(text, "Link copied."),
    },
    menu: open
      ? [
          {
            label: "Open link",
            icon: ArrowUpRight01Icon,
            href: open,
            newTab: true,
          },
        ]
      : [],
  }
}
