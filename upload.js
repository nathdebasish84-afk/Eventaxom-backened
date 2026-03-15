// src/services/upload.js
const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');
const { CloudinaryStorage } = require('multer-storage-cloudinary');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const eventBannerStorage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: 'eventaxom/banners',
    allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
    transformation: [{ width: 1280, height: 720, crop: 'fill', quality: 'auto' }],
  },
});

const orgLogoStorage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: 'eventaxom/logos',
    allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
    transformation: [{ width: 400, height: 400, crop: 'fill', quality: 'auto' }],
  },
});

const uploadImage  = multer({ storage: eventBannerStorage, limits: { fileSize: 5 * 1024 * 1024 } });
const uploadLogo   = multer({ storage: orgLogoStorage,     limits: { fileSize: 2 * 1024 * 1024 } });

module.exports = { uploadImage, uploadLogo, cloudinary };
