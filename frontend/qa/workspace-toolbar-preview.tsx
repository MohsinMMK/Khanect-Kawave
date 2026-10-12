/// <reference types="vite/client" />
import { useState } from "react"
import { createRoot } from "react-dom/client"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "../src/components/app-select"
import { buttonVariants } from "../src/components/ui/button"
import { Field, FieldLabel } from "../src/components/ui/field"
import { SidebarProvider } from "../src/components/ui/sidebar"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../src/components/ui/tabs"
import { TooltipProvider } from "../src/components/ui/tooltip"
import { WorkspaceToolbar } from "../src/components/workspace-toolbar"
import "../src/index.css"

const DATE_OPTIONS = [{ value: "today", label: "Today" }]

/** Browse / register page: every slot in use. */
export function ListPreview() {
  const [query, setQuery] = useState("")
  const [date, setDate] = useState("today")
  return (
    <Tabs defaultValue="invoices">
      <WorkspaceToolbar
        title="Invoices"
        meta={
          <time dir="ltr" className="hidden xl:inline">
            Tuesday 13 October 2026
          </time>
        }
        view={
          <TabsList variant="toolbar" aria-label="Register">
            <TabsTrigger value="invoices">Invoices</TabsTrigger>
            <TabsTrigger value="drafts">Drafts</TabsTrigger>
            <TabsTrigger value="returns">Returns</TabsTrigger>
          </TabsList>
        }
        search={{
          label: "Search invoices or customers",
          placeholder: "Find invoice number or customer",
          value: query,
          onValueChange: setQuery,
        }}
        filters={{
          appliedCount: date ? 1 : 0,
          onClear: () => setDate(""),
          children: (
            <Field>
              <FieldLabel htmlFor="preview-date">Filter by date</FieldLabel>
              <AppSelect
                id="preview-date"
                placeholder="All dates"
                clearLabel="All dates"
                value={date}
                onChange={setDate}
                options={DATE_OPTIONS}
              />
            </Field>
          ),
        }}
        chips={
          date
            ? [
                {
                  key: "date",
                  kind: "Date",
                  label: "Today",
                  clearLabel: "Clear date filter",
                  onClear: () => setDate(""),
                },
              ]
            : []
        }
        moreLabel="More invoice actions"
        moreActions={[{ label: "New sale", shortcut: "Alt+N" }]}
        primaryAction={{
          label: "New invoice",
          shortLabel: "New",
          render: <a href="#new" />,
        }}
      />
      <TabsContent value="invoices">
        <p className="text-sm text-muted-foreground">Records go here.</p>
      </TabsContent>
    </Tabs>
  )
}

/** Record / detail page: Back link, record number and a description. */
export function RecordPreview() {
  return (
    <WorkspaceToolbar
      title="KW-SI-00000042"
      titleProps={{ compact: true, wrapOnPhone: true }}
      description="Invoice · Fictional Retail Company · 2 October 2026"
      leading={
        <a
          href="#back"
          aria-label="Back to invoices"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </a>
      }
      moreActions={[
        { label: "View customer" },
        { label: "Cancel invoice", variant: "destructive" },
      ]}
      primaryAction={{ label: "Print invoice", shortLabel: "Print" }}
    />
  )
}

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <SidebarProvider defaultOpen={false}>
      <main className="page-frame flex min-h-svh w-full min-w-0 flex-col gap-6 bg-background px-4 py-6 text-foreground sm:px-6 sm:py-8 xl:px-10">
        <section id="list" className="flex min-w-0 flex-col gap-6">
          <ListPreview />
        </section>
        <section id="record" className="flex min-w-0 flex-col gap-6">
          <RecordPreview />
        </section>
        <section id="simple" className="flex min-w-0 flex-col gap-6">
          <WorkspaceToolbar title="Reports" />
        </section>
      </main>
    </SidebarProvider>
  </TooltipProvider>
)
