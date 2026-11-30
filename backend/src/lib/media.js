import crypto from 'node:crypto'
import { fileTypeFromBuffer } from 'file-type'
import sharp from 'sharp'
import { config } from '../config.js'
import { db } from '../db/index.js'
import { storage } from '../providers/storage.js'
import { badRequest, hmac, log, safeEqual } from './util.js'

const HOUR = 3_600_000
const signature = (id, exp) => hmac(`${id}.${exp}`, config.MEDIA_SECRET)

export const publicMediaUrl = (id) => (id ? `${config.PUBLIC_API_URL}/api/v1/media/${id}` : null)

/**
 * Post media always uses a short-lived signed URL. It is only created after the API has checked
 * that the viewer may see the post. Expiry is rounded so that phones can still cache images.
 */
export function signedMediaUrl(id) {
  const exp = Math.ceil(Date.now() / HOUR) * HOUR + HOUR
  return `${publicMediaUrl(id)}?exp=${exp}&sig=${signature(id, exp)}`
}
export const signatureValid = (id, exp, sig) => Number(exp) > Date.now() && safeEqual(signature(id, exp), sig ?? '')

const IMAGE = new Set(['image/jpeg', 'image/png', 'image/webp'])

/** Checks the real file content, not its name or the declared type, then stores a cleaned copy. */
export async function saveUpload(ownerId, purpose, buffer) {
  const type = await fileTypeFromBuffer(buffer)
  let output = buffer, kind, mime, ext, width = null, height = null
  if (type && IMAGE.has(type.mime)) {
    if (buffer.length > config.MAX_IMAGE_MB * 1024 * 1024) throw badRequest(`Images can be up to ${config.MAX_IMAGE_MB} MB.`, 'FILE_TOO_LARGE')
    try {
      // Re-encoding removes location data and anything hidden in the file. The pixel limit stops decompression bombs.
      const size = purpose === 'avatar' ? 512 : 1600
      const result = await sharp(buffer, { limitInputPixels: 40_000_000 }).rotate()
        .resize({ width: size, height: size, fit: purpose === 'avatar' ? 'cover' : 'inside', withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
      output = result.data; width = result.info.width; height = result.info.height
    } catch {
      throw badRequest('This image could not be read.', 'INVALID_FILE')
    }
    kind = 'image'; mime = 'image/webp'; ext = 'webp'
  } else if (type?.mime === 'video/mp4' && purpose === 'post') {
    kind = 'video'; mime = 'video/mp4'; ext = 'mp4'
  } else {
    throw badRequest(purpose === 'post' ? 'Upload a JPG, PNG or WebP image, or an MP4 video.' : 'Upload a JPG, PNG or WebP image.', 'INVALID_FILE')
  }
  const id = crypto.randomUUID()
  const key = `${kind}/${id.slice(0, 2)}/${id}.${ext}`
  await storage.put(key, output, mime)
  try {
    await db.query(
      `INSERT INTO media_assets (id, owner_id, purpose, kind, mime, size_bytes, width, height, storage_key, is_public) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, ownerId, purpose, kind, mime, output.length, width, height, key, purpose !== 'post'])
  } catch (e) {
    await storage.remove(key).catch(() => {})
    throw e
  }
  return { id, kind, url: purpose === 'post' ? signedMediaUrl(id) : publicMediaUrl(id) }
}

/** Claims an upload for one use. It must belong to this user, match the purpose and be unused. */
export async function attachMedia(tx, ownerId, mediaId, purpose) {
  if (!mediaId) return null
  const row = await tx.one(
    "UPDATE media_assets SET status = 'attached' WHERE id = $1 AND owner_id = $2 AND purpose = $3 AND status = 'uploaded' RETURNING id, kind",
    [mediaId, ownerId, purpose])
  if (!row) throw badRequest('This upload is missing or has already been used. Please upload the file again.', 'INVALID_MEDIA')
  return row
}
export const releaseMedia = (tx, mediaId) => mediaId && tx.query("UPDATE media_assets SET status = 'removed' WHERE id = $1", [mediaId])

/** Deletes removed files, and uploads that were never used within a day. Run by the scheduler. */
export async function cleanMedia() {
  const rows = await db.many(
    "SELECT id, storage_key FROM media_assets WHERE status = 'removed' OR (status = 'uploaded' AND created_at < now() - interval '1 day') LIMIT 200")
  for (const m of rows) {
    try {
      // The row goes first and only if still unused, so a file that was just attached is never deleted.
      const gone = await db.one("DELETE FROM media_assets WHERE id = $1 AND status <> 'attached' RETURNING id", [m.id])
      if (gone) await storage.remove(m.storage_key)
    } catch (e) {
      log('error', 'media cleanup failed', { mediaId: m.id, error: e.message })
    }
  }
}
