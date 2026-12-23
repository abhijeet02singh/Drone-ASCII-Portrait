import { put, list } from "@vercel/blob";
import { randomBytes } from "node:crypto";

// Share API for Drone ASCII Portrait.
// POST /api/share  { image: "data:image/jpeg;base64,...", caption, mode, style, palette, detail }
//   -> stores the image + settings in Vercel Blob, returns { id, url }
// GET  /api/share?id=<id>
//   -> returns { image: <public image URL>, caption, mode, style, palette, detail }

const MAX_IMAGE_BYTES = 1_500_000;
const ID_PATTERN = /^[a-z0-9]{8,32}$/;

function cleanText(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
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

      const imgBlob = await put(`shares/${id}.${ext}`, buffer, {
        access: "public",
        contentType,
        addRandomSuffix: false,
      });

      const meta = {
        image: imgBlob.url,
        caption: cleanText(body.caption, 40),
        mode: cleanText(body.mode, 20) || "drone",
        style: cleanText(body.style, 40),
        palette: cleanText(body.palette, 40),
        detail: Number.isFinite(body.detail) ? Math.min(400, Math.max(40, body.detail)) : 160,
        createdAt: new Date().toISOString(),
      };
      await put(`shares/${id}.json`, JSON.stringify(meta), {
        access: "public",
        contentType: "application/json",
        addRandomSuffix: false,
      });

      const origin = `https://${req.headers.host}`;
      return res.status(200).json({ id, url: `${origin}/?s=${id}` });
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
      return res.status(200).json(meta);
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "method not allowed" });
  } catch (err) {
    console.error("share api error", err);
    return res.status(500).json({ error: "share failed" });
  }
}
