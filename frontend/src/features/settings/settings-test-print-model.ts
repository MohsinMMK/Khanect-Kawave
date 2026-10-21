import { useEffect, useState } from "react"

import type { DocumentPrintPreference } from "@/lib/document-print-preferences"
import type { Translate } from "@/lib/i18n/i18n"

export type PrintPaper = DocumentPrintPreference["paper"]

export const PRINT_PAPERS: readonly PrintPaper[] = ["thermal", "a4", "a5"]

export function paperLabel(paper: PrintPaper, t: Translate): string {
  switch (paper) {
    case "thermal":
      return t("settings.devices.paper.thermal")
    case "a4":
      return t("settings.devices.paper.a4")
    case "a5":
      return t("settings.devices.paper.a5")
  }
}

/**
 * Opens the browser print dialog for the Settings test page. `printing` is
 * true from the request until the browser reports the dialog closed
 * (`afterprint`), and the test page is mounted only while it is true, so
 * printing anything else never picks it up.
 */
export function useTestPrint() {
  const [request, setRequest] = useState(0)
  const [printing, setPrinting] = useState(false)

  useEffect(() => {
    if (request === 0) return
    let active = true
    const done = () => setPrinting(false)
    window.addEventListener("afterprint", done)
    async function open() {
      // Wait for the page and its fonts to render before the dialog opens.
      await new Promise((resolve) => window.requestAnimationFrame(resolve))
      await document.fonts?.ready
      if (active) window.print()
    }
    void open()
    return () => {
      active = false
      window.removeEventListener("afterprint", done)
    }
  }, [request])

  return {
    printing,
    print: () => {
      setPrinting(true)
      setRequest((current) => current + 1)
    },
  }
}
