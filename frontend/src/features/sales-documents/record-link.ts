import { toast } from "@/lib/toast"

/** Copies a record's full address, for the sheet's More menu. */
export async function copyRecordLink(path: string) {
  try {
    await navigator.clipboard.writeText(
      new URL(path, window.location.origin).toString()
    )
    toast.success("Link copied.")
  } catch {
    toast.error("The link could not be copied.")
  }
}
