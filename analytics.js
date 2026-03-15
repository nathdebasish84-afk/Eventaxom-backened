// src/routes/analytics.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

// POST /api/analytics/event-view
router.post('/event-view', async (req, res) => {
  const { event_id } = req.body;
  if (!event_id) return res.status(400).json({ error: 'event_id required' });
  try {
    const today = new Date().toISOString().split('T')[0];
    await supabaseAdmin.rpc('upsert_event_analytics', { p_event_id: event_id, p_date: today, p_views: 1 });
    res.json({ ok: true });
  } catch {
    res.json({ ok: false }); // Non-critical, don't error
  }
});

// GET /api/analytics/platform (admin)
router.get('/platform', authenticate, requireRole('admin'), async (req, res) => {
  try {
    const { data } = await supabaseAdmin
      .from('event_analytics')
      .select('date, page_views, tickets_sold, revenue')
      .gte('date', new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0])
      .order('date');
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
