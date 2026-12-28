import { Router } from "express";
import multer from "multer";
import { authenticate } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rateLimit.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";

const r = Router();

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

// Memory storage: no temporary files are written to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(new ApiError(400, "Only JPEG, PNG, WebP or GIF images are allowed"));
    }
    cb(null, true);
  },
});

/** Detect the real image type from magic bytes (never trust extension/mimetype alone). */
function sniffImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function parseMultipart(req, res, next) {
  upload.single("image")(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return next(new ApiError(413, "Image must be 5 MB or smaller"));
    }
    if (err instanceof ApiError) return next(err);
    return next(new ApiError(400, "Invalid image upload"));
  });
}

async function uploadToImgBB(file) {
  const apiKey = process.env.IMGBB_API_KEY;
  if (!apiKey) throw new ApiError(503, "Image upload is not configured on the server");
  const base = process.env.IMGBB_API_URL || "https://api.imgbb.com/1/upload";
  const url = new URL(base);
  if (!url.searchParams.has("key")) url.searchParams.set("key", apiKey);

  const form = new FormData();
  form.append("image", new Blob([file.buffer], { type: file.mimetype }), file.originalname || "image");
  form.append("name", "bechedaw-upload");

  let resp;
  try {
    resp = await fetch(url.toString(), {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new ApiError(502, "Image upload service is unreachable. Please try again.");
  }
  let data = null;
  try { data = await resp.json(); } catch { /* non-JSON error body */ }
  const uploaded = data?.data;
  if (!resp.ok || !data?.success || !uploaded?.url) {
    throw new ApiError(502, "Image upload failed. Please try again.");
  }
  return uploaded;
}

r.post(
  "/image",
  authenticate,
  rateLimit(30, 60000),
  parseMultipart,
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) throw new ApiError(400, "No image file was provided (field name: image)");
    if (!ALLOWED_MIME.has(file.mimetype)) throw new ApiError(400, "Only JPEG, PNG, WebP or GIF images are allowed");
    const detected = sniffImageType(file.buffer);
    if (!detected) throw new ApiError(400, "File content is not a supported image");
    const uploaded = await uploadToImgBB(file);
    ok(res, 200, "Image uploaded", {
      data: {
        url: uploaded.url,
        displayUrl: uploaded.display_url || uploaded.url,
        thumbUrl: uploaded.thumb?.url || null,
        type: detected,
        size: file.size,
      },
    });
  })
);

export default r;
