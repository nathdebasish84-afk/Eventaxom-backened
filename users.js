// src/routes/users.js
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate } = require('../middleware/auth');

// GET /api/users/me
router.get('/me', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('*, organiser_profiles(id, org_name, is_verified)')
      .eq('id', req.user.id)
      .single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/users/me
router.put('/me', authenticate, async (req, res) => {
  const allowed = ['full_name', 'phone', 'notification_preferences'];
  const updates = {};
  allowed.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });
  try {
    const { data, error } = await supabaseAdmin
      .from('users').update(updates).eq('id', req.user.id).select().single();
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/notifications
router.get('/notifications', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('notifications')
      .select('*')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/users/notifications/read-all
router.put('/notifications/read-all', authenticate, async (req, res) => {
  try {
    await supabaseAdmin
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', req.user.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/referrals
router.get('/referrals', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('referrals')
      .select('*, referred:referred_id(full_name, created_at, role)')
      .eq('referrer_id', req.user.id)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const totalEarned = data?.reduce((s, r) => s + parseFloat(r.reward_amount || 0), 0) || 0;
    res.json({ referrals: data, totalEarned, referral_code: req.user.referral_code });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/wallet
router.get('/wallet', authenticate, async (req, res) => {
  try {
    const { data: user } = await supabaseAdmin
      .from('users').select('wallet_balance, referral_code').eq('id', req.user.id).single();
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
