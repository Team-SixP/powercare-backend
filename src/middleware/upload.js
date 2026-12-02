// Photo uploads: multer in memory, images only, max 4 files of 5 MB.
// The file type is checked from the file's first bytes, not only the browser-supplied type.
import multer from 'multer';
import { AppError } from '../lib/AppError.js';
import { UPLOAD_LIMITS } from '../lib/choices.js';

const SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) =>
    b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};

const unsupported = () =>
  new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Photos must be JPEG, PNG or WebP');

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: UPLOAD_LIMITS.maxPhotoBytes,
    files: UPLOAD_LIMITS.maxPhotos,
    fields: 10,
    fieldSize: 10 * 1024,
  },
  fileFilter: (_req, file, cb) =>
    UPLOAD_LIMITS.allowedTypes.includes(file.mimetype) ? cb(null, true) : cb(unsupported()),
});

function toAppError(err) {
  if (!(err instanceof multer.MulterError)) return err;
  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return new AppError(413, 'FILE_TOO_LARGE', 'Each photo must be 5 MB or smaller');
    case 'LIMIT_FILE_COUNT':
      return new AppError(400, 'TOO_MANY_PHOTOS', `Send at most ${UPLOAD_LIMITS.maxPhotos} photos`);
    case 'LIMIT_UNEXPECTED_FILE':
      return new AppError(400, 'VALIDATION_ERROR', 'Photos must be sent in the "photos" field');
    default:
      return new AppError(400, 'VALIDATION_ERROR', 'Invalid form data');
  }
}

/** Parses multipart "photos" into req.files (empty array when none). */
export function photoUpload(req, res, next) {
  parser.array('photos', UPLOAD_LIMITS.maxPhotos)(req, res, (err) => {
    if (err) return next(toAppError(err));
    req.files ??= [];
    const fake = req.files.find((f) => !SIGNATURES[f.mimetype]?.(f.buffer));
    if (fake) return next(unsupported());
    next();
  });
}
