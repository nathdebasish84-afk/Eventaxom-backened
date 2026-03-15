// src/services/otp.js
// Uses Twilio Verify for OTP
const twilio = require('twilio');

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
const VERIFY_SERVICE_SID = process.env.TWILIO_VERIFY_SERVICE_SID;

async function sendOTP(phoneNumber) {
  // phoneNumber must be in E.164 format: +91XXXXXXXXXX
  const verification = await client.verify.v2
    .services(VERIFY_SERVICE_SID)
    .verifications.create({ to: phoneNumber, channel: 'sms' });
  return verification.status;
}

async function verifyOTP(phoneNumber, code) {
  try {
    const verificationCheck = await client.verify.v2
      .services(VERIFY_SERVICE_SID)
      .verificationChecks.create({ to: phoneNumber, code });
    return verificationCheck.status === 'approved';
  } catch {
    return false;
  }
}

module.exports = { sendOTP, verifyOTP };
