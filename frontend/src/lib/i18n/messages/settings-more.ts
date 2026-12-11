/**
 * Settings pages added with the 12 Dec 2026 designs: shared states, Roles &
 * permissions, Notifications, Custom fields, Tags, Activity log, Trash,
 * Sidebar and Imports & exports.
 */
export const settingsMoreEn = {
  // Shared states
  "settings.states.notYet": "Not available yet",
  "settings.states.notYetDescription":
    "This page arrives with the next Kawave update. Nothing is lost meanwhile.",
  "settings.states.forbidden": "Your job can't open this page. Ask the owner.",
  "settings.states.loadFailed": "This page didn't load",
  "settings.states.saved": "Saved",
  "settings.states.changedElsewhere":
    "Someone else changed this page. The latest version is shown; make your change again.",
  "settings.trash.inTrash": "In the trash",
  "settings.trash.empty":
    "Nothing in the trash. Archived customers, suppliers, fields and agents show here.",
  "settings.trash.kind.customer": "Customer",
  "settings.trash.kind.supplier": "Supplier",
  "settings.trash.kind.customField": "Field",
  "settings.trash.kind.agent": "Agent",
  "settings.trash.itemTitle": "{kind}: {name}",
  "settings.trash.restore": "Restore",
  "settings.trash.restoreNamed": "Restore {name}",
  "settings.trash.restored": "{name} is back.",
  "settings.activity.export": "Export",
  "settings.activity.tabs": "What changed",
  "settings.activity.category.all": "All",
  "settings.activity.category.sales": "Sales",
  "settings.activity.category.money": "Money",
  "settings.activity.category.stock": "Stock",
  "settings.activity.category.team": "Team",
  "settings.activity.category.settings": "Settings",
  "settings.activity.search": "Search activity",
  "settings.activity.person": "Person",
  "settings.activity.everyone": "Everyone",
  "settings.activity.today": "Today",
  "settings.activity.empty": "Nothing has happened yet.",
  "settings.activity.noMatches": "Nothing matches these filters.",
  "settings.activity.more": "Show older",
  "settings.roles.reset": "Reset",
  "settings.roles.resetDone": "Every job is back to the usual permissions.",
  "settings.roles.resetTitle": "Reset every job's permissions?",
  "settings.roles.resetDescription":
    "Each job goes back to the usual permissions. Changes made for one person stay.",
  "settings.roles.keep": "Keep",
  "settings.roles.matrix": "What each job can do",
  "settings.roles.capability": "Permission",
  "settings.roles.people": "{count} people",
  "settings.roles.cell": "{job}: {capability}",
  "settings.roles.otherGroup": "Other",
  "settings.notify.channels": "Where updates reach you",
  "settings.notify.channel.in_app": "In the app",
  "settings.notify.channel.in_appHint": "The bell at the top of the app.",
  "settings.notify.channel.email": "Email",
  "settings.notify.channel.emailHint": "Sent to your sign-in email.",
  "settings.notify.preset.everything": "Everything",
  "settings.notify.preset.focused": "Only what needs me",
  "settings.notify.preset.off": "Off",
  "settings.notify.preset.custom": "Custom",
  "settings.notify.custom": "Custom: pick each update",
  "settings.notify.update": "Update",
  "settings.notify.cell": "{event} by {channel}",
  "settings.notify.event.online_order": "A new online order",
  "settings.notify.event.quote_decided":
    "A customer approves or declines a quote",
  "settings.notify.event.invoice_overdue": "An invoice becomes overdue",
  "settings.notify.event.item_low": "An item runs low",
  "settings.notify.event.purchase_received": "A purchase is received",
  "settings.notify.event.new_device_sign_in": "A sign-in from a new device",
  "settings.notify.timing": "When",
  "settings.notify.dailySummary": "Daily summary",
  "settings.notify.dailySummaryHint":
    "One email with the day's sales and what needs you.",
  "settings.notify.dailySummaryTime": "Summary time",
  "settings.notify.quietHours": "Quiet hours",
  "settings.notify.quietHoursHint":
    "Nothing pings during these hours; updates wait in the app.",
  "settings.notify.quietFrom": "From",
  "settings.notify.quietTo": "to",
  "settings.fields.kind.customer": "Customer",
  "settings.fields.kind.item": "Item",
  "settings.fields.kind.sale": "Sale",
  "settings.fields.kinds": "Record type",
  "settings.fields.new": "New field",
  "settings.fields.edit": "Edit",
  "settings.fields.editNamed": "Edit {name}",
  "settings.fields.on": "{kind} fields",
  "settings.fields.empty":
    "No fields yet. New field adds one to every record of this type.",
  "settings.fields.filled": "Filled on {count}",
  "settings.tags.empty":
    "No tags fields yet. Add one from Custom fields with the Tags type.",
  "settings.tags.noChoices": "No tags yet.",
  "settings.tags.hidden": "Hidden",
  "settings.tags.count": "{count} records",
  "settings.sidebar.pinned": "Pinned",
  "settings.sidebar.noPins":
    "Nothing pinned. Pin a page or record from its menu.",
  "settings.sidebar.unpin": "Unpin",
  "settings.sidebar.unpinNamed": "Unpin {name}",
  "settings.sidebar.hidden": "Hidden from the sidebar",
  "settings.sidebar.noHidden": "Nothing hidden.",
  "settings.sidebar.show": "Show",
  "settings.sidebar.start": "Start again",
  "settings.sidebar.resetHint":
    "Shows every hidden row and opens every group. Pins stay.",
  "settings.sidebar.reset": "Reset",
  "settings.data.exports": "Exports",
  "settings.data.history": "Past imports",
  "settings.data.noImports": "No imports yet.",
  "settings.data.importTitle": "{kind}: {rows} rows",
  "settings.data.kind.items": "Items",
  "settings.data.kind.customers": "Customers",
  "settings.data.kind.suppliers": "Suppliers",
  "settings.data.import.title": "Import",
  "settings.data.import.kind": "What to import",
  "settings.data.import.upload": "Upload a CSV file",
  "settings.data.import.hint.items":
    "One item per row, with a header row. You’ll match columns next.",
  "settings.data.import.hint.customers":
    "One customer per row, with a header row. You’ll check them next.",
  "settings.data.import.hint.suppliers":
    "One supplier per row, with a header row. You’ll check them next.",
  "settings.data.import.choose": "Choose file",
  "settings.data.import.sample": "Use a sample file",
  "settings.data.export.sales": "Sales",
  "settings.data.export.salesHint": "Every sale with its lines.",
  "settings.data.export.items": "Items and stock",
  "settings.data.export.customers": "Customers",
  "settings.data.export.open": "Open to download",
  "settings.data.backup": "Full backup",
  "settings.data.backupHint": "Every record and setting, as one file.",
  "settings.data.status.done": "Done",

  // One line under each page title, also matched by Quick search (owner
  // decision, 12 Dec 2026).
  "settings.sectionHint.profile":
    "How you appear on receipts, chats and the activity log.",
  "settings.sectionHint.security":
    "Your password, two-step sign-in and devices.",
  "settings.sectionHint.communication":
    "Choose where you hear about sales, quotes, money and stock. Presets keep it simple; Custom lets you pick each one.",
  "settings.sectionHint.appearance": "Only changes this browser for you.",
  "settings.sectionHint.devices":
    "Receipts, labels and barcode scanners. Set per till.",
  "settings.sectionHint.shop": "Printed on every receipt, invoice and quote.",
  "settings.sectionHint.locations":
    "Each location has its own stock and tills.",
  "settings.sectionHint.team":
    "People and their jobs. Each person’s job sets what they can do.",
  "settings.sectionHint.roles":
    "Each job comes with these. You can still change one person in Team. The owner can always do everything.",
  "settings.sectionHint.documents":
    "New documents start with these. Sent ones never change.",
  "settings.sectionHint.capabilities":
    "Turn parts of Kawave on or off. Hidden parts keep their records.",
  "settings.sectionHint.sidebar":
    "Choose what the sidebar shows. Hidden pages stay reachable from search.",
  "settings.sectionHint.customFields":
    "Add your own fields to customers, items and sales. They appear as rows on each record, where anyone with access can fill them in.",
  "settings.sectionHint.tags":
    "Tags group records in tables, lists and filters. Hidden tags stay on records but aren’t offered for new ones.",
  "settings.sectionHint.agents": "Helpers and what they read.",
  "settings.sectionHint.warranty": "How long your warranties last by default.",
  "settings.sectionHint.quickKeys": "Buttons for the items you sell most.",
  "settings.sectionHint.tables": "Your floor plan of tables.",
  "settings.sectionHint.rooms": "The rooms guests can stay in.",
  "settings.sectionHint.deliveryApps": "Talabat, Snoonu and other channels.",
  "settings.sectionHint.data":
    "Bring items, customers or suppliers in from a spreadsheet, and take your records out any time.",
  "settings.sectionHint.activity":
    "Every change to sales, money, stock, team and settings.",
  "settings.sectionHint.trash":
    "Archived customers, suppliers, fields and agents wait here. Restore brings one back. Posted sales and payments never come here.",
  "settings.sectionHint.readiness": "What is left before your shop is ready.",
  "settings.sectionHint.support": "Write to the Khanect team.",
  "settings.sectionHint.system": "Version, checks and Learn Kawave.",
} satisfies Record<string, string>
