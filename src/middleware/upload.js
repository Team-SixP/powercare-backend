// Photo uploads: multer in memory, images only, max 4 files of 5 MB.
// The file type is checked from the file's first bytes, not only the browser-supplied type.
import multer from 'multer';
import { AppError } from '../lib/AppError.js';
import { UPLOAD_LIMITS } from '../lib/choices.js';

const SIGNATURES = {
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': (bytes) =>
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (bytes) =>
    bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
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
  fileFilter: (_req, file, callback) => {
    if (UPLOAD_LIMITS.allowedTypes.includes(file.mimetype)) {
      callback(null, true);
    } else {
      callback(unsupported());
    }
  },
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
    const disguisedFile = req.files.find((photo) => !SIGNATURES[photo.mimetype]?.(photo.buffer));
    if (disguisedFile) return next(unsupported());
    next();
  });
}
