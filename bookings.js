// src/routes/bookings.js
const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate } = require('../middleware/auth');
const { generateTicketQR } = require('../services/qr');
const { sendTicketEmail } = require('../services/email');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// ── POST /api/bookings/initiate ────────────────────────────
// Step 1: Create Razorpay order
router.post('/initiate', authenticate, async (req, res) => {
  const { event_id, tier_id, quantity, coupon_code, special_requirements } = req.body;

  try {
    // Fetch event and tier
    const { data: event } = await supabaseAdmin
      .from('events').select('*').eq('id', event_id).single();
    const { data: tier } = await supabaseAdmin
      .from('ticket_tiers').select('*').eq('id', tier_id).single();

    if (!event || event.status !== 'approved') {
      return res.status(404).json({ error: 'Event not available' });
    }
    if (!tier || !tier.is_active) {
      return res.status(400).json({ error: 'Ticket tier not available' });
    }

    // Check availability
    const available = tier.capacity - tier.sold_count;
    if (quantity > available) {
      return res.status(400).json({ error: `Only ${available} tickets left` });
    }

    // Price calculation
    let unit_price = tier.price;
    const subtotal = unit_price * quantity;
    const PLATFORM_FEE_PCT = parseFloat(process.env.PLATFORM_FEE_PERCENTAGE || 5);
    const GST_PCT = parseFloat(process.env.GST_PERCENTAGE || 18);
    let platform_fee = (subtotal * PLATFORM_FEE_PCT) / 100;
    const gst_amount = ((subtotal + platform_fee) * GST_PCT) / 100;
    let discount_amount = 0;
    let coupon_id = null;

    // Apply coupon
    if (coupon_code) {
      const { data: coupon } = await supabaseAdmin
        .from('coupons')
        .select('*')
        .eq('code', coupon_code.toUpperCase())
        .eq('is_active', true)
        .single();

      if (coupon && (!coupon.valid_until || new Date(coupon.valid_until) > new Date())) {
        if (!coupon.usage_limit || coupon.used_count < coupon.usage_limit) {
          if (subtotal >= coupon.min_order_amount) {
            if (coupon.discount_type === 'percentage') {
              discount_amount = (subtotal * coupon.discount_value) / 100;
              if (coupon.max_discount) discount_amount = Math.min(discount_amount, coupon.max_discount);
            } else {
              discount_amount = coupon.discount_value;
            }
            coupon_id = coupon.id;
          }
        }
      }
    }

    const total_amount = Math.max(0, subtotal + platform_fee + gst_amount - discount_amount);

    if (tier.price === 0) {
      // Free ticket - skip payment
      return await createFreeBooking({
        req, res, event, tier, quantity, subtotal, platform_fee: 0,
        gst_amount: 0, discount_amount, coupon_id, total_amount: 0, special_requirements,
      });
    }

    // Create Razorpay order (amount in paise)
    const rzpOrder = await razorpay.orders.create({
      amount: Math.round(total_amount * 100),
      currency: 'INR',
      receipt: `axm_${Date.now()}`,
      notes: {
        event_id, tier_id, user_id: req.user.id,
        event_title: event.title, quantity: String(quantity),
      },
    });

    // Create pending booking
    const { data: booking, error } = await supabaseAdmin
      .from('bookings')
      .insert({
        user_id: req.user.id,
        event_id, tier_id, quantity,
        unit_price, subtotal, platform_fee, gst_amount,
        total_amount, discount_amount, coupon_id,
        payment_status: 'pending',
        razorpay_order_id: rzpOrder.id,
        booker_name: req.user.full_name,
        booker_email: req.user.email,
        booker_phone: req.user.phone || '',
        special_requirements,
      })
      .select().single();

    if (error) throw error;

    res.json({
      booking_id: booking.id,
      razorpay_order_id: rzpOrder.id,
      razorpay_key_id: process.env.RAZORPAY_KEY_ID,
      amount: total_amount,
      currency: 'INR',
      breakdown: { subtotal, platform_fee, gst_amount, discount_amount, total_amount },
      event: { title: event.title, banner_url: event.banner_url },
    });
  } catch (err) {
    console.error('Booking initiate error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/bookings/confirm ─────────────────────────────
// Step 2: Verify payment signature and confirm booking
router.post('/confirm', authenticate, async (req, res) => {
  const { booking_id, razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;

  try {
    // Verify signature
    const body = razorpay_order_id + '|' + razorpay_payment_id;
    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body).digest('hex');

    if (expectedSignature !== razorpay_signature) {
      await supabaseAdmin.from('bookings')
        .update({ payment_status: 'failed' }).eq('id', booking_id);
      return res.status(400).json({ error: 'Payment verification failed' });
    }

    // Fetch booking
    const { data: booking } = await supabaseAdmin
      .from('bookings')
      .select('*, events(*), ticket_tiers(name)')
      .eq('id', booking_id).eq('user_id', req.user.id).single();

    if (!booking) return res.status(404).json({ error: 'Booking not found' });

    // Update booking
    await supabaseAdmin.from('bookings').update({
      payment_status: 'success',
      razorpay_payment_id, razorpay_signature,
    }).eq('id', booking_id);

    // Generate tickets
    const ticketsToCreate = [];
    for (let i = 0; i < booking.quantity; i++) {
      const qrData = await generateTicketQR({
        booking_id: booking.id,
        event_id: booking.event_id,
        user_id: req.user.id,
        ticket_index: i + 1,
        total_tickets: booking.quantity,
      });
      ticketsToCreate.push({
        booking_id: booking.id,
        event_id: booking.event_id,
        user_id: req.user.id,
        qr_code_data: qrData.encrypted,
        qr_code_url: qrData.url,
        status: 'active',
      });
    }
    const { data: tickets } = await supabaseAdmin
      .from('tickets').insert(ticketsToCreate).select();

    // Update coupon usage
    if (booking.coupon_id) {
      await supabaseAdmin.rpc('increment_coupon_usage', { coupon_id: booking.coupon_id });
    }

    // Send email
    await sendTicketEmail(req.user.email, req.user.full_name, booking, tickets);

    // Create notification
    await supabaseAdmin.from('notifications').insert({
      user_id: req.user.id,
      title: 'Booking Confirmed! 🎉',
      message: `Your tickets for "${booking.events.title}" are ready!`,
      type: 'booking_confirmed',
      data: { booking_id: booking.id, event_id: booking.event_id },
    });

    res.json({ message: 'Booking confirmed', booking_ref: booking.booking_ref, tickets });
  } catch (err) {
    console.error('Confirm error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Helper: Create free booking ───────────────────────────
async function createFreeBooking({ req, res, event, tier, quantity, ...pricing }) {
  const { data: booking } = await supabaseAdmin
    .from('bookings')
    .insert({
      user_id: req.user.id,
      event_id: event.id, tier_id: tier.id, quantity,
      unit_price: 0, ...pricing,
      payment_status: 'success',
      booker_name: req.user.full_name,
      booker_email: req.user.email,
      booker_phone: req.user.phone || '',
    })
    .select().single();

  const ticketsToCreate = [];
  for (let i = 0; i < quantity; i++) {
    const qrData = await generateTicketQR({
      booking_id: booking.id, event_id: event.id,
      user_id: req.user.id, ticket_index: i + 1, total_tickets: quantity,
    });
    ticketsToCreate.push({
      booking_id: booking.id, event_id: event.id, user_id: req.user.id,
      qr_code_data: qrData.encrypted, qr_code_url: qrData.url, status: 'active',
    });
  }
  const { data: tickets } = await supabaseAdmin
    .from('tickets').insert(ticketsToCreate).select();

  await sendTicketEmail(req.user.email, req.user.full_name, booking, tickets);
  return res.status(201).json({ message: 'Free booking confirmed', booking_ref: booking.booking_ref, tickets });
}

// ── GET /api/bookings/my ───────────────────────────────────
router.get('/my', authenticate, async (req, res) => {
  const { page = 1, limit = 10 } = req.query;
  try {
    const from = (page - 1) * limit;
    const { data, error, count } = await supabaseAdmin
      .from('bookings')
      .select(`
        *, 
        events(id, title, slug, banner_url, start_datetime, venue_name, city),
        ticket_tiers(name),
        tickets(id, ticket_number, qr_code_url, status)
      `, { count: 'exact' })
      .eq('user_id', req.user.id)
      .eq('payment_status', 'success')
      .order('created_at', { ascending: false })
      .range(from, from + limit - 1);

    if (error) throw error;
    res.json({ bookings: data, pagination: { page: +page, limit: +limit, total: count } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/bookings/:ref ────────────────────────────────
router.get('/:ref', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('bookings')
      .select(`*, events(*), ticket_tiers(*), tickets(*)`)
      .eq('booking_ref', req.params.ref)
      .eq('user_id', req.user.id)
      .single();
    if (error || !data) return res.status(404).json({ error: 'Booking not found' });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
