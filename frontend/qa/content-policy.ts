import type { Plugin } from "vite-plus"

/**
 * What a page of the built app may load and run. Nothing comes from another
 * site, and no script may be written into the page itself: text a customer or
 * staff member typed can never turn into running code.
 *
 * - `script-src 'wasm-unsafe-eval'`: the camera scanner's reader is WebAssembly,
 *   served with the app. It allows compiled modules only, never text as code
 *   (that would be `'unsafe-eval'`).
 * - `style-src 'unsafe-inline'`: components set inline styles.
 * - `data:` and `blob:` images: chosen photos, public document logos, masks.
 * - `blob:` workers: the spreadsheet reader unpacks files in one.
 *
 * Framing is refused by the web server's `X-Frame-Options`; a policy written
 * in the page cannot do that.
 */
export const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ")

/** Writes the policy into the built page. The dev server's live reload needs
 * inline scripts and a socket, so it runs without one. */
export function contentPolicy(): Plugin {
  return {
    name: "kawave-content-policy",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: {
          "http-equiv": "Content-Security-Policy",
          content: CONTENT_POLICY,
        },
        injectTo: "head-prepend",
      },
    ],
  }
}
