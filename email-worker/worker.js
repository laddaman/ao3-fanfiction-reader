// Cloudflare Email Worker: forwards AO3 subscription emails to the server webhook.
// Setup: Cloudflare dashboard -> Email Routing -> route e.g. ao3@yourdomain.com to this worker.
// Set secrets:  wrangler secret put WEBHOOK_URL   (https://your-server/webhooks/email?secret=...)
export default {
  async email(message, env) {
    const from = message.from.toLowerCase();
    if (!from.endsWith("@archiveofourown.org")) {
      message.setReject("Only AO3 notifications are accepted");
      return;
    }
    const raw = await new Response(message.raw).arrayBuffer();
    const res = await fetch(env.WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "message/rfc822" },
      body: raw,
    });
    if (!res.ok) throw new Error(`webhook returned ${res.status}`); // Cloudflare will retry
  },
};
