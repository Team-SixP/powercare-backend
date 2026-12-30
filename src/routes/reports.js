import express from 'express';
import crypto from 'crypto';
import { uploadMiddleware, processAndUploadPhotos } from '../middleware/secureUpload.js';
import { verifyTurnstile, validateAndSanitizeForm } from '../middleware/validateForm.js';
import { verifyQrTokenMiddleware } from '../utils/qrSecurity.js';

const router = express.Router();

router.post(
  '/api/v1/reports',
  uploadMiddleware,          // 1. Parses form text + photo buffers into memory (Max 8MB, 3 files)
  verifyTurnstile,           // 2. Blocks automated bots via Cloudflare Turnstile
  verifyQrTokenMiddleware,   // 3. Verifies QR HMAC signature & extracts property/building/unit
  validateAndSanitizeForm,   // 4. Validates schema with Zod & strips XSS tags with DOMPurify
  processAndUploadPhotos,    // 5. Inspects magic bytes, strips EXIF GPS data, converts to WebP, uploads to R2
  async (req, res) => {
    // Generate a high-entropy resident tracking code (prevents IDOR guessing)
    const referenceCode = `PC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    // The Backend Lead will connect their DB save logic here using:
    // req.qrLocation, req.cleanBody, req.uploadedPhotoKeys, referenceCode
    res.status(201).json({
      message: 'Fault reported successfully',
      referenceCode,
      location: req.qrLocation,
      sanitizedData: req.cleanBody,
      uploadedPhotos: req.uploadedPhotoKeys,
    });
  }
);

export default router;
