import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import { FormSheet } from "@/components/form-sheet"
import { Button, buttonVariants } from "@/components/ui/button"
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
        title: "Setup checklist",
        ownerOnly: true,
        text: "On Home, add your first product, add your starting stock or record a purchase, and complete your first sale. Each row opens its task and ticks itself; the checklist goes away when those are done.",
      },
      {
        to: "/settings",
        title: "Settings",
        text: "Owner: review shop details, staff access, locations, receipt settings and the setup checklist. Appearance is available to all staff.",
      },
      {
        to: "/accounting",
        title: "Accounting",
        text: "Review the chart of accounts, opening balances and open periods. Financial reports show the effect of saved transactions.",
      },
    ],
  },
  {
    title: "Add customers and suppliers",
    roles: ["owner", "accountant", "cashier"],
    text: "Customers are who you sell to; suppliers are who you buy from. One record can be both, so search first and use one record for the same person or business.",
    links: [
      {
        to: "/customers",
        title: "Customers",
        text: "Choose Add customer and enter the name and phone; email and other details are optional. Open a customer to start a new sale for them, or add the customer during a sale. An owner can archive and later restore a record; records are never permanently deleted. Owners and accountants can import CSV or Excel from More.",
      },
      {
        to: "/suppliers",
        title: "Suppliers",
        text: "Choose Add supplier and enter the company, contact and phone. Payment terms are under More details. If you buy from an existing customer, use their record as a supplier too instead of adding a second one.",
      },
    ],
  },
  {
    title: "Build your catalog",
    roles: ["owner", "accountant"],
    text: "A product is a brand and model. Each item is what you sell: a device has an IMEI or serial number, and an accessory is counted by quantity.",
    textWithoutDevices:
      "A product is a brand and model. Each item is what you sell, counted by quantity.",
    links: [
      {
        to: "/catalog",
        title: "Catalog",
        text: "Add a product, then its items. Choose device (IMEI or serial number) or accessory (counted by quantity), and set a selling price. Import CSV or Excel from More, check the preview and save. Adding or importing products does not add stock.",
        textWithoutDevices:
          "Add a product, then its items, and set a selling price. Import CSV or Excel from More, check the preview and save. Adding or importing products does not add stock.",
      },
      {
        to: "/purchases",
        title: "Purchases",
        textWithoutDevices:
          "Choose or add a supplier and record goods already received, with their costs and quantities. Add a missing item in Catalog, then refresh the item choices without losing this draft. Check before saving; receiving updates stock and what you owe the supplier.",
        text: "Choose or add a supplier and record goods already received, with their costs, quantities or IMEI and serial numbers. Add a missing item in Catalog, then refresh the item choices without losing this draft. Check before saving; receiving updates stock and what you owe the supplier.",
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
        text: "Choose or add the customer when needed, add items, check quantities and prices, then choose payment. Check the final sale before completing it and printing the receipt; it then appears on the customer's page.",
      },
      {
        to: "/invoices",
        title: "Invoices",
        text: "Find a sale, review its invoice and payments, or start a return against the original items.",
      },
      {
        to: "/quotes",
        title: "Quotes",
        text: "Prepare a quote or sales order before the customer buys. Check its status and remaining quantities as you continue the sale.",
      },
    ],
  },
  {
    title: "Manage money and stock",
    roles: ["owner", "accountant"],
    text: "Use the original document and the customer or supplier when following up a transaction so balances and stock stay connected.",
    links: [
      {
        to: "/money",
        title: "Cash & payments",
        text: "Take customer payments, pay suppliers and record expenses from Money. Open and close the till from More.",
      },
      {
        to: "/stock-movements",
        title: "Stock history",
        text: "Trace purchases, sales, returns and stock corrections back to their documents.",
      },
      {
        to: "/stocktakes",
        title: "Stock counts",
        text: "Count stock at a location, check the differences, then apply the count.",
      },
      {
        to: "/transfers",
        title: "Transfers",
        text: "Move available stock between locations and check the quantities before saving.",
      },
      {
        to: "/lots",
        title: "Batches & expiry",
        text: "Check batch quantities and expiry dates. Open a batch to trace its stock.",
      },
      {
        to: "/reports",
        title: "Reports",
        text: "Choose a report, dates and location. Read the results or export them. Financial statements are available from Accounting.",
      },
    ],
  },
  {
    title: "Handle exceptions and device support",
    roles: ["owner", "accountant", "cashier"],
    text: "Use these when the shop has turned them on in Settings → Features. Always check the original item and document first.",
    links: [
      {
        to: "/devices",
        title: "Devices",
        capability: "device_identity",
        text: "Search by IMEI or serial number. Open a device to see its status, location and purchase or sale history.",
      },
      {
        to: "/trade-ins",
        title: "Trade-ins",
        capability: "trade_ins",
        booksOnly: true,
        text: "Record the customer’s device and its IMEI or serial number, agree its value, then check the linked purchase and sale before saving.",
      },
      {
        to: "/warranties",
        title: "Warranties",
        capability: "warranties",
        text: "Find the original device or sale, check coverage, then record and follow up a claim. Check the claim status and next step.",
      },
      {
        to: "/adjustments",
        title: "Stock corrections",
        ownerOnly: true,
        text: "Owner: choose the location and stock, record the reason and the difference in quantity, then check before saving. Use Purchases for new stock.",
      },
    ],
  },
] as const

/** Copy without IMEI words when the shop has device tracking off. */
function guideText(
  entry: { text: string; textWithoutDevices?: string },
  capabilities?: RetailCapabilities
) {
  return capabilities?.device_identity === false && entry.textWithoutDevices
    ? entry.textWithoutDevices
    : entry.text
}

function canShowGuideLink(
  link: (typeof stages)[number]["links"][number],
  role: Role,
  capabilities?: RetailCapabilities
) {
  if ("ownerOnly" in link && role !== "owner") return false
  if ("booksOnly" in link && role === "cashier") return false
  if ("capability" in link && capabilities?.[link.capability] === false)
    return false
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
              <p className="mb-4 text-sm text-muted-foreground">
                {guideText(stage, capabilities)}
              </p>
              <div className="flex flex-col gap-4">
                {stage.links.map((link) => (
                  <div key={`${link.title}-${link.to}`}>
                    <Link
                      to={link.to}
                      onClick={() => onOpenChange(false)}
                      className={buttonVariants({
                        variant: "link",
                        size: "text-link",
                      })}
                    >
                      {link.title}
                    </Link>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {guideText(link, capabilities)}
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
              Open Search & actions to start a task or find a record.
            </li>
            <li className="flex items-center gap-2">
              <span dir="ltr">
                <Kbd>g</Kbd> then <Kbd>h i q p c m r s</Kbd>
              </span>
              Go to Home, Invoices, Quotes, Purchases, Catalog, Cash & payments,
              Reports or Settings — only pages your role can open.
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
          Reopen this guide, the welcome or the screen tour from Search &
          actions or Settings › Help. Available actions depend on your role and
          the shop’s enabled features.
        </p>
      </div>
    </FormSheet>
  )
}
