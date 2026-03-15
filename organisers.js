// src/routes/organisers.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

// ── POST /api/organisers/register ─────────────────────────
router.post('/register', authenticate, async (req, res) => {
  const { org_name, org_description, org_website, upi_id } = req.body;
  if (!org_name) return res.status(400).json({ error: 'Organisation name required' });

  try {
    // Check if already organiser
    const { data: existing } = await supabaseAdmin
      .from('organiser_profiles').select('id').eq('user_id', req.user.id).single();
    if (existing) return res.status(409).json({ error: 'Already registered as organiser' });

    // Create profile
    const { data: profile, error } = await supabaseAdmin
      .from('organiser_profiles')
      .insert({ user_id: req.user.id, org_name, org_description, org_website, upi_id })
      .select().single();
    if (error) throw error;

    // Update user role
    await supabaseAdmin.from('users').update({ role: 'organiser' }).eq('id', req.user.id);

    res.status(201).json(profile);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/organisers/profile ───────────────────────────
router.get('/profile', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('organiser_profiles')
      .select('*')
      .eq('user_id', req.user.id)
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/organisers/dashboard ─────────────────────────
router.get('/dashboard', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  try {
    const { data: organiser } = await supabaseAdmin
      .from('organiser_profiles').select('id').eq('user_id', req.user.id).single();
    if (!organiser) return res.status(404).json({ error: 'Organiser profile not found' });

    const [
      { data: events },
      { data: recentBookings },
    ] = await Promise.all([
      supabaseAdmin
        .from('events')
        .select('id, title, slug, status, tickets_sold, total_capacity, min_price, start_datetime, banner_url, city, category')
        .eq('organiser_id', organiser.id)
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('bookings')
        .select('id, booking_ref, quantity, total_amount, created_at, payment_status, events(title), ticket_tiers(name)')
        .in('event_id', events?.map(e => e.id) || [])
        .eq('payment_status', 'success')
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    const totalRevenue = recentBookings?.reduce((s, b) => s + parseFloat(b.total_amount || 0), 0) || 0;
    const totalTicketsSold = events?.reduce((s, e) => s + (e.tickets_sold || 0), 0) || 0;
    const activeEvents = events?.filter(e => e.status === 'approved').length || 0;

    // Revenue by day (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const { data: revenueHistory } = await supabaseAdmin
      .from('bookings')
      .select('created_at, total_amount')
      .in('event_id', events?.map(e => e.id) || [])
      .eq('payment_status', 'success')
      .gte('created_at', thirtyDaysAgo.toISOString());

    res.json({
      stats: { totalRevenue, totalTicketsSold, activeEvents, totalEvents: events?.length || 0 },
      events: events || [],
      recentBookings: recentBookings || [],
      revenueHistory: revenueHistory || [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/organisers/events/:id/analytics ──────────────
router.get('/events/:id/analytics', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  try {
    const { data: organiser } = await supabaseAdmin
      .from('organiser_profiles').select('id').eq('user_id', req.user.id).single();

    const { data: event } = await supabaseAdmin
      .from('events').select('*, ticket_tiers(*)').eq('id', req.params.id).single();

    if (!event || (event.organiser_id !== organiser?.id && req.user.role !== 'admin')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { data: bookings } = await supabaseAdmin
      .from('bookings')
      .select('*')
      .eq('event_id', req.params.id)
      .eq('payment_status', 'success');

    const revenue = bookings?.reduce((s, b) => s + parseFloat(b.total_amount || 0), 0) || 0;
    const ticketsSold = bookings?.reduce((s, b) => s + (b.quantity || 0), 0) || 0;

    // Sales by tier
    const byTier = {};
    bookings?.forEach(b => {
      if (!byTier[b.tier_id]) byTier[b.tier_id] = { count: 0, revenue: 0 };
      byTier[b.tier_id].count += b.quantity;
      byTier[b.tier_id].revenue += parseFloat(b.total_amount);
    });

    res.json({ event, revenue, ticketsSold, bookings, byTier });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/organisers/events/:id/attendees/download ─────
router.get('/events/:id/attendees/download', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  try {
    const { data: tickets } = await supabaseAdmin
      .from('tickets')
      .select(`
        ticket_number, status, checked_in_at,
        bookings(booking_ref, booker_name, booker_email, booker_phone, quantity),
        ticket_tiers(name)
      `)
      .eq('event_id', req.params.id)
      .order('created_at');

    // Generate CSV
    const csvHeader = 'Ticket Number,Booking Ref,Name,Email,Phone,Tier,Status,Checked In\n';
    const csvRows = tickets?.map(t =>
      `${t.ticket_number},${t.bookings?.booking_ref || ''},${t.bookings?.booker_name || ''},` +
      `${t.bookings?.booker_email || ''},${t.bookings?.booker_phone || ''},` +
      `${t.ticket_tiers?.name || ''},${t.status},${t.checked_in_at || ''}`
    ).join('\n') || '';

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="attendees-${req.params.id}.csv"`);
    res.send(csvHeader + csvRows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
