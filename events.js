// src/routes/events.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole, optionalAuth } = require('../middleware/auth');
const { uploadImage } = require('../services/upload');
const { generateEventSlug } = require('../utils/helpers');

// ── GET /api/events ───────────────────────────────────────
// Public: list approved events with filters
router.get('/', optionalAuth, async (req, res) => {
  const {
    city, category, search, page = 1, limit = 12,
    sort = 'start_datetime', order = 'asc',
    featured, trending, free, upcoming = 'true',
  } = req.query;

  try {
    let query = supabaseAdmin
      .from('events')
      .select(`
        *,
        organiser_profiles(org_name, org_logo_url),
        ticket_tiers(id, name, price, sold_count, capacity, is_early_bird)
      `)
      .eq('status', 'approved');

    if (city) query = query.eq('city', city);
    if (category) query = query.eq('category', category);
    if (featured === 'true') query = query.eq('is_featured', true);
    if (trending === 'true') query = query.eq('is_trending', true);
    if (free === 'true') query = query.eq('is_free', true);
    if (upcoming === 'true') query = query.gte('start_datetime', new Date().toISOString());

    if (search) {
      query = query.textSearch('title', search, { type: 'websearch' });
    }

    query = query.order(sort, { ascending: order === 'asc' });

    const from = (page - 1) * limit;
    query = query.range(from, from + limit - 1);

    const { data, error, count } = await query;
    if (error) throw error;

    res.json({
      events: data,
      pagination: { page: +page, limit: +limit, total: count },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/events/trending ──────────────────────────────
router.get('/trending', async (req, res) => {
  const { city, limit = 6 } = req.query;
  try {
    let query = supabaseAdmin
      .from('events')
      .select('*, organiser_profiles(org_name), ticket_tiers(price, sold_count, capacity)')
      .eq('status', 'approved')
      .eq('is_trending', true)
      .gte('start_datetime', new Date().toISOString())
      .order('tickets_sold', { ascending: false })
      .limit(limit);

    if (city) query = query.eq('city', city);
    const { data, error } = await query;
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/events/city/:city ────────────────────────────
router.get('/city/:city', async (req, res) => {
  const { city } = req.params;
  const { page = 1, limit = 12 } = req.query;
  try {
    const from = (page - 1) * limit;
    const { data, error, count } = await supabaseAdmin
      .from('events')
      .select('*, organiser_profiles(org_name, org_logo_url), ticket_tiers(price)', { count: 'exact' })
      .eq('status', 'approved')
      .eq('city', city)
      .gte('start_datetime', new Date().toISOString())
      .order('start_datetime', { ascending: true })
      .range(from, from + limit - 1);
    if (error) throw error;
    res.json({ events: data, city, pagination: { page: +page, limit: +limit, total: count } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/events/:slug ─────────────────────────────────
router.get('/:slug', optionalAuth, async (req, res) => {
  try {
    const { data: event, error } = await supabaseAdmin
      .from('events')
      .select(`
        *,
        organiser_profiles(id, org_name, org_logo_url, org_description, org_website, user_id),
        ticket_tiers(*)
      `)
      .eq('slug', req.params.slug)
      .single();

    if (error || !event) return res.status(404).json({ error: 'Event not found' });
    if (event.status !== 'approved' && req.user?.role !== 'admin') {
      if (!req.user || event.organiser_profiles?.user_id !== req.user.id) {
        return res.status(404).json({ error: 'Event not found' });
      }
    }

    // Increment view count
    await supabaseAdmin
      .from('events')
      .update({ view_count: (event.view_count || 0) + 1 })
      .eq('id', event.id);

    // Fetch reviews
    const { data: reviews } = await supabaseAdmin
      .from('event_reviews')
      .select('*, users(full_name, avatar_url)')
      .eq('event_id', event.id)
      .eq('is_approved', true)
      .order('created_at', { ascending: false })
      .limit(10);

    res.json({ ...event, reviews: reviews || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/events ───────────────────────────────────────
// Organiser creates event
router.post('/', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  const {
    title, description, category, city, venue_name, venue_address,
    venue_lat, venue_lng, start_datetime, end_datetime, total_capacity,
    tags, age_restriction, dress_code, refund_policy, ticket_tiers,
    seo_title, seo_description, ai_description,
  } = req.body;

  try {
    // Get organiser profile
    const { data: organiser } = await supabaseAdmin
      .from('organiser_profiles')
      .select('id')
      .eq('user_id', req.user.id)
      .single();

    if (!organiser) return res.status(403).json({ error: 'Organiser profile required' });

    const is_free = ticket_tiers?.every(t => t.price === 0) || false;
    const min_price = is_free ? 0 : Math.min(...(ticket_tiers?.map(t => t.price) || [0]));
    const max_price = Math.max(...(ticket_tiers?.map(t => t.price) || [0]));

    const { data: event, error } = await supabaseAdmin
      .from('events')
      .insert({
        organiser_id: organiser.id,
        title, description, ai_description, category, city,
        venue_name, venue_address, venue_lat, venue_lng,
        start_datetime, end_datetime, total_capacity,
        tags, age_restriction, dress_code, refund_policy,
        seo_title: seo_title || title,
        seo_description: seo_description || description?.slice(0, 160),
        is_free, min_price, max_price,
        status: 'pending',
      })
      .select()
      .single();

    if (error) throw error;

    // Insert ticket tiers
    if (ticket_tiers?.length > 0) {
      const tiersData = ticket_tiers.map((t, i) => ({
        event_id: event.id, ...t, sort_order: i,
      }));
      await supabaseAdmin.from('ticket_tiers').insert(tiersData);
    }

    res.status(201).json(event);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/events/:id ────────────────────────────────────
router.put('/:id', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  try {
    const { data: event } = await supabaseAdmin
      .from('events').select('*, organiser_profiles(user_id)').eq('id', req.params.id).single();

    if (!event) return res.status(404).json({ error: 'Event not found' });
    if (req.user.role !== 'admin' && event.organiser_profiles?.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Not your event' });
    }

    const allowedFields = [
      'title', 'description', 'ai_description', 'category', 'city',
      'venue_name', 'venue_address', 'venue_lat', 'venue_lng',
      'start_datetime', 'end_datetime', 'total_capacity', 'tags',
      'age_restriction', 'dress_code', 'refund_policy',
      'seo_title', 'seo_description', 'banner_url', 'poster_url',
    ];
    const updates = {};
    allowedFields.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });

    const { data: updated, error } = await supabaseAdmin
      .from('events').update(updates).eq('id', req.params.id).select().single();
    if (error) throw error;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/events/:id/upload-banner ────────────────────
router.post('/:id/upload-banner', authenticate, requireRole('organiser', 'admin'),
  uploadImage.single('banner'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
      const banner_url = req.file.path;
      const { data, error } = await supabaseAdmin
        .from('events').update({ banner_url }).eq('id', req.params.id).select().single();
      if (error) throw error;
      res.json({ banner_url, event: data });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

// ── GET /api/events/:id/attendees ─────────────────────────
router.get('/:id/attendees', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tickets')
      .select(`
        *,
        bookings(booker_name, booker_email, booker_phone, quantity, total_amount),
        ticket_tiers(name)
      `)
      .eq('event_id', req.params.id)
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
