// src/routes/search.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');

// GET /api/search?q=bihu&city=guwahati&category=concert
router.get('/', async (req, res) => {
  const { q, city, category, limit = 10 } = req.query;
  if (!q) return res.json([]);

  try {
    let query = supabaseAdmin
      .from('events')
      .select('id, title, slug, banner_url, city, category, start_datetime, min_price, is_free')
      .eq('status', 'approved')
      .gte('start_datetime', new Date().toISOString())
      .textSearch('title', q, { type: 'websearch' })
      .limit(parseInt(limit));

    if (city) query = query.eq('city', city);
    if (category) query = query.eq('category', category);

    const { data, error } = await query;
    if (error) throw error;
    res.json(data || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
