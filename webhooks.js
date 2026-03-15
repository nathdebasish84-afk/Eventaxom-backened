// src/routes/webhooks.js
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { supabaseAdmin } = require('../config/supabase');
const { generateTicketQR } = require('../services/qr');
const { sendTicketEmail } = require('../services/email');

// POST /webhook/razorpay
router.post('/', async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  const body = req.body; // raw buffer

  // Verify webhook signature
  const expectedSig = crypto
    .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
    .update(body)
    .digest('hex');

  if (expectedSig !== signature) {
    console.warn('Invalid Razorpay webhook signature');
    return res.status(400).json({ error: 'Invalid signature' });
  }

  let event;
  try {
    event = JSON.parse(body.toString());
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  console.log('Razorpay webhook event:', event.event);

  try {
    switch (event.event) {
      case 'payment.captured': {
        const payment = event.payload.payment.entity;
        const orderId = payment.order_id;

        // Find pending booking
        const { data: booking } = await supabaseAdmin
          .from('bookings')
          .select('*, events(*), ticket_tiers(name), users(full_name, email, phone)')
          .eq('razorpay_order_id', orderId)
          .eq('payment_status', 'pending')
          .single();

        if (!booking) {
          console.warn('No pending booking for order:', orderId);
          break;
        }

        // Update booking status
        await supabaseAdmin
          .from('bookings')
          .update({
            payment_status: 'success',
            razorpay_payment_id: payment.id,
          })
          .eq('id', booking.id);

        // Generate tickets if not already created
        const { data: existingTickets } = await supabaseAdmin
          .from('tickets')
          .select('id')
          .eq('booking_id', booking.id);

        if (!existingTickets?.length) {
          const ticketsToCreate = [];
          for (let i = 0; i < booking.quantity; i++) {
            const qrData = await generateTicketQR({
              booking_id: booking.id,
              event_id: booking.event_id,
              user_id: booking.user_id,
              ticket_index: i + 1,
              total_tickets: booking.quantity,
            });
            ticketsToCreate.push({
              booking_id: booking.id,
              event_id: booking.event_id,
              user_id: booking.user_id,
              qr_code_data: qrData.encrypted,
              qr_code_url: qrData.url,
              status: 'active',
            });
          }
          const { data: tickets } = await supabaseAdmin
            .from('tickets')
            .insert(ticketsToCreate)
            .select();

          // Send email
          if (booking.users?.email) {
            await sendTicketEmail(
              booking.users.email,
              booking.users.full_name,
              booking,
              tickets
            );
          }
        }

        // Notification
        await supabaseAdmin.from('notifications').insert({
          user_id: booking.user_id,
          title: 'Payment Confirmed! 🎉',
          message: `Your tickets for "${booking.events?.title}" are ready!`,
          type: 'payment_confirmed',
          data: { booking_id: booking.id },
        });

        break;
      }

      case 'payment.failed': {
        const payment = event.payload.payment.entity;
        await supabaseAdmin
          .from('bookings')
          .update({ payment_status: 'failed' })
          .eq('razorpay_order_id', payment.order_id);
        break;
      }

      case 'refund.processed': {
        const refund = event.payload.refund.entity;
        const { data: booking } = await supabaseAdmin
          .from('bookings')
          .select('id, user_id, event_id, quantity')
          .eq('razorpay_payment_id', refund.payment_id)
          .single();

        if (booking) {
          await supabaseAdmin
            .from('bookings')
            .update({ payment_status: 'refunded' })
            .eq('id', booking.id);

          await supabaseAdmin
            .from('tickets')
            .update({ status: 'refunded' })
            .eq('booking_id', booking.id);

          await supabaseAdmin.from('notifications').insert({
            user_id: booking.user_id,
            title: 'Refund Processed',
            message: 'Your refund has been processed and will reflect in 5-7 business days.',
            type: 'refund_processed',
            data: { booking_id: booking.id },
          });
        }
        break;
      }
    }

    res.json({ status: 'ok' });
  } catch (err) {
    console.error('Webhook processing error:', err);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

module.exports = router;
