// src/routes/tickets.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { decryptQRData } = require('../services/qr');

// ── GET /api/tickets/my ───────────────────────────────────
router.get('/my', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tickets')
      .select(`
        *,
        events(id, title, slug, banner_url, start_datetime, end_datetime, venue_name, city),
        bookings(booking_ref, booker_name, tier_id, ticket_tiers(name))
      `)
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/tickets/:ticket_number ──────────────────────
router.get('/:ticket_number', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tickets')
      .select(`
        *,
        events(*, organiser_profiles(org_name)),
        bookings(*, ticket_tiers(name))
      `)
      .eq('ticket_number', req.params.ticket_number)
      .single();

    if (error || !data) return res.status(404).json({ error: 'Ticket not found' });

    // Only allow owner or event organiser to view
    if (data.user_id !== req.user.id && req.user.role !== 'admin') {
      const { data: organiser } = await supabaseAdmin
        .from('organiser_profiles')
        .select('id')
        .eq('user_id', req.user.id)
        .single();

      if (!organiser || data.events.organiser_id !== organiser.id) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/tickets/scan ────────────────────────────────
// Used by organiser at entry gate
router.post('/scan', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  const { qr_data } = req.body;

  if (!qr_data) return res.status(400).json({ error: 'QR data required' });

  try {
    // Decrypt QR data
    let payload;
    try {
      payload = decryptQRData(qr_data);
    } catch (e) {
      return res.status(400).json({ error: 'Invalid QR code', valid: false });
    }

    const { b: booking_id, e: event_id, u: user_id, ts } = payload;

    // Check timestamp (tickets expire 24h after event end)
    const { data: event } = await supabaseAdmin
      .from('events').select('end_datetime, organiser_id').eq('id', event_id).single();

    if (!event) return res.status(404).json({ error: 'Event not found', valid: false });

    // Check organiser owns this event
    if (req.user.role !== 'admin') {
      const { data: organiser } = await supabaseAdmin
        .from('organiser_profiles').select('id').eq('user_id', req.user.id).single();
      if (!organiser || organiser.id !== event.organiser_id) {
        return res.status(403).json({ error: 'Not your event', valid: false });
      }
    }

    // Find the ticket
    const { data: ticket } = await supabaseAdmin
      .from('tickets')
      .select('*, users(full_name, phone, email), bookings(booking_ref, ticket_tiers(name))')
      .eq('booking_id', booking_id)
      .eq('event_id', event_id)
      .eq('user_id', user_id)
      .single();

    if (!ticket) return res.status(404).json({ error: 'Ticket not found', valid: false });

    if (ticket.status === 'used') {
      return res.status(200).json({
        valid: false,
        status: 'already_used',
        message: 'Ticket already scanned',
        checked_in_at: ticket.checked_in_at,
        attendee: ticket.users,
      });
    }

    if (ticket.status === 'cancelled') {
      return res.status(200).json({ valid: false, status: 'cancelled', message: 'Ticket cancelled' });
    }

    // Mark as used
    await supabaseAdmin
      .from('tickets')
      .update({
        status: 'used',
        checked_in_at: new Date().toISOString(),
        checked_in_by: req.user.id,
      })
      .eq('id', ticket.id);

    res.json({
      valid: true,
      status: 'checked_in',
      message: 'Entry approved ✓',
      ticket_number: ticket.ticket_number,
      booking_ref: ticket.bookings?.booking_ref,
      tier_name: ticket.bookings?.ticket_tiers?.name,
      attendee: {
        name: ticket.users?.full_name,
        phone: ticket.users?.phone,
        email: ticket.users?.email,
      },
      checked_in_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Scan error:', err);
    res.status(500).json({ error: err.message, valid: false });
  }
});

module.exports = router;
