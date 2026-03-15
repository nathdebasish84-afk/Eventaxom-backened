// src/routes/admin.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

router.use(authenticate, requireRole('admin'));

// ── GET /api/admin/dashboard ──────────────────────────────
router.get('/dashboard', async (req, res) => {
  try {
    const [
      { count: totalUsers },
      { count: totalEvents },
      { count: totalBookings },
      { data: revenueData },
      { data: pendingEvents },
    ] = await Promise.all([
      supabaseAdmin.from('users').select('*', { count: 'exact', head: true }),
      supabaseAdmin.from('events').select('*', { count: 'exact', head: true }).eq('status', 'approved'),
      supabaseAdmin.from('bookings').select('*', { count: 'exact', head: true }).eq('payment_status', 'success'),
      supabaseAdmin.from('bookings').select('total_amount').eq('payment_status', 'success'),
      supabaseAdmin.from('events').select('*, organiser_profiles(org_name)').eq('status', 'pending').limit(10),
    ]);

    const totalRevenue = revenueData?.reduce((sum, b) => sum + parseFloat(b.total_amount || 0), 0) || 0;
    const platformRevenue = totalRevenue * 0.05;

    res.json({
      stats: { totalUsers, totalEvents, totalBookings, totalRevenue, platformRevenue },
      pendingEvents: pendingEvents || [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/admin/events ─────────────────────────────────
router.get('/events', async (req, res) => {
  const { status, page = 1, limit = 20 } = req.query;
  try {
    let query = supabaseAdmin
      .from('events')
      .select('*, organiser_profiles(org_name, user_id)', { count: 'exact' })
      .order('created_at', { ascending: false });
    if (status) query = query.eq('status', status);
    const from = (page - 1) * limit;
    query = query.range(from, from + limit - 1);
    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ events: data, pagination: { page: +page, limit: +limit, total: count } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/admin/events/:id/approve ─────────────────────
router.put('/events/:id/approve', async (req, res) => {
  const { is_featured, is_trending, admin_notes } = req.body;
  try {
    const { data, error } = await supabaseAdmin
      .from('events')
      .update({ status: 'approved', is_featured: !!is_featured, is_trending: !!is_trending, admin_notes })
      .eq('id', req.params.id).select().single();
    if (error) throw error;

    // Log admin action
    await supabaseAdmin.from('admin_audit_log').insert({
      admin_id: req.user.id, action: 'approve_event',
      resource_type: 'event', resource_id: req.params.id,
    });

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/admin/events/:id/reject ──────────────────────
router.put('/events/:id/reject', async (req, res) => {
  const { admin_notes } = req.body;
  try {
    const { data, error } = await supabaseAdmin
      .from('events')
      .update({ status: 'rejected', admin_notes })
      .eq('id', req.params.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/admin/users ──────────────────────────────────
router.get('/users', async (req, res) => {
  const { role, page = 1, limit = 20, search } = req.query;
  try {
    let query = supabaseAdmin
      .from('users')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });
    if (role) query = query.eq('role', role);
    if (search) query = query.ilike('full_name', `%${search}%`);
    const from = (page - 1) * limit;
    query = query.range(from, from + limit - 1);
    const { data, error, count } = await query;
    if (error) throw error;
    res.json({ users: data, pagination: { page: +page, limit: +limit, total: count } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/admin/users/:id/suspend ─────────────────────
router.put('/users/:id/suspend', async (req, res) => {
  try {
    await supabaseAdmin.from('users').update({ is_active: false }).eq('id', req.params.id);
    res.json({ message: 'User suspended' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/admin/analytics ──────────────────────────────
router.get('/analytics', async (req, res) => {
  const { days = 30 } = req.query;
  try {
    const fromDate = new Date();
    fromDate.setDate(fromDate.getDate() - days);

    const { data: bookings } = await supabaseAdmin
      .from('bookings')
      .select('created_at, total_amount, payment_status')
      .gte('created_at', fromDate.toISOString())
      .eq('payment_status', 'success')
      .order('created_at');

    const { data: cityData } = await supabaseAdmin
      .from('events')
      .select('city')
      .eq('status', 'approved');

    const cityCounts = cityData?.reduce((acc, e) => {
      acc[e.city] = (acc[e.city] || 0) + 1;
      return acc;
    }, {});

    res.json({ bookings, cityDistribution: cityCounts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
