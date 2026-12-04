// Cloudinary: upload and delete report photos.
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';

cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
  secure: true,
});

const FOLDER = 'powercare/reports';

/**
 * Uploads one image.
 * @param {Buffer} buffer
 * @param {string} name file name without extension, e.g. "pcn-000123-1"
 * @returns {Promise<{ url: string, publicId: string }>}
 */
export function uploadImage(buffer, name) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: FOLDER, public_id: name, resource_type: 'image', overwrite: false },
      (err, uploaded) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ url: uploaded.secure_url, publicId: uploaded.public_id });
      },
    );
    stream.end(buffer);
  });
}

/** @param {string} publicId */
export async function deleteImage(publicId) {
  await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
}
