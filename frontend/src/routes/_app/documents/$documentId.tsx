import { createFileRoute } from "@tanstack/react-router"

import { DocumentPage } from "@/features/documents/document-page"
import { prefetchDocument } from "@/lib/prefetch"

/**
 * `/documents/<id>`: a saved record's full page. A failed prefetch leaves
 * the page to show its own retry, or its not-found message and Remove pin.
 */
export const Route = createFileRoute("/_app/documents/$documentId")({
  loader: ({ context, params }) =>
    prefetchDocument(context.queryClient, params.documentId).catch(
      () => undefined
    ),
  component: DocumentPage,
})
