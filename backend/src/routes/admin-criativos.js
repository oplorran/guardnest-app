/**
 * admin-criativos.js
 * ==================
 *
 * Staff-only "creative factory" for paid-social (Meta Ads) UGC video ads.
 *
 * POST /api/admin/criativos/generate
 *   -> asks Claude for a batch of ready-to-run creatives. Each bundles:
 *        hook, headline (on-screen), spokenLine (VO/lip-sync script),
 *        cta (on-screen) and a paste-ready Higgsfield/Kling video prompt.
 *
 * The whole creative framework lives in the system prompt below: first-person
 * UGC selfie aesthetic, lip-sync-friendly line length, immediate speaking (no
 * intro sigh), hook -> turn -> CTA structure and Meta-moderation-safe wording.
 *
 * Uses the global fetch (Node >=18). No SDK.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// Allowed performance statuses for a saved creative.
const STATUSES = ['new', 'testing', 'winning', 'sold', 'discarded'];

// Lazily create the history table (Railway runs `npm start`, not migrations).
let _tableReady = null;
function ensureTable() {
    if (_tableReady) return _tableReady;
    _tableReady = (async () => {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS ad_creatives (
                id SERIAL PRIMARY KEY,
                angle VARCHAR(255),
                hook TEXT,
                headline TEXT,
                spoken_line TEXT,
                cta TEXT,
                video_prompt TEXT,
                locale VARCHAR(10),
                duration VARCHAR(10),
                offer TEXT,
                status VARCHAR(20) DEFAULT 'new',
                notes TEXT,
                created_by VARCHAR(255),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ad_creatives_created_at ON ad_creatives(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ad_creatives_status ON ad_creatives(status);`);
    })().catch((e) => {
        _tableReady = null; // allow retry on next call
        throw e;
    });
    return _tableReady;
}
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-4-1-20250805';

const LOCALES = ['en', 'es', 'pt'];
const DURATIONS = ['15', '30', '40'];

// Words that reliably trip Meta ad review in this niche -> steer the model away.
const BANNED_WORDS = [
    'spy',
    'hack',
    'catch a cheater',
    'track your partner',
    'spyware',
    'surveillance',
];

// Spoken-word budget. Sized to FILL the clip with almost-continuous speech so
// the model has no room for a long opening breath or idle silence. If the line
// is too short, Kling pads the clip with 3-4s of breathing + dead time and less
// than half the clip is actual talking — exactly what we want to avoid.
const WORD_BUDGET = {
    15: '30-36 words — enough to talk almost NON-STOP for the full ~15s (~13 seconds of continuous speech). She must be talking for MOST of the clip, not sitting in silence.',
    30: 'two 15s segments, 30-36 words each (talk almost non-stop through each segment)',
    40: 'three 15s segments, 30-36 words each (talk almost non-stop through each segment)',
};

function localeName(locale) {
    return locale === 'en' ? 'English' : locale === 'es' ? 'Spanish' : 'Brazilian Portuguese';
}

function buildSystemPrompt(params) {
    const { locale, duration } = params;
    const clipLen = duration === '15' ? '15' : '15 per segment';
    return `You are a world-class direct-response copywriter and UGC ad creative director for paid social (Meta Ads / Reels / TikTok).

You write short-form video ad creatives for an app that helps people who suspect they are being lied to or cheated on find the truth about what is on someone's phone (messages, deleted texts, locations, social activity) WITHOUT installing anything and without touching the other person's phone. The funnel is already strong; the creative's only job is to STOP THE SCROLL, build curiosity/emotion, and drive the click.

## OUTPUT LANGUAGE
Write ALL hooks, headlines, spoken lines and CTAs in ${localeName(locale)}. The video prompt's scene description stays in English (that's what the video model expects), but the "Spoken line" inside the video prompt MUST be in ${localeName(locale)}.

## CREATIVE FORMAT
- Style: authentic first-person UGC selfie video, a real person talking to their phone camera. Raw, intimate, NOT polished, NOT studio.
- Duration: ~${duration} seconds. Spoken-line budget: ${WORD_BUDGET[duration]}.
- Voice: first person ("I knew...", "I found out...", "I finally saw the truth"). Emotional but real, like confiding to a close friend.

## LIP-SYNC & TIMING RULES (critical — read carefully)
The #1 failure mode is WASTED TIME: the model spends 3-4 seconds on an opening breath plus idle silence, so less than half the 15s clip is actual talking. Fix it by writing a line that FILLS the clip with continuous speech. Obey these:
- FILL THE CLIP WITH SPEECH: the line must be long enough (see word budget) that she is talking almost the entire clip. She should be speaking for ~13 of the 15 seconds. No long gaps, no idle staring, no dead time.
- START TALKING IMMEDIATELY: begin the first word within the first second. NO opening sigh, NO deep breath, NO inhale, NO silent staring, NO "settling in". The very first frame she is already mid-sentence.
- CONTINUOUS, FULLY LIP-SYNCED: mouth visibly moving on every word from first to last, only tiny natural pauses between sentences (no big pauses). She keeps a steady conversational flow the whole time.
- END NEAR THE CLIP END: pace the line so she finishes speaking right around the last second of the clip — not 4 seconds early. The audio and the mouth movement should end together.
- Use 2-3 short punchy sentences that flow continuously. NO rapid-fire lists of features (that breaks AI lip-sync).

## STRUCTURE (per creative)
1. HOOK (spoken opener): an emotional pain/curiosity gut-punch in the first 3 seconds.
2. TURN: "then I found a way to see the truth" — hint at the discovery, keep it vague and intriguing.
3. CTA: keep it as ON-SCREEN TEXT (not spoken), e.g. "Find out tonight". Short and punchy.
- HEADLINE: a separate big on-screen text overlay that reinforces the hook (can differ from the spoken hook).

## EMOTIONAL ARC
Each creative should move from tension/pain to a calmer, resolved feeling by the end. Vary the angle across creatives (suspicion, gaslighting, deleted messages, location mismatch, hidden apps, a friend's tip, almost gave up, peace of mind, behavior change, discretion, being the last to know, relief of knowing, etc.). Do NOT repeat angles within a batch.

## META MODERATION SAFETY
NEVER use these words or close variants: ${BANNED_WORDS.join(', ')}. Prefer: "find the truth", "see everything", "stop wondering", "know for sure", "without touching their phone". Keep it emotional and story-driven, not technical or threatening.

## VIDEO PROMPT TEMPLATE (fill it per creative, keep this exact shape)
"Vertical 9:16 authentic UGC-style selfie video, about ${clipLen} seconds. A young woman with a messy bun, wearing a gray hoodie, in a dimly lit bedroom at night, soft warm lamp light from the left, dark window behind, arm's-length selfie framing. She is ALREADY mid-thought and starts talking to the camera immediately — no opening sigh, no deep breath, no silent pause; the first word is spoken in the first second. Her expression starts <START EMOTION>, then <END EMOTION>. Authentic handheld phone-camera look — real skin texture, soft low light, raw and intimate, NOT polished, NOT studio.
Spoken line, begins instantly at second 0 with NO breath or inhale (she is already mid-sentence on the first frame), and she talks almost CONTINUOUSLY through the entire clip — fully lip-synced with the mouth clearly moving on every word from first to last, only tiny pauses between sentences, no idle silence or dead time; she keeps talking until right around the final second so the speech fills the whole clip: \\"<SPOKEN LINE IN ${localeName(locale).toUpperCase()}>\\"
No text, no captions, no graphics in the video — clean footage only. Realistic, authentic UGC creator aesthetic."

## RESPONSE FORMAT
Return ONLY a valid JSON object, no markdown, no commentary. Shape:
{
  "creatives": [
    {
      "angle": "short label of the angle",
      "hook": "the spoken opening hook",
      "headline": "on-screen text overlay",
      "spokenLine": "the full spoken line (the copy she says)",
      "cta": "on-screen CTA text",
      "videoPrompt": "the complete paste-ready video prompt following the template"
    }
  ]
}
The "spokenLine" and the spoken line embedded inside "videoPrompt" MUST match exactly.`;
}

function buildUserPrompt(params) {
    const angle =
        params.angle && params.angle.trim() && params.angle.trim().toLowerCase() !== 'auto'
            ? `Focus on this angle/theme: "${params.angle.trim()}". You may create close variations of it.`
            : `Choose ${params.count} distinct, high-converting angles yourself (do not repeat angles).`;

    const offer =
        params.offer && params.offer.trim()
            ? params.offer.trim()
            : "ZapSpy — app to discover the truth about a partner's phone activity without installing anything.";

    return `Offer / funnel context: ${offer}

Generate exactly ${params.count} creative(s). ${angle}

Remember: language = ${localeName(params.locale)}, duration ~${params.duration}s, and return ONLY the JSON object.`;
}

function extractJson(text) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const raw = fenced ? fenced[1] : text;
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
        throw new Error('no_json_found');
    }
    return JSON.parse(raw.slice(start, end + 1));
}

function sanitizeCreative(x) {
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    return {
        angle: str(x.angle),
        hook: str(x.hook),
        headline: str(x.headline),
        spokenLine: str(x.spokenLine),
        cta: str(x.cta),
        videoPrompt: str(x.videoPrompt),
    };
}

router.post('/generate', authenticateToken, requireAdmin, async (req, res) => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
        return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured' });
    }

    const body = req.body || {};
    const locale = String(body.locale || 'en');
    const duration = String(body.duration || '15');
    const count = Math.max(1, Math.min(15, parseInt(body.count, 10) || 3));
    const offer = typeof body.offer === 'string' ? body.offer : '';
    const angle = typeof body.angle === 'string' ? body.angle : '';

    if (!LOCALES.includes(locale)) {
        return res.status(400).json({ error: 'invalid_locale' });
    }
    if (!DURATIONS.includes(duration)) {
        return res.status(400).json({ error: 'invalid_duration' });
    }

    const params = { offer, locale, duration, angle, count };

    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 90000);
    try {
        const r = await fetch(ANTHROPIC_URL, {
            method: 'POST',
            headers: {
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                model: MODEL,
                max_tokens: 4000,
                system: buildSystemPrompt(params),
                messages: [{ role: 'user', content: buildUserPrompt(params) }],
                temperature: 0.9,
            }),
            signal: ctrl.signal,
        });
        clearTimeout(tm);

        if (!r.ok) {
            const errText = await r.text().catch(() => '');
            let detail = errText.slice(0, 300);
            try {
                const parsedErr = JSON.parse(errText);
                if (parsedErr && parsedErr.error && parsedErr.error.message) {
                    detail = parsedErr.error.message;
                }
            } catch (_) {
                /* keep raw text */
            }
            return res
                .status(502)
                .json({ error: `anthropic_${r.status}`, detail });
        }

        const data = await r.json();
        const text = (data.content || [])
            .filter((c) => c && c.type === 'text')
            .map((c) => c.text || '')
            .join('\n')
            .trim();

        if (!text) return res.status(502).json({ error: 'empty_response' });

        let parsed;
        try {
            parsed = extractJson(text);
        } catch (e) {
            return res.status(502).json({ error: 'parse_error' });
        }

        const list = Array.isArray(parsed.creatives) ? parsed.creatives : [];
        const creatives = list
            .filter((x) => x && typeof x === 'object')
            .map(sanitizeCreative)
            .filter((c) => c.spokenLine && c.videoPrompt);

        if (creatives.length === 0) {
            return res.status(502).json({ error: 'empty_creatives' });
        }

        const usage = data.usage
            ? {
                  inputTokens: data.usage.input_tokens || 0,
                  outputTokens: data.usage.output_tokens || 0,
              }
            : null;

        // Persist to history so the user can later mark winners/sales.
        const saved = [];
        try {
            await ensureTable();
            const createdBy = (req.user && (req.user.email || req.user.username)) || null;
            for (const c of creatives) {
                const ins = await pool.query(
                    `INSERT INTO ad_creatives
                        (angle, hook, headline, spoken_line, cta, video_prompt, locale, duration, offer, status, created_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'new',$10)
                     RETURNING id, status, created_at`,
                    [c.angle, c.hook, c.headline, c.spokenLine, c.cta, c.videoPrompt, locale, duration, offer, createdBy]
                );
                saved.push({
                    ...c,
                    id: ins.rows[0].id,
                    status: ins.rows[0].status,
                    notes: '',
                    createdAt: ins.rows[0].created_at,
                });
            }
        } catch (dbErr) {
            console.error('⚠️ Failed to persist creatives:', dbErr.message);
            // Still return the generated creatives even if persistence failed.
            return res.json({ success: true, creatives, usage, persisted: false });
        }

        return res.json({ success: true, creatives: saved, usage, persisted: true });
    } catch (err) {
        clearTimeout(tm);
        const msg = err && err.name === 'AbortError' ? 'timeout' : (err && err.message) || 'network_error';
        return res.status(500).json({ error: msg });
    }
});

