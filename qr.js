// src/services/qr.js
const QRCode = require('qrcode');
const crypto = require('crypto');

const ENCRYPTION_KEY = process.env.QR_ENCRYPTION_KEY || 'default_key_32_chars_change_this!';
const ALGORITHM = 'aes-256-gcm';

function encryptQRData(data) {
  const iv = crypto.randomBytes(16);
  const key = crypto.scryptSync(ENCRYPTION_KEY, 'salt', 32);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(JSON.stringify(data), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

function decryptQRData(encryptedStr) {
  const [ivHex, authTagHex, encryptedData] = encryptedStr.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const key = crypto.scryptSync(ENCRYPTION_KEY, 'salt', 32);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encryptedData, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return JSON.parse(decrypted);
}

async function generateTicketQR({ booking_id, event_id, user_id, ticket_index, total_tickets }) {
  const payload = {
    b: booking_id,      // booking_id
    e: event_id,        // event_id
    u: user_id,         // user_id
    i: ticket_index,    // ticket index
    t: total_tickets,   // total tickets
    ts: Date.now(),     // timestamp (anti-replay)
  };

  const encrypted = encryptQRData(payload);

  // Generate QR as base64 data URL
  const qrOptions = {
    errorCorrectionLevel: 'H',
    type: 'image/png',
    quality: 0.92,
    margin: 2,
    width: 400,
    color: {
      dark: '#1a1a2e',
      light: '#ffffff',
    },
  };

  const url = await QRCode.toDataURL(encrypted, qrOptions);

  return { encrypted, url };
}

async function generateQRBuffer(data) {
  return await QRCode.toBuffer(data, {
    errorCorrectionLevel: 'H',
    width: 400,
    margin: 2,
  });
}

module.exports = { generateTicketQR, decryptQRData, encryptQRData, generateQRBuffer };
