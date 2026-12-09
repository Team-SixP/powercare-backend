import multer from 'multer';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import crypto from 'crypto';

// Initialize Cloudflare R2 Client (S3-compatible)
const r2Client = new S3Client({
  region: 'auto',
  endpoint: `https://${process.env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});

// 1. Multer Middleware: Parses multipart/form-data in memory (Max 8MB per photo, max 3 photos)
export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 3,
  },
}).array('photos', 3);

// 2. Photo Security Pipeline: Inspects magic bytes, strips EXIF metadata, and uploads to R2
export async function processAndUploadPhotos(req, res, next) {
  if (!req.files || req.files.length === 0) {
    req.uploadedPhotoKeys = [];
    return next();
  }

  const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const uploadedKeys = [];

  try {
    for (const file of req.files) {
      // Inspect raw binary magic bytes (ignores spoofed file extensions)
      const detectedType = await fileTypeFromBuffer(file.buffer);
      if (!detectedType || !allowedMimeTypes.has(detectedType.mime)) {
        return res.status(400).json({
          error: 'Invalid file format. Only JPEG, PNG, and WebP images are allowed.',
        });
      }

      // Re-encode to fresh WebP: neutralizes embedded payloads & strips resident GPS/EXIF data
      const sanitizedBuffer = await sharp(file.buffer)
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();

      const objectKey = `fault-reports/${crypto.randomUUID()}.webp`;

      await r2Client.send(
        new PutObjectCommand({
          Bucket: process.env.R2_BUCKET_NAME,
          Key: objectKey,
          Body: sanitizedBuffer,
          ContentType: 'image/webp',
        })
      );

      uploadedKeys.push(objectKey);
    }

    req.uploadedPhotoKeys = uploadedKeys;
    next();
  } catch {
    return res.status(400).json({ error: 'Corrupted or unsafe image file rejected.' });
  }
}
