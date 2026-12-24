import { put, list, del } from "@vercel/blob";
import { randomBytes } from "node:crypto";

// Share API for Drone ASCII Portrait.
// POST /api/share  { image: "data:image/jpeg;base64,...", caption, mode, style, palette, detail }
//   -> stores the image + settings in Vercel Blob, returns { id, url, expiresAt }
// GET  /api/share?id=<id>
//   -> returns { image: <public image URL>, caption, mode, style, palette, detail, expiresAt }
// Shares expire after 7 days: blobs are uploaded with ttlDays so
// storage auto-deletes them, and expired links return 410 + get cleaned up.

const MAX_IMAGE_BYTES = 1_500_000;
const ID_PATTERN = /^[a-z0-9]{8,32}$/;
export const TTL_DAYS = 7;
const TTL_MS = TTL_DAYS * 24 * 60 * 60 * 1000;

function cleanText(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function expiryOf(meta) {
  if (meta.expiresAt) return new Date(meta.expiresAt).getTime();
  if (meta.createdAt) return new Date(meta.createdAt).getTime() + TTL_MS;
  return Infinity;
}

export default async function handler(req, res) {
  try {
    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const image = body.image;
      if (typeof image !== "string" || !image.startsWith("data:image/")) {
        return res.status(400).json({ error: "image data URL required" });
      }
      const base64 = image.split(",")[1] || "";
      const buffer = Buffer.from(base64, "base64");
      if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
        return res.status(413).json({ error: "image too large" });
      }
      const contentType = image.slice(5, image.indexOf(";")) || "image/jpeg";
      const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
      const id = randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + TTL_MS).toISOString();

      const imgBlob = await put(`shares/${id}.${ext}`, buffer, {
        access: "public",
        contentType,
        addRandomSuffix: false,
        ttlDays: TTL_DAYS,
      });

      const meta = {
        image: imgBlob.url,
        caption: cleanText(body.caption, 40),
        mode: cleanText(body.mode, 20) || "drone",
        style: cleanText(body.style, 40),
        palette: cleanText(body.palette, 40),
        background: cleanText(body.background, 40) || "midnight-city",
        detail: Number.isFinite(body.detail) ? Math.min(400, Math.max(40, body.detail)) : 160,
        scatter: Number.isFinite(body.scatter) ? Math.min(100, Math.max(0, body.scatter)) : 70,
        createdAt: now.toISOString(),
        expiresAt,
      };
      await put(`shares/${id}.json`, JSON.stringify(meta), {
        access: "public",
        contentType: "application/json",
        addRandomSuffix: false,
        ttlDays: TTL_DAYS,
      });

      const origin = `https://${req.headers.host}`;
      return res.status(200).json({ id, url: `${origin}/?s=${id}`, expiresAt });
    }

    if (req.method === "GET") {
      const id = String(req.query.id || "").toLowerCase();
      if (!ID_PATTERN.test(id)) {
        return res.status(400).json({ error: "invalid id" });
      }
      const { blobs } = await list({ prefix: `shares/${id}.json`, limit: 1 });
      if (!blobs.length) {
        return res.status(404).json({ error: "share not found" });
      }
      const metaRes = await fetch(blobs[0].url);
      if (!metaRes.ok) {
        return res.status(404).json({ error: "share not found" });
      }
      const meta = await metaRes.json();
      if (Date.now() > expiryOf(meta)) {
        // Expired: delete image + metadata from storage right away.
        const urls = [blobs[0].url, meta.image].filter(Boolean);
        try { await del(urls); } catch (e) { console.error("expiry cleanup failed", e); }
        return res.status(410).json({ error: "share expired" });
      }
      return res.status(200).json(meta);
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "method not allowed" });
  } catch (err) {
    console.error("share api error", err);
    return res.status(500).json({ error: "share failed" });
  }
}
