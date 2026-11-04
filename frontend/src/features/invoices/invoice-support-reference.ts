import { toast } from "@/lib/toast"

/** Copies the invoice id staff read out to support. */
export async function copySupportReference(id: string) {
  try {
    await navigator.clipboard.writeText(id)
    toast.success("Support reference copied")
  } catch {
    toast.error("Could not copy the support reference.")
  }
}