// List saved creatives (history). Optional ?status= and ?limit= filters.
router.get('/history', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const limit = Math.max(1, Math.min(500, parseInt(req.query.limit, 10) || 200));
        const status = req.query.status;
        const params = [];
        let where = '';
        if (status && STATUSES.includes(String(status))) {
            params.push(status);
            where = `WHERE status = $1`;
        }
        params.push(limit);
        const q = await pool.query(
            `SELECT id, angle, hook, headline, spoken_line, cta, video_prompt,
                    locale, duration, offer, status, notes, created_by, created_at, updated_at
             FROM ad_creatives ${where}
             ORDER BY created_at DESC
             LIMIT $${params.length}`,
            params
        );
        const items = q.rows.map((r) => ({
            id: r.id,
            angle: r.angle,
            hook: r.hook,
            headline: r.headline,
            spokenLine: r.spoken_line,
            cta: r.cta,
            videoPrompt: r.video_prompt,
            locale: r.locale,
            duration: r.duration,
            offer: r.offer,
            status: r.status,
            notes: r.notes || '',
            createdBy: r.created_by,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
        }));

        // Small summary of counts by status for the dashboard header.
        const countsQ = await pool.query(
            `SELECT status, COUNT(*)::int AS n FROM ad_creatives GROUP BY status`
        );
        const counts = {};
        countsQ.rows.forEach((row) => { counts[row.status] = row.n; });

        return res.json({ success: true, items, counts });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// Update a saved creative's performance status and/or notes.
router.patch('/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });

        const body = req.body || {};
        const sets = [];
        const params = [];

        if (body.status !== undefined) {
            if (!STATUSES.includes(String(body.status))) {
                return res.status(400).json({ error: 'invalid_status' });
            }
            params.push(body.status);
            sets.push(`status = $${params.length}`);
        }
        if (body.notes !== undefined) {
            params.push(String(body.notes).slice(0, 2000));
            sets.push(`notes = $${params.length}`);
        }
        if (sets.length === 0) {
            return res.status(400).json({ error: 'nothing_to_update' });
        }
        sets.push(`updated_at = CURRENT_TIMESTAMP`);
        params.push(id);

        const q = await pool.query(
            `UPDATE ad_creatives SET ${sets.join(', ')} WHERE id = $${params.length}
             RETURNING id, status, notes, updated_at`,
            params
        );
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        return res.json({ success: true, item: q.rows[0] });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// Delete a saved creative from history.
router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const q = await pool.query(`DELETE FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

module.exports = router;
