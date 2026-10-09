import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import { FormSheet } from "@/components/form-sheet"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Kbd } from "@/components/ui/kbd"
import { usesCommandKey } from "@/features/sales-documents/use-editor-shortcuts"
import type { RetailCapabilities, Role } from "@/lib/types"

const stages = [
  {
    title: "Set up your shop",
    roles: ["owner", "accountant"],
    text: "Confirm your shop details, locations and accounting period before recording transactions.",
    links: [
      {
        to: "/",
        title: "Get ready to sell",
        ownerOnly: true,
        text: "On Home, add a sellable item, open a period, and record opening stock or a purchase. The card disappears when those are recorded.",
      },
      {
        to: "/settings",
        title: "Settings",
        text: "Owner: review shop details, staff access, locations, receipt settings and readiness. Appearance is available to all staff.",
      },
      {
        to: "/accounting",
        title: "Accounting",
        text: "Review the chart of accounts, opening balances and open periods. Financial reports show the effect of posted transactions.",
      },
    ],
  },
  {
    title: "Add customers and suppliers",
    roles: ["owner", "accountant", "cashier"],
    text: "A party can be a customer, a supplier, or both. Search first and use one record for the same person or business.",
    links: [
      {
        to: "/parties",
        title: "Customers & suppliers",
        text: "Choose Add party, enter the name, roles and any known contact details, then save. Open the profile for posted transaction history and account statements. An owner can archive and later restore a record; records are never permanently deleted. Owners and accountants can import CSV or Excel from More.",
      },
    ],
  },
  {
    title: "Build your catalog",
    roles: ["owner", "accountant"],
    text: "A product groups variants. Each variant is a sellable SKU; an accessory uses quantity tracking and a device uses serialized tracking.",
    links: [
      {
        to: "/catalog",
        title: "Catalog",
        text: "Add a product, then its variants. Choose serialized tracking for devices or quantity tracking for accessories, and set a selling price. Import CSV or Excel from More, preview issues and save. Catalog creation and import do not add stock.",
      },
      {
        to: "/purchases",
        title: "Purchases",
        text: "Choose or add a supplier and record goods already received, with their costs, quantities or identifiers. Add a missing SKU in Catalog, then refresh item choices without losing this draft. Review before posting; receiving updates inventory and the supplier balance.",
      },
      {
        to: "/purchase-orders",
        title: "Purchase orders",
        text: "Plan what to buy from a supplier. Add the supplier here if needed. An order does not add stock; receive against it when the goods arrive.",
      },
    ],
  },
  {
    title: "Serve a customer",
    roles: ["owner", "accountant", "cashier"],
    text: "Check that stock is available and the accounting period is open. Open a till before taking cash.",
    links: [
      {
        to: "/sell",
        title: "New sale",
        text: "Choose or add the customer when needed, add items, review quantities and prices, then select payment. Review the final sale before posting and printing the receipt; it appears on the customer profile after posting.",
      },
      {
        to: "/invoices",
        title: "Invoices",
        text: "Find a sale, review its invoice and payments, or start a return against the original items.",
      },
      {
        to: "/quotes",
        title: "Quotes",
        text: "Prepare a quotation, sales order or held cart before fulfillment. Review its status and remaining quantities as you continue the sale.",
      },
    ],
  },
  {
    title: "Manage money and stock",
    roles: ["owner", "accountant"],
    text: "Use the original document and party when following up a transaction so balances and stock stay connected.",
    links: [
      {
        to: "/money",
        title: "Money",
        text: "Receive customer payments, pay suppliers and manage deposits. Till & clearing contains cash-session and settlement workflows. Each action guides you through selection, details and review.",
      },
      {
        to: "/stock-movements",
        title: "Stock movements",
        text: "Trace receipts, sales, returns and adjustments back to their source documents.",
      },
      {
        to: "/stocktakes",
        title: "Stocktakes",
        text: "Count stock at a location, review differences, then complete the count using the permitted approval flow.",
      },
      {
        to: "/transfers",
        title: "Transfers",
        text: "Move available stock between locations and review the quantities before posting.",
      },
      {
        to: "/lots",
        title: "Lots & expiry",
        text: "Review batch quantities and expiry dates. Open a lot to trace the related stock.",
      },
      {
        to: "/reports",
        title: "Reports",
        text: "Select a report, dates and location. Review the results or export them. Accounting financial statements are available from Accounting.",
      },
    ],
  },
  {
    title: "Handle exceptions and device support",
    roles: ["owner", "accountant", "cashier"],
    text: "Use these workflows when the shop enables them. Always review the original item and document first.",
    links: [
      {
        to: "/devices",
        title: "Devices",
        capability: "device_identity",
        text: "Search by IMEI or serial number. Open a device to review its status, location, identifiers and purchase or sale history.",
      },
      {
        to: "/trade-ins",
        title: "Trade-in",
        capability: "trade_ins",
        booksOnly: true,
        text: "Record the customer’s device and identifiers, agree the buyback value, then review the connected purchase and sale before posting.",
      },
      {
        to: "/warranties",
        title: "Warranties",
        capability: "warranties",
        text: "Find the original device or sale, check coverage, then record and follow up a claim. Review the claim status and next action.",
      },
      {
        to: "/adjustments",
        title: "Adjustments",
        ownerOnly: true,
        text: "Owner: select the location and stock, record the reason and quantity difference, then review before posting. Use receiving for new serialized stock.",
      },
    ],
  },
] as const

