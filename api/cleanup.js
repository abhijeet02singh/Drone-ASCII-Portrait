import { list, del } from "@vercel/blob";
import { expiryOf } from "./share.js";

// Daily cleanup (Vercel Cron): delete share images + metadata older than
// 7 days so storage never fills up. Blobs also carry ttlDays as a backstop.
export default async function handler(req, res) {
  const ua = req.headers["user-agent"] || "";
  const secret = process.env.CRON_SECRET;
  const authorized =
    ua.startsWith("vercel-cron/") ||
    (secret && req.headers.authorization === `Bearer ${secret}`);
  if (!authorized) {
    return res.status(401).json({ error: "unauthorized" });
  }

  let cursor;
  let checked = 0;
  let deleted = 0;
  try {
    do {
      const page = await list({ prefix: "shares/", cursor, limit: 100 });
      cursor = page.cursor;
      for (const blob of page.blobs) {
        if (!blob.pathname.endsWith(".json")) continue;
        checked++;
        try {
          const metaRes = await fetch(blob.url);
          if (!metaRes.ok) continue;
          const meta = await metaRes.json();
          if (Date.now() > expiryOf(meta)) {
            const urls = [blob.url, meta.image].filter(Boolean);
            await del(urls);
            deleted++;
          }
        } catch (e) {
          console.error("cleanup item failed", blob.pathname, e);
        }
      }
    } while (cursor);
    return res.status(200).json({ checked, deleted });
  } catch (err) {
    console.error("cleanup failed", err);
    return res.status(500).json({ error: "cleanup failed", checked, deleted });
  }
}
