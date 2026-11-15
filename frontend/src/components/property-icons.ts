import type { IconSvgElement } from "@hugeicons/react"
import {
  BarCode01Icon,
  Building03Icon,
  Calendar03Icon,
  Call02Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Folder01Icon,
  HashtagIcon,
  IdIcon,
  Image01Icon,
  Layers01Icon,
  Link01Icon,
  Location01Icon,
  Mail01Icon,
  Money03Icon,
  Note01Icon,
  Package01Icon,
  PaintBoardIcon,
  PercentIcon,
  RulerIcon,
  Shield01Icon,
  SmartPhone01Icon,
  Store01Icon,
  Tag01Icon,
  TextIcon,
  UserIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"

/**
 * The icon a property row shows before its label when the row names none
 * (DESIGN.md "Property rows"). One list for the whole app: a field called
 * "Price" or "Supplier" draws the same icon on every sheet, and a new word
 * is added here once. The first match wins, so narrower words come first.
 */
const PROPERTY_ICONS: readonly (readonly [RegExp, IconSvgElement])[] = [
  [/barcode|scan|imei|serial/i, BarCode01Icon],
  [/e-?mail/i, Mail01Icon],
  [/mobile|phone|whatsapp/i, Call02Icon],
  [/photo|picture|logo|image/i, Image01Icon],
  [/date|\bday\b|due|expires|valid|when|period|month/i, Calendar03Icon],
  [/time|hours|minutes/i, Clock01Icon],
  [/tax|vat|percent|rate|discount|margin/i, PercentIcon],
  [/account|till|wallet|method|paid (with|from|into)/i, Wallet01Icon],
  [
    /price|cost|amount|total|value|paid|balance|credit|limit|cash|money|fee|refund|charge/i,
    Money03Icon,
  ],
  [/customer|supplier|person|staff|cashier|owner|\bby\b|contact/i, UserIcon],
  [/company|business|organi[sz]ation/i, Building03Icon],
  [/shop|store|branch/i, Store01Icon],
  [/location|address|\bfrom\b|\bto\b|city|country|area|shelf/i, Location01Icon],
  [/brand|label|tag/i, Tag01Icon],
  [/category|group|folder/i, Folder01Icon],
  [/colou?r/i, PaintBoardIcon],
  [/storage|ram|memory|capacity|size|unit|weight|length|measure/i, RulerIcon],
  [/code|sku|number|\bno\b|reference|\bref\b/i, HashtagIcon],
  [/device|model|phone/i, SmartPhone01Icon],
  [/product|item|stock|quantity|qty|count|pieces|lot/i, Package01Icon],
  [/type|kind|variant|edition|option|condition|tracking/i, Layers01Icon],
  [/status|state|active/i, CheckmarkCircle02Icon],
  [/warranty|cover|policy/i, Shield01Icon],
  [/\bid\b|identity|passport|licen[cs]e|registration/i, IdIcon],
  [/link|url|website/i, Link01Icon],
  [/note|reason|description|comment|message|memo|terms|details/i, Note01Icon],
]

/** The icon for a property with this label; plain text when none fits. */
export function propertyIcon(label: string): IconSvgElement {
  for (const [words, icon] of PROPERTY_ICONS) if (words.test(label)) return icon
  return TextIcon
}
