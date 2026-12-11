import { httpAction } from "./_generated/server";
import { auth } from "./auth";
import router from "./router";
import { handleRazorpayWebhook } from "./razorpay";
import { verifyFileSignature } from "./lib/fileAccess";
import type { Id } from "./_generated/dataModel";

const http = router;

auth.addHttpRoutes(http);

http.route({
  path: "/razorpay",
  method: "POST",
  handler: handleRazorpayWebhook,
});

/**
 * Private files (KYC documents, chat attachments).
 *
 * The signature is minted by a query that has already checked the caller's
 * access (conversation participant or admin), so this route never has to trust
 * the browser's identity: an unsigned, expired or altered link is rejected and
 * the permanent `storage.getUrl()` value is never exposed. Bytes are streamed
 * from storage here.
 */
http.route({
  path: "/files",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const storageId = url.searchParams.get("id");
    const expiresAt = Number(url.searchParams.get("exp"));
    const signature = url.searchParams.get("sig") ?? "";

    if (!storageId || !(await verifyFileSignature(storageId, expiresAt, signature))) {
      return new Response("Forbidden", {
        status: 403,
        headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
    }

    const blob = await ctx.storage.get(storageId as Id<"_storage">);
    if (!blob) {
      return new Response("Not found", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    }

    return new Response(blob, {
      status: 200,
      headers: {
        "Content-Type": blob.type || "application/octet-stream",
        "Content-Disposition": "inline",
        // A private capability link must not end up in shared caches, and
        // should not outlive its short expiry in the browser's own cache.
        "Cache-Control": "private, max-age=60, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }),
});

export default http;
