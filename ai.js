// src/routes/ai.js
const express = require('express');
const router = express.Router();
const OpenAI = require('openai');
const { authenticate, requireRole } = require('../middleware/auth');
const { supabaseAdmin } = require('../config/supabase');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ── POST /api/ai/generate-description ─────────────────────
router.post('/generate-description', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  const { event_name, category, city, venue, date, ticket_price, highlights } = req.body;

  if (!event_name) return res.status(400).json({ error: 'event_name is required' });

  try {
    const prompt = `
You are an event marketing expert writing for EventAxom, a local event platform in Assam, India.
Write a compelling event description for the following event. 
Use engaging language, local Assamese cultural context where appropriate, and include emojis.
Make it exciting and persuasive to drive ticket sales.

Event Details:
- Name: ${event_name}
- Category: ${category || 'General'}
- City: ${city || 'Guwahati, Assam'}
- Venue: ${venue || 'TBA'}
- Date: ${date || 'Coming Soon'}
- Ticket Price: ${ticket_price ? `₹${ticket_price}` : 'Free'}
- Key Highlights: ${highlights || 'An amazing experience awaits'}

Write a 3-4 paragraph event description (200-300 words). Include:
1. An exciting opening hook
2. What attendees can expect
3. Why they shouldn't miss it
4. A call to action

Return ONLY the description text, no extra commentary.
    `.trim();

    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 500,
      temperature: 0.8,
    });

    const description = completion.choices[0].message.content.trim();
    res.json({ description });
  } catch (err) {
    console.error('AI description error:', err);
    res.status(500).json({ error: 'Failed to generate description' });
  }
});

// ── POST /api/ai/generate-captions ────────────────────────
router.post('/generate-captions', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  const { event_name, event_date, venue, city, ticket_link, category } = req.body;

  try {
    const prompt = `
You are a social media manager for events in Assam, India.
Generate marketing content for this event on EventAxom platform.

Event: ${event_name}
Date: ${event_date || 'Coming Soon'}
Venue: ${venue || 'TBA'}, ${city || 'Guwahati'}
Category: ${category || 'Event'}
Ticket Link: ${ticket_link || 'eventaxom.in'}

Generate ALL of the following in JSON format:
{
  "instagram_caption": "Instagram post caption with hashtags (100-150 words, emojis, local Assamese vibe)",
  "whatsapp_message": "WhatsApp promotional message (friendly, conversational, under 100 words)",
  "facebook_post": "Facebook event post (120-150 words)",
  "twitter_post": "Twitter/X post under 280 characters with hashtags",
  "sms_message": "SMS marketing message under 160 characters"
}

Use relevant hashtags: #Guwahati #Assam #AssamEvents #NortheastIndia and event-specific ones.
Return ONLY valid JSON.
    `.trim();

    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 800,
      temperature: 0.85,
      response_format: { type: 'json_object' },
    });

    const content = JSON.parse(completion.choices[0].message.content);
    res.json(content);
  } catch (err) {
    console.error('AI captions error:', err);
    res.status(500).json({ error: 'Failed to generate captions' });
  }
});

// ── POST /api/ai/recommend-events ─────────────────────────
router.post('/recommend-events', authenticate, async (req, res) => {
  const { user_id } = req.body;
  const uid = user_id || req.user.id;

  try {
    // Get user's booking history
    const { data: history } = await supabaseAdmin
      .from('bookings')
      .select('events(category, city, tags)')
      .eq('user_id', uid)
      .eq('payment_status', 'success')
      .limit(10);

    const categories = [...new Set(history?.map(b => b.events?.category).filter(Boolean))];
    const cities = [...new Set(history?.map(b => b.events?.city).filter(Boolean))];

    // Fetch upcoming events based on preferences
    let query = supabaseAdmin
      .from('events')
      .select('*, ticket_tiers(price, sold_count, capacity)')
      .eq('status', 'approved')
      .gte('start_datetime', new Date().toISOString())
      .order('tickets_sold', { ascending: false })
      .limit(6);

    if (categories.length > 0) query = query.in('category', categories);

    const { data: recommended } = await query;

    // If no personalized results, return trending
    if (!recommended?.length) {
      const { data: trending } = await supabaseAdmin
        .from('events')
        .select('*, ticket_tiers(price)')
        .eq('status', 'approved')
        .eq('is_trending', true)
        .gte('start_datetime', new Date().toISOString())
        .limit(6);
      return res.json({ recommendations: trending, personalized: false });
    }

    res.json({ recommendations: recommended, personalized: categories.length > 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/ai/generate-poster-prompt ───────────────────
router.post('/generate-poster-prompt', authenticate, requireRole('organiser', 'admin'), async (req, res) => {
  const { event_name, category, theme, date, venue } = req.body;

  try {
    // Generate a DALL-E prompt for poster creation
    const metaPrompt = `
Create a detailed image generation prompt for an event poster.
Event: ${event_name}
Category: ${category}
Theme: ${theme || 'modern'}
Date: ${date}
Venue: ${venue}

Write a DALL-E image prompt for a stunning event poster with:
- Modern design aesthetics
- Relevant visual elements for ${category} in Assam/Northeast India
- Vibrant colors
- Space for text overlay
- Professional look

Return just the image generation prompt, 50-80 words.
    `.trim();

    const completion = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: metaPrompt }],
      max_tokens: 150,
    });

    const dallePrompt = completion.choices[0].message.content.trim();

    // Generate poster with DALL-E
    const imageResponse = await openai.images.generate({
      model: 'dall-e-3',
      prompt: dallePrompt,
      n: 1,
      size: '1024x1024',
      quality: 'standard',
    });

    res.json({
      poster_url: imageResponse.data[0].url,
      prompt_used: dallePrompt,
    });
  } catch (err) {
    console.error('Poster generation error:', err);
    res.status(500).json({ error: 'Failed to generate poster' });
  }
});

module.exports = router;