function canShowGuideLink(
  link: (typeof stages)[number]["links"][number],
  role: Role,
  capabilities?: RetailCapabilities
) {
  if ("ownerOnly" in link && role !== "owner") return false
  if ("booksOnly" in link && role === "cashier") return false
  if ("capability" in link && !capabilities?.[link.capability]) return false
  return true
}

export function GettingStartedGuide({
  open,
  onOpenChange,
  role,
  capabilities,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  role: Role
  capabilities?: RetailCapabilities
}) {
  const visibleStages = stages
    .filter((stage) => (stage.roles as readonly string[]).includes(role))
    .map((stage) => ({
      ...stage,
      links: stage.links.filter((link) =>
        canShowGuideLink(link, role, capabilities)
      ),
    }))
    .filter((stage) => stage.links.length > 0)
  return (
    <FormSheet
      showMobileClose={false}
      open={open}
      onOpenChange={onOpenChange}
      title="Getting started"
      description="Follow the steps in order, or jump to the task you need."
      size="lg"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {visibleStages.map((stage, index) => (
          <Collapsible
            key={stage.title}
            defaultOpen={index === 0}
            variant="guide-stage"
          >
            <CollapsibleTrigger variant="guide-stage">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-background text-xs">
                {index + 1}
              </span>
              <span className="flex-1">{stage.title}</span>
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                aria-hidden="true"
                className="size-4"
              />
            </CollapsibleTrigger>
            <CollapsibleContent variant="guide-stage">
              <p className="mb-4 text-sm text-muted-foreground">{stage.text}</p>
              <div className="flex flex-col gap-4">
                {stage.links.map((link) => (
                  <div key={`${link.title}-${link.to}`}>
                    <Link
                      to={link.to}
                      onClick={() => onOpenChange(false)}
                      className="text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                    >
                      {link.title}
                    </Link>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {link.text}
                    </p>
                  </div>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ))}
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Keyboard shortcuts</h3>
          <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
            <li className="flex items-center gap-2">
              <span dir="ltr">
                <Kbd>{usesCommandKey() ? "⌘K" : "Ctrl K"}</Kbd>
              </span>
              Open the command palette to start a task or find a record.
            </li>
            <li className="flex items-center gap-2">
              <span dir="ltr">
                <Kbd>g</Kbd> then <Kbd>h i q p c m r s</Kbd>
              </span>
              Go to Home, Invoices, Quotes, Purchases, Catalog, Money, Reports
              or Settings — only pages your role can open.
            </li>
            <li className="flex items-center gap-2">
              <span dir="ltr">
                <Kbd>/</Kbd>
              </span>
              Focus the page search field.
            </li>
          </ul>
        </div>
        <p className="text-sm text-muted-foreground">
          You can reopen this guide from Help & shortcuts. Available actions
          depend on your role and the shop’s enabled features.
        </p>
      </div>
    </FormSheet>
  )
}
