// src/routes/payments.js
const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const { authenticate } = require('../middleware/auth');
const { supabaseAdmin } = require('../config/supabase');

const razorpay = new Razorpay({
  key_id:    process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// GET payment config
router.get('/config', (req, res) => {
  res.json({ key_id: process.env.RAZORPAY_KEY_ID });
});

// GET /api/payments/history
router.get('/history', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('bookings')
      .select('id, booking_ref, total_amount, payment_status, razorpay_payment_id, created_at, events(title)')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
