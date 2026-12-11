/** The Home page and its cards; loads with the `/` route. */
export const homePageEn = {
  // Shared words
  "home.accountingPeriod": "Books",
  "home.till": "Till",
  "home.unavailable": "Unavailable",
  "home.shopDetails": "Shop details",
  "home.addFirstProduct": "Add your first product",

  // Header and shop status
  "home.header.region": "Next action",
  "home.status.title": "Shop status",
  "home.status.askToOpenPeriod":
    "Ask an owner or accountant to open the books for today.",
  "home.period.checking": "Checking the books",
  "home.period.statusUnavailable": "Books status unavailable",
  "home.period.openNamed": "Open · {name}",
  "home.period.closedNamed": "Closed · {name}",
  "home.period.notOpen": "Not open for today",
  "home.period.explain":
    "Sales and other records can't be saved until the books are open for today.",
  "home.till.checking": "Checking till",
  "home.till.statusUnavailable": "Till status unavailable",
  "home.till.open": "Till is open",
  "home.till.closed": "Till is closed",
  "home.action.wait": "Wait",
  "home.action.retry": "Retry",
  "home.action.retryPeriod": "Retry books",
  "home.action.retryTill": "Retry till",
  "home.action.openPeriod": "Open the books for {year}",
  "home.action.reopenPeriod": "Reopen the books for {name}",
  "home.action.openPeriodShort": "Books",
  "home.action.openTill": "Open till",

  // Today's overview
  "home.overview.region": "Today's overview",
  "home.overview.salesToday": "Sales today",
  "home.overview.checking": "Checking…",
  "home.overview.salesNote": "Sales before returns · shop time",
  "home.overview.retry": "Retry figures",
  "home.overview.salesCount": "Number of sales",
  "home.overview.salesCountNote": "Sales made today",
  "home.overview.devices": "Devices in stock",
  "home.overview.devicesNote": "Available to sell",

  // Table service today
  "home.tables.region": "Table service today",
  "home.tables.open": "Open tables",
  "home.tables.openNote": "Tables with an order open",
  "home.tables.averageBill": "Average bill",
  "home.tables.averageBillNote": "Sales today per sale, before tips",
  "home.tables.topItems": "Top items today",
  "home.tables.noItems": "Nothing sold yet today",

  // Things to do
  "home.alerts.title": "Things to do",
  "home.alerts.note": "Items needing attention",
  "home.alerts.description": "What needs attention now",
  "home.alerts.checking": "Checking what needs attention.",
  "home.alerts.loadFailed": "Could not load this list. Try again.",
  "home.alerts.empty": "No current actions need attention.",
  "home.alerts.reload": "Reload alerts",

  // Sales & customers tasks
  "home.sales.heading": "Sales & customers",
  "home.sales.newSaleNote": "Add items and take payment",
  "home.sales.newInvoiceNote": "Bill a customer for a sale",
  "home.sales.newQuoteNote": "Send a customer a price before they buy",
  "home.sales.addCustomerNote": "Save a person or business you sell to",
  "home.sales.customersNote": "Find or update customer details",

  // Stock tasks
  "home.stock.headingBooks": "Stock & suppliers",
  "home.stock.headingDevices": "Stock & devices",
  "home.stock.purchaseNote":
    "Add stock you bought from a supplier, and what you paid",
  "home.stock.addItemNote": "Add a product, accessory or service to sell",
  "home.stock.addItemNoteGeneral": "Add a product or service to sell",
  "home.stock.addSupplierNote": "Save a business you buy stock from",
  "home.stock.browseCatalog": "Browse catalog",
  "home.stock.catalogNote": "Find products, accessories and services",
  "home.stock.devices": "View devices",
  "home.stock.devicesNote": "Find a device by its IMEI or serial number",

  // Shop details sheet
  "home.details.tillOpened": "Opened {date}",
  "home.details.currency": "Currency",
  "home.details.tax": "Tax",
  "home.details.checkingStatus": "Checking status",

  // Setup checklist
  "home.setup.title": "Setup checklist",
  "home.setup.progress": "{done} of {total} done",
  "home.setup.loadFailed": "Setup steps could not be loaded.",
  "home.setup.reload": "Reload checklist",
  "home.setup.product.text":
    "Brand, model and price. Scan its barcode so the till finds it.",
  "home.setup.stock": "Add your starting stock or record a purchase",
  "home.setup.stock.purchase":
    "Record what you bought with its cost. Saving adds the stock.",
  "home.setup.stock.opening": "Your stock is recorded.",
  "home.setup.sale": "Complete your first sale",
  "home.setup.sale.text": "Scan or search the items, then take payment.",
  "home.setup.team": "Add a staff member",
  "home.setup.team.text":
    "Optional. Cashiers and your accountant get their own sign-in.",
  "home.setup.done": "Done",
  "home.setup.toDo": "To do",
} satisfies Record<string, string>
