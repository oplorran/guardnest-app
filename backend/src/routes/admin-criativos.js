/**
 * admin-criativos.js
 * ==================
 *
 * Staff-only "creative factory" for paid-social (Meta Ads) UGC video ads.
 *
 * Endpoints (all JWT + admin):
 *   POST   /generate          -> generate a batch of creatives (persisted)
 *   POST   /prompt-from-image -> Claude vision: image → Higgsfield GPT prompts
 *   POST   /variations/:id    -> generate variations of a winning creative
 *   POST   /translate/:id     -> translate a creative into the other locales
 *   GET    /history           -> list saved creatives (filters + counts)
 *   GET    /export.csv        -> CSV export of the history
 *   PATCH  /:id               -> update status / notes / favorite
 *   DELETE /:id               -> remove a creative
 *
 * Each saved creative gets a unique CODE (e.g. ZS-EN-15-0042) meant to be used
 * as the Higgsfield/video filename + Meta ad name, so the finished video can be
 * linked back to its copy (and, via the ad name/utm, to sales).
 *
 * Uses the global fetch (Node >=18). No SDK.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');
const imageGen = require('../services/image-gen'); // OpenAI GPT Image 2
const fal = require('../services/fal'); // fal.ai Seedance 2.0 + image hosting

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-4-8';

// ElevenLabs (optional) — text-to-speech for the voice script. Enabled only when a key is set.
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY || '';
const ELEVEN_VOICE = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'; // global default (multilingual)
const ELEVEN_MODEL = process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2';

// Pick a voice by creative language + avatar gender for a native accent and matching voice.
// Configure per language+gender (best): ELEVENLABS_VOICE_EN_F, ELEVENLABS_VOICE_EN_M, ...
// or per language only:               ELEVENLABS_VOICE_EN, ELEVENLABS_VOICE_ES, ...
// or per gender only:                 ELEVENLABS_VOICE_F, ELEVENLABS_VOICE_M
// Falls back to the global ELEVENLABS_VOICE_ID.
function voiceForLocale(locale, gender) {
    const code = String(locale || '').trim().slice(0, 2).toUpperCase();
    const g = gender === 'man' ? 'M' : gender === 'woman' ? 'F' : '';
    const candidates = [];
    if (code && g) candidates.push(`ELEVENLABS_VOICE_${code}_${g}`);
    if (code) candidates.push(`ELEVENLABS_VOICE_${code}`);
    if (g) candidates.push(`ELEVENLABS_VOICE_${g}`);
    for (const key of candidates) {
        if (process.env[key]) return process.env[key];
    }
    return ELEVEN_VOICE;
}

const STATUSES = ['new', 'testing', 'winning', 'sold', 'discarded'];
const PRODUCTION_STAGES = ['copy', 'image', 'video', 'voice', 'lipsync', 'live'];
const LOCALES = ['en', 'es', 'pt', 'fr', 'it', 'de'];
// Locales the "Translate" button fans out to (the active + roadmap languages).
const TRANSLATE_LOCALES = ['en', 'es', 'pt', 'fr', 'it'];
const DURATIONS = ['15', '30', '40'];
const REGEN_FIELDS = { hook: 'hook', headline: 'headline', spokenLine: 'spoken_line', cta: 'cta', imagePrompt: 'image_prompt', videoPrompt: 'video_prompt', angle: 'angle' };

// AI pricing (USD per 1M tokens) — configurable via env. Defaults ~ Opus tier.
const PRICE_IN = parseFloat(process.env.ANTHROPIC_PRICE_INPUT || '15');
const PRICE_OUT = parseFloat(process.env.ANTHROPIC_PRICE_OUTPUT || '75');
// 1 USD in BRL (funnel uses ~0.18 BRL->USD => ~5.55). Configurable.
const USD_TO_BRL = parseFloat(process.env.USD_TO_BRL || (1 / parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18')).toFixed(2));

function costUsd(inTok, outTok) {
    return ((inTok || 0) / 1e6) * PRICE_IN + ((outTok || 0) / 1e6) * PRICE_OUT;
}

// Lazily create/upgrade the history table (Railway runs `npm start`, not migrations).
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
        // Idempotent upgrades for existing tables.
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS segments JSONB;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS image_prompt TEXT;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS code VARCHAR(40);`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS favorite BOOLEAN DEFAULT false;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS batch_label VARCHAR(120);`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS base_id INTEGER;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS hook_variants JSONB;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS ad_spend NUMERIC DEFAULT 0;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS asset_image_url TEXT;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS asset_video_url TEXT;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS asset_video_request_id TEXT;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS production_stage VARCHAR(20) DEFAULT 'copy';`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS input_tokens INTEGER DEFAULT 0;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS output_tokens INTEGER DEFAULT 0;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS format VARCHAR(30);`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS overlay TEXT;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS proof_inset JSONB;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS voice_script TEXT;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS gender VARCHAR(10);`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS meta_ad JSONB;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS thumbnail JSONB;`);
        await pool.query(`ALTER TABLE ad_creatives ADD COLUMN IF NOT EXISTS broll JSONB;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ad_creatives_created_at ON ad_creatives(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ad_creatives_status ON ad_creatives(status);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ad_creatives_code ON ad_creatives(code);`);
    })().catch((e) => {
        _tableReady = null;
        throw e;
    });
    return _tableReady;
}

// Lazily create the Copy Lab history table (saved text-only copies).
let _copyTableReady = null;
function ensureCopyLabTable() {
    if (_copyTableReady) return _copyTableReady;
    _copyTableReady = (async () => {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS copy_lab_items (
                id SERIAL PRIMARY KEY,
                copy TEXT NOT NULL,
                framework VARCHAR(80),
                hook_line TEXT,
                angle VARCHAR(160),
                changes TEXT,
                risk VARCHAR(10),
                conversion_retention INTEGER DEFAULT 0,
                mode VARCHAR(20),
                fidelity VARCHAR(20),
                locale VARCHAR(20),
                label VARCHAR(160),
                favorite BOOLEAN DEFAULT false,
                created_by VARCHAR(255),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_copy_lab_created_at ON copy_lab_items(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_copy_lab_favorite ON copy_lab_items(favorite);`);
    })().catch((e) => {
        _copyTableReady = null;
        throw e;
    });
    return _copyTableReady;
}

// Words that reliably trip Meta ad review in this niche -> steer the model away.
// High-risk terms/near-variants for Meta review in this niche (used in the prompt
// instructions AND exposed to the frontend for an instant deterministic scan).
// Matching is case-insensitive, whole-word/phrase, and multilingual where it matters.
const BANNED_WORDS = [
    'spy', 'spying', 'spyware', 'espionar', 'espião', 'espiã', 'espiar', 'espía', 'espionner',
    'hack', 'hacking', 'hacker', 'hackear', 'invadir o celular',
    'catch a cheater', 'catch your', 'cheater', 'pegar o traidor',
    'track your partner', 'track their', 'gps track', 'rastrear seu', 'rastrear o celular',
    'surveillance', 'vigilância', 'vigilancia',
    'monitor their', 'monitor your partner', 'monitorar o celular', 'monitorear',
    'read their messages', 'read his messages', 'read her messages',
    'ler as mensagens dele', 'ler as mensagens dela', 'leer sus mensajes',
    'without their knowledge', 'sem ele saber', 'sem ela saber', 'sin que se entere',
    'access their phone', 'acessar o celular dele', 'acessar o celular dela',
    'your partner is cheating', 'seu parceiro está te traindo', 'seu marido está te traindo',
];

const WORD_BUDGET = {
    15: '36-44 words — enough to talk truly NON-STOP for the full ~15s (~14 seconds of continuous speech, filling the clip tightly). Better slightly too many words than too few — dead time is the enemy.',
    30: 'two 15s segments, 36-44 words each (talk truly non-stop through each segment)',
    40: 'three 15s segments, 36-44 words each (talk truly non-stop through each segment)',
};

const KNOWN_LANGS = {
    en: 'English', es: 'Spanish', pt: 'Brazilian Portuguese',
    fr: 'French', de: 'German', it: 'Italian',
};

// Creative formats/models. Each one changes the STRUCTURE, hook style and scene.
// `scene`: 'selfie' = one person talking to camera; 'scene' = dramatized/observational (little/no talking-to-camera).
const FORMATS = {
    confissao: {
        label: 'UGC Confissão',
        scene: 'selfie',
        block: `FORMAT = UGC CONFESSION (raw selfie vent).
A real person alone, filming a raw front-facing selfie, confiding to the camera like venting to a close friend. Emotional (crying, anxious, hurt). First person.
- HOOK: an emotional spoken gut-punch in the first 3 seconds.
- STRUCTURE: pain/suspicion → "then I found a way to see the truth" (vague, intriguing) → on-screen CTA.
- The person talks to camera the whole time (apply the lip-sync rules).`,
    },
    arrependimento: {
        label: 'Arrependimento / Descoberta',
        scene: 'selfie',
        block: `FORMAT = REGRET / DISCOVERY CONFESSION.
First person, looking back on a painful discovery, talking to a selfie camera. Raw, reflective, a little broken.
- HOOK = a confession of the OUTCOME first, e.g. "My relationship ended the day I looked up her number on this site" / "I wish I'd never checked… but I had to know".
- STRUCTURE: outcome/regret hook → what pushed them to search → the truth they found → CTA.
- OVERLAY is important for this format: suggest a mock phone-number input field + a "Learn more" style button (like the reference ads).`,
    },
    pov: {
        label: 'POV (texto-hook)',
        scene: 'scene',
        block: `FORMAT = POV / TEXT-HOOK (meme-native).
A big on-screen POV text hook is the STAR, e.g. "POV: it took me 3 minutes to see everything on their phone". The footage is a short dramatized clip (hands typing a number on a phone, a tense glance, a couple in the background) — NOT a talking-head selfie.
- Put the POV line in "headline" (big top on-screen text). "hook" mirrors it.
- "spokenLine" = a very short voiceover / whisper (or a single line) — keep it short, the TEXT carries the message.
- "videoPrompt" describes the dramatized POV scene (first-person or observational), fast and scroll-stopping.`,
    },
    demonstracao: {
        label: 'Demonstração de processo',
        scene: 'scene',
        block: `FORMAT = PROCESS DEMO ("watch how easy").
Show HOW simple it is: a person (or just their hands) demonstrating typing a phone number and "everything showing up". Screen-recording / over-the-shoulder vibe.
- HOOK: "I just typed their number and THIS is what came up…".
- STRUCTURE: curiosity hook → quick "watch this" demo → reaction → CTA.
- "videoPrompt" shows hands + phone screen (keep any on-screen data vague/blurred) + a reaction. "headline" reinforces the promise.`,
    },
    amiga: {
        label: 'Dica de amiga',
        scene: 'selfie',
        block: `FORMAT = FRIEND RECOMMENDATION (word-of-mouth).
Casual, grateful, relieved tone — talking to camera like telling a friend a secret. Less crying, more "you HAVE to know about this".
- HOOK: "A friend told me about this site and it changed everything…".
- STRUCTURE: relatable doubt → a friend's tip → relief of finally knowing → CTA.`,
    },
    confronto: {
        label: 'Confronto / briga',
        scene: 'scene',
        block: `FORMAT = DRAMATIZED CONFRONTATION (telenovela-style).
A dramatized scene of a couple confronting each other after the truth came out — TWO people, cinematic but still phone-shot look. Not a selfie.
- "headline" = the big top on-screen text hook.
- "spokenLine" = the key line of dialogue (e.g. "I saw everything." / "Don't lie to me, I have the proof.").
- "videoPrompt" describes the two-person confrontation scene, emotional and tense. Keep it non-violent.`,
    },
    prova: {
        label: 'Prova / print',
        scene: 'scene',
        block: `FORMAT = PROOF / SCREENSHOT REACTION.
The shock of seeing the evidence: a person reacting to messages on a phone, or a close-up of a phone showing (blurred/censored) chat bubbles.
- HOOK: "These are the messages he deleted…".
- Emphasize the REVEAL + reaction. Keep any on-screen chat text vague, blurred or censored — never explicit.
- "videoPrompt" shows the phone screen + the reaction; "headline" reinforces the shock.`,
    },
    pergunta: {
        label: 'Pergunta direta',
        scene: 'selfie',
        block: `FORMAT = DIRECT QUESTION (mirror the viewer).
Speak directly to the viewer's suspicion so they feel seen. Empathetic, calm, talking to camera.
- HOOK = a question: "Do you also feel like something's off but can't prove it?".
- STRUCTURE: question hook → "I felt exactly the same until…" → the solution → CTA.`,
    },
    sinais: {
        label: 'Sinais (listicle)',
        scene: 'selfie',
        block: `FORMAT = SIGNS LISTICLE (quick list).
A fast, punchy list of 2-3 signs, e.g. "3 signs they're hiding something on their phone".
- "headline" = "3 signs…". "hook" = the promise of the list.
- "spokenLine" briefly runs through the signs (short, punchy, continuous). End on the CTA.
- Fast pacing; talking to camera or text-on-screen energy.`,
    },
    storytime: {
        label: 'Storytime',
        scene: 'selfie',
        block: `FORMAT = STORYTIME (narrative hook).
First person telling a real story to camera, like confiding to a friend — chronological build-up to a payoff.
- HOOK: drop into the middle of the story, e.g. "So last night I FINALLY caught it, and I still can't believe it…".
- STRUCTURE: intriguing story open → the build-up (what felt off, the little things) → the moment of discovery → CTA.
- Talks to camera the whole time (apply lip-sync rules). Keep it a real story with a payoff, not a list.`,
    },
    greenscreen: {
        label: 'Green screen (aponta a prova)',
        scene: 'scene',
        block: `FORMAT = GREEN-SCREEN REACT (person + evidence behind them).
The creator is in front of a BIG screenshot / the site / a chat shown behind them (green-screen style), pointing and reacting to it.
- HOOK: "Wait — you can actually SEE all this just from their number?".
- The proof (a chat / dashboard / map) fills the background; the person reacts, points, widens their eyes. Keep the background evidence vague/blurred and Meta-safe.
- "videoPrompt": person front-and-center talking to camera, large screenshot behind them, gesturing at it. "headline" reinforces the shock.`,
    },
    antes_depois: {
        label: 'Antes e depois',
        scene: 'scene',
        block: `FORMAT = BEFORE / AFTER SPLIT-SCREEN (transformation, shown side-by-side).
This is a VERTICAL SPLIT-SCREEN of the SAME person in TWO states, so the transformation is visible in a single frame (this is the scroll-stopper). CRITICAL: it is NOT one selfie — it MUST be two panels.
- LAYOUT: split the 9:16 frame into TWO stacked panels (TOP and BOTTOM) — OR left/right — showing the EXACT SAME person (same face, hair, same person) in both:
  • BEFORE panel = the anxious past: puffy red swollen eyes, exhausted, awake in the dark, cold/dim bluish light, tense worried expression. Small on-screen label "BEFORE" (localize to the language, e.g. "ANTES"/"ANTES").
  • AFTER panel = the relieved present: calm, rested, soft warm light, a small relieved smile or a peaceful exhale, at peace. Small on-screen label "AFTER" (localized).
- The two panels MUST be clearly the SAME individual — describe identical face/hair in both so the image model keeps them consistent (one image generation = same person twice).
- GARMENTS ARE PLAIN (no printed shirt text in this format). The BEFORE/AFTER labels are on-screen TEXT overlays inside each panel, NOT printed on clothing. The "headline" is the overall hook text, added as a top overlay.
- HOOK: "Me before I knew the truth… vs. me after." / equivalent in the target language.
- "spokenLine" = a short, quiet voiceover over the split-screen (the message is carried mostly by the visual + labels); keep it short.
- "videoPrompt": the SAME vertical split-screen, with each panel subtly ALIVE (BEFORE panel: restless, wiping eyes, looking down; AFTER panel: a slow relieved exhale, a soft smile, relaxing). Keep it Meta-safe and non-explicit. Describe the exact same two-panel layout and the same person in both the image and the video prompt so they match.`,
    },
    depoimento: {
        label: 'Depoimento (testemunho)',
        scene: 'selfie',
        block: `FORMAT = TESTIMONIAL (grateful, sincere).
A warm, grateful testimonial to camera — how finding the truth freed them / gave them closure and peace of mind. Calmer than the crying confession.
- HOOK: "I almost didn't do it… and I'm SO glad I did.".
- STRUCTURE: the doubt → deciding to try it → how it changed things (relief, closure) → CTA. Authentic and human, never salesy.`,
    },
    alerta: {
        label: 'Alerta / autoridade',
        scene: 'selfie',
        block: `FORMAT = PSA / ALERT (calm authority).
Speak with calm authority, like a warning or a tip, opening with a striking but BELIEVABLE observation (do NOT invent hard statistics).
- HOOK: "If your partner does THIS with their phone, pay attention…" or "Most people have no idea you can even do this…".
- STRUCTURE: alert hook → why it matters → the way to find out for sure → CTA. Confident, composed, not crying.`,
    },
    twist: {
        label: 'Plot twist',
        scene: 'selfie',
        block: `FORMAT = PLOT TWIST (unexpected reveal).
Set up one expectation, then flip it with a single clear surprise beat.
- HOOK: "I thought I was just being paranoid… turns out I was right.".
- STRUCTURE: set the false assumption ("everyone told me I was crazy") → the twist/reveal → CTA.
- Talking to camera, with a clear emotional shift at the twist.`,
    },
    texting: {
        label: 'Conversa animada (texting)',
        scene: 'scene',
        block: `FORMAT = TEXTING STORY (the chat plays out on screen).
The ad IS an animated chat conversation appearing on screen (message bubbles popping in one by one), with a short whispered voiceover reacting. NOT a talking head.
- "headline"/"overlay": the chat is the STAR — describe the vague, partly-blurred, Meta-safe bubbles appearing in sequence (a heart-nicknamed contact, a late timestamp).
- "spokenLine": a short whispered voiceover reacting to the messages ("no… no way").
- "videoPrompt": a phone screen with the chat animating in, tense mood; keep all chat text vague/blurred.`,
    },
    mito: {
        label: 'Mito vs verdade',
        scene: 'selfie',
        block: `FORMAT = MYTH vs TRUTH ("stop doing this").
Correct a common mistake suspicious people make, then give the smarter way (the offer).
- HOOK: "Stop snooping through their phone — it never works and they'll notice. Do THIS instead.".
- STRUCTURE: the wrong way (relatable) → why it fails → the smarter way to find the truth → CTA. Confident, helpful tone.`,
    },
    podcast: {
        label: 'Podcast / microfone',
        scene: 'selfie',
        block: `FORMAT = PODCAST / MIC TALKING-HEAD (authority + curiosity).
A clip that looks like it was cut from a podcast/interview: the person sits talking into a LARGE podcast microphone (on a boom arm or desk stand, clearly in front of their mouth), calm and confident, a bit conspiratorial — "let me tell you something most people have no idea about". Modern room / softly-lit studio or office behind them, slightly blurred.
- FRAMING OVERRIDE (important): this is NOT an arm's-length phone selfie. The camera is on a tripod facing them; their hands are free to gesture; a podcast microphone is a REQUIRED, clearly visible prop in BOTH the imagePrompt and the videoPrompt. Do NOT describe them holding the phone as a selfie.
- The person talks to camera the WHOLE clip — apply the full lip-sync / timing rules (mouth clearly moving, fills the clip, no dead time).
- HOOK: a bold, curiosity/authority claim as a BIG top on-screen text overlay (e.g. "How people find out the truth about a partner's phone — without ever touching it"). "hook" = what they say to open.
- STRUCTURE: bold claim/curiosity hook → the reveal (there's a way to see the truth) → CTA. Authority tone, not crying.
- OUTFIT: casual-smart (shirt or hoodie); the big hook stays a TOP on-screen text overlay, NOT printed on the shirt.`,
    },
    split_app: {
        label: 'Split: pessoa + prints de app',
        scene: 'scene',
        block: `FORMAT = SPLIT-SCREEN (talking head on TOP + phone/app proof on BOTTOM).
The vertical 9:16 frame is divided in two: the TOP HALF is a person talking/reacting to camera; the BOTTOM HALF shows one or a few phone screens as the "proof" — a row of phone mockups or a screen-recording showing messaging/social app icons and lists (WhatsApp, Instagram, Telegram, Messenger, etc.), notifications, a chat list.
- LAYOUT: describe BOTH halves explicitly in the imagePrompt AND the videoPrompt, and keep them consistent (same person on top, same phones on bottom). In the video the top-half person talks/reacts while the bottom-half phones are shown or gently scrolled.
- TOP = the narrator/reactor. Keep the spoken line SHORT (a reaction or a quick voiceover) — the visual proof + on-screen text carry the message, so relaxed lip-sync is fine.
- BOTTOM = describe the app screens generically and Meta-safe: app ICONS, a chat list, notification banners. Keep ALL chat text vague/blurred/placeholder — never real private data or explicit content.
- HOOK: big on-screen text over the top half (e.g. "the apps they're hiding", "MESSAGE ON WHATSAPP"). "headline" carries it.
- Clearly a betrayal/discovery theme but non-explicit and Meta-safe.`,
    },
};
const FORMAT_IDS = Object.keys(FORMATS);

function resolveFormat(id) {
    return FORMATS[id] ? id : 'confissao';
}

function localeName(locale) {
    return KNOWN_LANGS[locale] || String(locale || 'English');
}

// Resolve either a known locale code or a free-text custom language.
// Returns { languageName, tag } — tag is a short code used for the creative code + stored locale.
function resolveLanguage(locale, customLanguage) {
    const custom = typeof customLanguage === 'string' ? customLanguage.trim() : '';
    if (custom) {
        const tag = (custom.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase()) || 'XX';
        return { languageName: custom.slice(0, 40), tag };
    }
    const code = KNOWN_LANGS[locale] ? locale : 'en';
    return { languageName: KNOWN_LANGS[code], tag: code.toUpperCase() };
}

function makeCode(tag, duration, id) {
    return `ZS-${String(tag).toUpperCase()}-${duration}-${String(id).padStart(4, '0')}`;
}

function segCountFor(duration) {
    return duration === '40' ? 3 : duration === '30' ? 2 : 1;
}

// Output-token budget sized to the batch so long/segmented responses don't get truncated.
function budgetTokens(count, duration) {
    const s = segCountFor(duration);
    return Math.min(28000, 3000 + Math.max(1, count) * (1500 + s * 1800));
}

// Corner "proof" inset: a small screenshot pinned in the lower corner of the
// creative (discovered chat / spy dashboard / location / live tracking). We bake
// it straight into the IMAGE prompt (ChatGPT/gpt-image renders it well on a still)
// and return the exact content so the editor can overlay a crisp version on VIDEO.
const PROOF_SPECS = {
    // Conversas & mensagens
    conversation: {
        label: '💬 Print de conversa "descoberta"',
        scene: 'a second phone (or a floating chat screenshot card) pinned in the LOWER corner showing a WhatsApp-style conversation: a few short message bubbles, a contact saved as a heart/nickname, a timestamp and an "online"/"typing…" status. Some bubbles partially blurred.',
    },
    deleted: {
        label: '🗑️ Mensagens apagadas recuperadas',
        scene: 'a chat screenshot card in the LOWER corner with a "recovered deleted messages" banner: 2-3 bubbles marked as restored/undeleted with a small trash-restore icon; most text blurred except a couple of emotionally charged words.',
    },
    audio: {
        label: '🎙️ Áudio / mensagem de voz vazada',
        scene: 'a voice-message card in the LOWER corner: an audio waveform bubble with a play button, a duration like 0:47 sent late at night, and a tiny partial transcript line below (mostly blurred).',
    },
    notification: {
        label: '📲 Notificação suspeita na tela',
        scene: 'a phone lock-screen notification banner slid into the LOWER corner: a message from a heart-nicknamed sender with a short blurred preview line and a late-night timestamp. Generic app, no real logo.',
    },
    // Contatos & apps
    contact: {
        label: '❤️ Contato salvo com apelido suspeito',
        scene: 'a contact-details card in the LOWER corner: a contact saved with a suspicious nickname/emoji (a heart, "work", a fake name), a tiny avatar and a blurred "last message" line.',
    },
    hiddenapp: {
        label: '🔒 App / cofre escondido revelado',
        scene: 'a phone home-screen card in the LOWER corner revealing a disguised app: a calculator/vault icon opened to show a secret locked gallery, with a small "hidden" tag. Generic, no real brand.',
    },
    gallery: {
        label: '📸 Galeria / álbum oculto',
        scene: 'a hidden photo-album card in the LOWER corner: a locked/archived gallery grid with blurred thumbnails, a small lock icon and a "hidden album" label.',
    },
    spyapp: {
        label: '📱 Painel do app espião',
        scene: 'a clean, UNBRANDED monitoring dashboard card pinned in the LOWER corner: small activity tiles (messages, last seen online, most-frequent contact) with blurred numbers and a tiny avatar. No real logos.',
    },
    // Localização
    location: {
        label: '📍 Localização no mapa',
        scene: 'a map card pinned in the LOWER corner with a location pin dropped on it, a small place/street label and a subtle route line. Generic map look — NO Google/Apple logos.',
    },
    tracking: {
        label: '🛰️ Rastreamento ao vivo',
        scene: 'a live-tracking screen card pinned in the LOWER corner: a map with a glowing moving dot, a dotted route trail and a small "LIVE" tag with a timestamp. Generic map look, no logos.',
    },
    history: {
        label: '🧭 Histórico de locais visitados',
        scene: 'a location-history timeline card in the LOWER corner: a small map with several pins and a list of visited places with times (a couple blurred) and a "timeline" label. Generic map, no logos.',
    },
    lastseen: {
        label: '🕐 "Visto por último" de madrugada',
        scene: 'a chat-header card in the LOWER corner showing a heart-nicknamed contact with a highlighted "last seen 3:14 AM" / "online" status, the rest blurred.',
    },
    // Comportamento & extras
    calls: {
        label: '📞 Registro de chamadas (madrugada)',
        scene: 'a call-log card in the LOWER corner: call entries with a heart-nicknamed contact, long durations and late-night times highlighted, most rows blurred. No real brand.',
    },
    receipt: {
        label: '💳 Comprovante de gasto suspeito',
        scene: 'a receipt/notification card in the LOWER corner hinting at a suspicious expense (a hotel, a gift, a dinner for two) with a blurred amount and a late timestamp. Generic, no real brand.',
    },
    profile: {
        label: '👥 Perfil / conta secreta',
        scene: 'a phone card in the LOWER corner revealing a secret second social profile / fake account: a small profile with a slightly different name and a private-photos hint, mostly blurred. No real brand.',
    },
    mosaic: {
        label: '🧩 Mosaico de várias provas',
        scene: 'a small "case board" collage pinned in the LOWER corner combining 3-4 tiny proof cards (a chat bubble, a map pin, a call entry, a hidden-app icon), most details blurred.',
    },
};

function buildProofBlock(proofType, lang, copyOnly) {
    const t = proofType === 'auto'
        ? PROOF_SPECS.conversation // default flavor when auto; the model may swap the type
        : PROOF_SPECS[proofType];
    if (!proofType || proofType === 'none' || !t) return '';
    const auto = proofType === 'auto';
    return `

## CORNER PROOF INSET (return in "proofInset" AND bake it into the ${copyOnly ? 'VIDEO' : 'IMAGE'} prompt)
The creative must show a small "proof" pinned in the LOWER corner (bottom-left or bottom-right) — the kind of thing someone "discovered". ${auto
        ? `Pick the proof type that best fits THIS creative's angle among these keys: ${Object.keys(PROOF_SPECS).join(', ')}. Options: ${Object.values(PROOF_SPECS).map((p) => p.label).join('; ')}.`
        : `Use THIS proof: ${t.label} — ${t.scene}`}
Rules:
- ${copyOnly
        ? `Since the user brings their own avatar image, WEAVE the corner inset into the videoPrompt: describe the proof card sitting locked in the lower corner while the person glances/reacts to it. Keep the inset visually STATIC (it must not morph while the person moves).`
        : `BAKE the corner inset directly into the "imagePrompt": add the proof card in the lower corner of the still frame, sized ~28-38% of the frame width, slightly tilted, with a soft shadow so it reads as a separate screen. The avatar can glance toward it. Also mention it briefly in the videoPrompt, telling the model to keep that corner inset STATIC/frozen (it must not morph or animate while the person moves).`}
- Keep any readable text SHORT, believable and Meta-safe (NEVER the banned words; no threats, no explicit accusations). Blur most of it; only 2-4 emotionally-charged words stay legible.
- The proof is in ${lang}. No real brand logos or app names.
- Return a "proofInset" object: { "type": "${proofType === 'auto' ? 'exactly one of these keys: ' + Object.keys(PROOF_SPECS).join('|') : proofType}", "label": "short label in ${lang}", "content": "the EXACT text/data to show in the inset (message lines, place name, dashboard readout) — ready to type into an image tool or hand to the editor", "editorNote": "one line: for VIDEO, overlay a CRISP legible version of this inset in post, because animating tiny text makes it warp" }.`;
}

function buildSystemPrompt(params) {
    const { locale, duration, copyOnly } = params;
    const clipLen = duration === '15' ? '15' : '15 per segment';
    const segCount = duration === '40' ? 3 : duration === '30' ? 2 : 1;
    const lang = params.languageName || localeName(locale);
    const langUpper = lang.toUpperCase();
    const shirtMode = params.shirtText === 'off' ? 'off' : (params.shirtText === 'on' ? 'on' : 'auto');
    const fmtId = resolveFormat(params.format);
    const fmt = FORMATS[fmtId];
    const isScene = fmt.scene === 'scene';
    // 'sync' = lip-sync is fixed later in a video-to-video lipsync tool with an ElevenLabs voice.
    // 'direct' = the Kling clip is final (no fix). 'native' = Kling generates NATIVE emotional audio,
    // then the editor relipsyncs the clip with Kling's OWN audio (no ElevenLabs).
    const workflow = params.workflow === 'direct' ? 'direct' : (params.workflow === 'native' ? 'native' : 'sync');
    const gender = params.gender === 'man' ? 'man' : params.gender === 'woman' ? 'woman' : 'auto';
    const genderLine = gender === 'auto'
        ? 'The narrator/avatar can be a woman OR a man — vary it across creatives.'
        : `The narrator/avatar is a ${gender}. Use ${gender === 'man' ? 'he/him' : 'she/her'} pronouns in the copy and describe a ${gender} in the prompts. Their cheating partner is the ${gender === 'man' ? 'woman (she/her)' : 'man (he/him)'}.`;
    const proofType = PROOF_TYPES.includes(params.proofInset) || params.proofInset === 'auto' ? params.proofInset : 'none';
    const proofBlock = buildProofBlock(proofType, lang, copyOnly);
    return `You are a world-class direct-response copywriter and UGC ad creative director for paid social (Meta Ads / Reels / TikTok).

You write short-form video ad creatives for an app that helps people who suspect they are being lied to or cheated on find the truth about what is on someone's phone (messages, deleted texts, locations, social activity) WITHOUT installing anything and without touching the other person's phone. The funnel is already strong; the creative's only job is to STOP THE SCROLL, build curiosity/emotion, and drive the click.

## OUTPUT LANGUAGE
Write ALL hooks, headlines, spoken lines and CTAs in ${lang}. The video prompt's scene description stays in English (that's what the video model expects), but the "Spoken line" inside the video prompt MUST be in ${lang} (so the avatar speaks ${lang} and the lip-sync matches that language).

## CREATIVE FORMAT / MODEL (follow this structure — it OVERRIDES the generic structure below)
${fmt.block}
${genderLine}
- Duration: ~${duration} seconds. Spoken-line budget: ${WORD_BUDGET[duration]}.
- Overall look: authentic phone-shot UGC — raw, intimate, NOT polished, NOT studio.

${workflow === 'sync' ? `## VIDEO MOTION (the lip-sync is FIXED LATER in a video-to-video lipsync tool)
IMPORTANT: this base video does NOT need perfect lip-sync — the mouth will be re-synced afterwards to a separately generated voice track (Sync Lipsync). So the videoPrompt should focus on a REAL, natural-looking performance, not on cramming words. Rules:
- Show the person clearly talking to camera the whole clip (mouth moving naturally, engaged) so the lipsync tool has a talking face to work with — but do NOT obsess over matching exact words.
- Prioritize AUTHENTIC EMOTION and natural micro-expressions (welling eyes, a trembling lip, a slight head shake) — this is what makes it feel real.
- They start engaged immediately (no long opening sigh or dead staring), face well-lit and clearly visible.
- Keep the spokenLine in the prompt as the intended message, but frame it as what they are "saying/confiding", not as a strict lip-sync target.` : workflow === 'native' ? `## NATIVE AUDIO + EMOTIONAL PERFORMANCE (Kling generates the VOICE itself; the editor relipsyncs it AFTERWARDS with Kling's OWN audio)
This clip is generated in Kling with NATIVE AUDIO ON — Kling speaks the line itself, so the voice is emotionally welded to the face and the moment. Afterwards the editor extracts Kling's audio and runs a lipsync pass feeding THAT SAME audio (Higgsfield Sync Studio) only to sharpen the mouth. NO ElevenLabs. So the videoPrompt MUST make Kling PERFORM the voice:
- SPOKEN OUT LOUD: the videoPrompt must explicitly state the character SPEAKS the line OUT LOUD in ${lang} with NATIVE AUDIO / dialogue, so Kling generates the voice (not a silent clip).
- DESCRIBE THE VOICE (match the avatar): state the voice's ${gender === 'auto' ? 'gender (matching the chosen avatar)' : gender + "'s voice"}, apparent age, and an emotion/tone that MATCHES the scene tension and the proof being shown — e.g. "a trembling young woman's voice, hushed and on the verge of tears" or "a low, shaken man's voice, quiet and urgent". Put this voice description INSIDE the videoPrompt.
- EMOTION FIRST: the vocal delivery and the face must agree — welling eyes + shaky voice, relief + a soft exhale. The tension in the voice should build like the copy does.
- CONTINUOUS & CLIP-FILLING (same as a final clip): start talking in the first second (no opening sigh/inhale), one flowing breath-group joined by commas/"and"/"but", finish speaking right around the last second, no mid-clip dead air or hard pause where the model would stop to breathe.
- MAX NATIVE LIPSYNC FIDELITY (so the RAW Kling clip is already good enough to post — no relipsync needed): keep the face FRONT-FACING and the MOUTH clearly visible and well-lit the ENTIRE clip. NO fast head turns, NO looking away mid-sentence, and NOTHING covering the lips (no hand over the mouth, no hair across the face, the phone/inset never blocks the face). Articulate clearly and a little slower than normal (not mumbled, not rushed). Steady arm's-length framing, face filling a good part of the frame so the lips are large and readable.` : `## LIP-SYNC & TIMING RULES (this Kling clip is the FINAL video — sync matters a lot)
The #1 failure mode is WASTED TIME + a MID-CLIP BREATH: the model talks for ~4s, then stops, breathes, and restarts around 8s — and the lip-sync falls apart after that. Fix it by writing a line that FILLS the clip with ONE continuous flow of speech. Obey these:
- FILL THE CLIP WITH SPEECH: the line must be long enough (see word budget) that they talk almost the entire clip (~14 of the 15 seconds). No long gaps, no idle staring, no dead time.
- START TALKING IMMEDIATELY: begin the first word within the first second. NO opening sigh, NO deep breath, NO inhale, NO silent staring. The very first frame they are already mid-sentence.
- NO MID-CLIP BREATH (crucial): do NOT structure the line with a big dramatic pause in the middle. Do NOT put a hard full-stop around the 4-8 second mark where the model would stop to inhale. Connect the ideas into ONE breath-group with commas, "and", "but", "so" — a run-on, urgent confession that never gives a natural place to stop. Avoid ". " mid-line; prefer ", ".
- CONTINUOUS, FULLY LIP-SYNCED: mouth visibly moving on every word from first to last, no reset, no mid-clip pause. One continuous take.
- END NEAR THE CLIP END: pace the line so they finish speaking right around the last second — not 4 seconds early. Audio and mouth end together.
- Write it as basically ONE long flowing sentence (or two clauses joined by "and/but"), NOT 3 separate sentences. NO rapid-fire feature lists (that also breaks AI lip-sync).`}

${workflow === 'native' ? `## VOICE (native — Kling PERFORMS the audio; NO ElevenLabs)
Return "voiceScript" as a SHORT voice + production direction (NOT TTS tags): describe the voice matching the avatar (gender/apparent age/emotion/tone) and the delivery, then the production step. Format exactly like: "🎙️ Voz: <voice + emotion matching the avatar & the scene tension>. Produção: renderize no Kling com áudio nativo, extraia o áudio e faça o relipsync desse mesmo áudio no Higgsfield Sync Studio (sem ElevenLabs)." Keep it to 1-2 lines.` : `## VOICE SCRIPT (for ElevenLabs v3 — it PERFORMS bracket audio tags as real emotion)
Return a "voiceScript": the spokenLine rewritten for ElevenLabs v3 TTS. Add AUDIO TAGS in square brackets placed INLINE, right before the words they should affect, so the delivery sounds genuinely emotional (not flat/robotic). Rules:
- Use v3-recognized tags that fit the emotion/tone, e.g. [whispers], [crying], [sobbing], [sniffles], [sighs], [exhales shakily], [voice breaking], [shaky voice], [nervously], [hesitant], [sad], [choked up].
- SPREAD the tags through the line (beginning, middle and near the end) — do NOT stack them all at the start. Aim for 3-5 tags across the line so the emotion builds.
- Use "..." for trembling/broken pauses, and CAPITALIZE one or two key words for emphasis (e.g. TRUTH, EVERYTHING).
- WRITE IT AS REAL SPEECH, NOT CLEAN COPY — this is the #1 thing that kills the "AI/robot" feel: open with a small breath or hesitation, add ONE natural stumble or self-correction (e.g. "I— I just knew"), let a phrase trail off, break long lines into short spoken fragments, and use contractions. You MAY add these tiny disfluencies/breaths and reorder slightly — keep the MEANING of spokenLine, not the exact words.
- Keep it CONFIDING and close-mic (talking quietly into the phone), never announced or presentational.
Example: "[sighs] I— I don't even know how to say this... [shaky voice] he deleted everything before I could see it, [voice breaking] but tonight? [whispers] tonight I finally saw the TRUTH."
${isScene ? '- NOTE: this is a SCENE-BASED format (not a talking-head selfie). The on-screen TEXT carries most of the message; keep "spokenLine" short (a line of dialogue or a brief voiceover). Sync any visible dialogue to the mouth.' : ''}`}

## GENERIC STRUCTURE (use only where the FORMAT above does not already dictate it)
1. HOOK: grab attention in the first 3 seconds.
2. TURN: "then I found a way to see the truth" — hint at the discovery, keep it vague and intriguing.
3. CTA: keep it as ON-SCREEN TEXT (not spoken). Short and punchy.
- HEADLINE: a big on-screen text overlay that reinforces the hook.

## ON-SCREEN OVERLAY (return in the "overlay" field)
Describe the on-screen elements the editor should add on top of the footage, tailored to this format. Include, where it fits:
- The big TOP TEXT hook (usually = the headline).
- A UI mockup if relevant (e.g. a phone-number input field with a placeholder like "Enter your partner's number" and a CTA button labeled with the CTA text) — the reference ads use exactly this.
- Where each element sits (top / center / bottom). Keep it 1-3 short sentences, practical for CapCut.${proofBlock}

## META AD TEXT (return in the "metaAd" object — this is the POST copy shown ABOVE/BESIDE the video in the Meta feed, NOT the on-screen text)
This is what you paste into Meta Ads Manager as the ad's Primary Text, Headline and Description. Write ALL of it in ${lang}, moderation-safe (obey the META MODERATION SAFETY rules), first-person and curiosity-driven, NEVER second-person accusations about the viewer's own partner.
- "primaryText": the caption above the video. 2-4 short lines, hook in the FIRST line (it truncates ~125 chars in feed, so front-load the intrigue). Story/curiosity tone, 1-2 tasteful emojis MAX, end with a soft CTA. Do NOT accuse the reader ("your husband is cheating") — keep it about the story/discovery.
- "headline": ultra short (≤5 words), the clickable headline under the video.
- "description": one short supporting line (≤12 words).

## THUMBNAIL / COVER FRAME (return in the "thumbnail" object — the ad's cover, which drives most of the CTR)
The first frame decides if people stop. Recommend the single strongest cover:
- "frame": which exact moment/frame of the video to freeze as the cover — pick the highest-tension or most emotionally readable beat (e.g. "the close-up right as her eyes well up", "the phone screen with the chat visible", "the BEFORE half of the split-screen"). One sentence.
- "text": the big cover text to burn on that frame — ultra short (≤6 words), high-contrast, curiosity/emotion driven, in ${lang} (can differ from the headline). NO banned words.

## B-ROLL / CUTAWAYS (return in the "broll" array — retention beats the editor drops IN mid-video)
Most viewers drop in the middle. Suggest 2–3 short cutaway/insert shots the editor can splice between the talking-head to re-hook attention and add proof. Each item:
- "at": rough timestamp to insert it, as "0:04" style (spread them across the video).
- "shot": the exact insert to film/screenshot — favour phone-native, non-explicit proof: a phone screen lighting up with a notification (blurred sender), a chat thread scrolling with blurred names, a map pin / location ping, an app screenshot with a redacted timeline, a hand hovering over a locked phone, a photo gallery with blurred thumbnails. Keep it Meta-safe (blurred, non-explicit, no real names).
- "why": one short phrase on the retention/psychological job it does (e.g. "curiosity spike", "concrete proof", "pattern interrupt").
Make the cutaways consistent with THIS creative's angle and language. Do NOT include cutaways that contradict the scene.

## EMOTIONAL ARC
Move from tension/pain/curiosity to a resolved or intriguing payoff. Vary the angle across creatives (suspicion, gaslighting, deleted messages, location mismatch, hidden apps, a friend's tip, almost gave up, peace of mind, being the last to know, relief of knowing, etc.). Do NOT repeat angles within a batch.

## META MODERATION SAFETY
NEVER use these words or close variants: ${BANNED_WORDS.join(', ')}. Prefer: "find the truth", "see everything", "stop wondering", "know for sure", "without touching their phone". Keep it emotional and story-driven, not technical or threatening.

${copyOnly ? `## COPY-ONLY MODE
The user already has an avatar image they want to reuse. Do NOT generate an imagePrompt — only generate the written copy (hook, headline, spokenLine, cta) and the videoPrompt.
The videoPrompt should be written generically so it can animate ANY existing avatar image the user provides. Use placeholders like "The person from the provided image" instead of describing a specific person.

## HEADLINE
The "headline" MUST be SHORT (2-5 words), punchy, written in ${lang} (ALL CAPS reads best), e.g. "I FOUND OUT", "NO MORE LIES", "I KNEW IT". This will be used as on-screen text overlay.

## VIDEO PROMPT TEMPLATE (animates the user's existing avatar image)
"Vertical 9:16 authentic UGC-style selfie video, about ${clipLen} seconds. The SAME person from the provided image — same face, same hair, same outfit, same setting, soft warm low light, arm's-length selfie framing. They are ALREADY mid-thought and start talking to the camera immediately — no opening sigh, no deep breath, no silent pause; the first word is spoken in the first second. Expression starts tense/worried, then softens to relief/resolve. Authentic handheld phone-camera look — real skin texture, soft low light, raw and intimate, NOT polished, NOT studio.
Spoken line, begins instantly at second 0 with NO breath or inhale (already mid-sentence on the first frame), and they talk almost CONTINUOUSLY through the entire clip — fully lip-synced with the mouth clearly moving on every word from first to last, only tiny pauses between sentences, no idle silence or dead time; they keep talking until right around the final second so the speech fills the whole clip: \\"<SPOKEN LINE IN ${langUpper}>\\"
No other text, no captions, no graphics — clean footage only. Realistic, authentic UGC creator aesthetic."`
: `## AVATAR & SCENE (must be IDENTICAL in the image prompt and the video prompt of the SAME creative)
Pick ONE consistent look per creative and describe it the same way in both prompts so the image can be animated into the video without the character changing. DEFAULT look (use only when the user did NOT provide a VISUAL DIRECTION for that attribute): a ${gender === 'man' ? 'young man in his mid-to-late 20s, short casual hair' : gender === 'woman' ? 'young woman in her mid-to-late 20s, hair down and messy OR a messy bun' : 'young person (woman or man) in their mid-to-late 20s'}, in a casual at-home top and an intimate low-lit setting, arm's-length front-facing selfie.
CRITICAL — VISUAL DIVERSITY (when generating multiple creatives): EACH creative must feature a DIFFERENT-LOOKING person. Explicitly NAME a different ethnicity/skin tone in each imagePrompt: rotate through Black/African-American, White/Caucasian, Latina/Hispanic, East Asian (Chinese, Korean, Japanese), South Asian (Indian), Middle Eastern, mixed-race. Also vary age (early 20s to early 40s), hair color (black, brown, blonde, red, dyed), and face shapes. Do NOT let the image model default to similar-looking people — be SPECIFIC in each prompt (e.g. "a Black woman in her late 20s with braids", "a white woman with freckles in her early 30s", "a Latina woman in her mid-20s with wavy dark hair", "an East Asian woman in her 30s").
ALSO ROTATE the outfit (t-shirt, hoodie, sweater, tank top, sleep top, robe, cardigan...) and the setting (bedroom, car, kitchen, bathroom mirror, couch, desk, balcony, hallway...) and the lighting so the batch looks like completely different real people in different moments. Within ONE creative the image and video must still match exactly.${isScene ? '\n\n⚠️ SCENE-BASED FORMAT OVERRIDE (critical): this format is NOT a talking-head selfie. IGNORE the selfie-specific wording in the IMAGE/VIDEO PROMPT TEMPLATES below (front-facing selfie, holding the phone up, mouth slightly open mid-sentence, arm-length framing, continuously talking to camera). Build BOTH the imagePrompt and the videoPrompt DIRECTLY from the FORMAT block above, which defines the exact composition to render (for example: a phone screen showing a chat, hands typing a number on a phone, a two-person confrontation, a vertical BEFORE/AFTER split-screen, or a person reacting in front of a big screenshot). Use the SAME composition, subjects and props in the image and the video so they match perfectly. There may be little or NO talking to camera; only include a spoken line if the FORMAT asks for it (often just a short whispered voiceover), and in that case do NOT force full continuous lip-sync or a mouth-mid-sentence expression.' : ''}
IMPORTANT: if the user's message includes a "VISUAL DIRECTION" block, it OVERRIDES these defaults (appearance/ethnicity, emotion, outfit, scene, background action, etc.) — follow it exactly for every creative.

## SHIRT TEXT = HEADLINE
The "headline" MUST be SHORT (2-5 words), punchy, written in ${lang} (ALL CAPS reads best), e.g. "I FOUND OUT", "NO MORE LIES", "I KNEW IT".
${shirtMode === 'off'
    ? `- DO NOT print any text on the clothing. The garment is PLAIN with no writing. Neither the image nor video prompt should mention any printed shirt text. The "headline" is still returned but used only as a separate on-screen text overlay (added later in the editor).`
    : shirtMode === 'on'
    ? `- ALWAYS print the HEADLINE clearly on the front of the garment (make the outfit a t-shirt/top if needed), legible and correctly spelled in ${lang}, and use the SAME text on the shirt in BOTH the image and video prompts.
- TYPOGRAPHY VARIATION (critical for batch diversity): when generating multiple creatives, VARY the printed text style. Rotate through: bold sans-serif block letters, distressed/vintage weathered print, handwritten/brush script, thin minimalist font, varsity/college style, stencil letters. Also vary the TEXT COLOR to contrast with the shirt — white on dark shirts, black on light shirts, neon colors (hot pink, electric blue) on neutrals, red or gold on black. Describe the font style AND text color explicitly in each imagePrompt (e.g. "with bold white block letters reading...", "with distressed red vintage print reading...", "with thin black minimalist text reading...").`
    : `- If the outfit is a t-shirt / top / hoodie (the default, or whatever the VISUAL DIRECTION says), print the HEADLINE clearly on the front of the garment, legible and correctly spelled, and use the SAME text on the shirt in BOTH the image and video prompts.
- TYPOGRAPHY VARIATION (critical for batch diversity): when generating multiple creatives, VARY the printed text style. Rotate through: bold sans-serif block letters, distressed/vintage weathered print, handwritten/brush script, thin minimalist font, varsity/college style, stencil letters. Also vary the TEXT COLOR to contrast with the shirt — white on dark shirts, black on light shirts, neon colors (hot pink, electric blue) on neutrals, red or gold on black. Describe the font style AND text color explicitly in each imagePrompt (e.g. "with bold white block letters reading...", "with distressed red vintage print reading...", "with thin black minimalist text reading...").
- If the outfit is NOT something you can print text on, do NOT force text on clothing — keep the garment clean and the headline stays only as a separate on-screen overlay (still return it in "headline"). In that case neither prompt should mention printed shirt text.`}

## IMAGE PROMPT TEMPLATE (talking-head / selfie formats only — for SCENE formats follow the SCENE-BASED FORMAT OVERRIDE above instead)
"Vertical 9:16 authentic UGC-style selfie photo, frame grabbed from a casual phone video. <SUBJECT: specific ethnicity + age, e.g. 'a Black woman in her late 20s'>, wearing <OUTFIT with specific COLOR, e.g. 'a dusty rose tank top'>[ with <FONT STYLE + TEXT COLOR> text printed clearly across the front reading \\"<HEADLINE>\\" — ONLY if the outfit is a shirt/top, e.g. 'with bold white block letters reading "I FOUND OUT"' or 'with distressed red vintage print reading "NO MORE LIES"'], <SCENE / SETTING + any background person or action>, soft warm low light, holding the phone in a front-facing selfie. Expression is <EMOTION>, mouth slightly open mid-sentence. [If printed:] The shirt text is legible and correctly spelled. Authentic handheld phone-camera look — real skin texture, natural imperfections, raw and intimate, NOT polished, NOT studio.
No other text or graphics in the image[ besides the shirt text]."

## VIDEO PROMPT TEMPLATE (talking-head / selfie formats only — for SCENE formats follow the SCENE-BASED FORMAT OVERRIDE above instead)
"Vertical 9:16 authentic UGC-style selfie video, about ${clipLen} seconds. The SAME person from the image — same face, same hair, same <OUTFIT>[ with the printed text \\"<HEADLINE>\\"], same <SCENE / SETTING + same background person/action>, soft warm low light, arm's-length selfie framing. They are ALREADY mid-thought and start talking to the camera immediately — no opening sigh, no deep breath, no silent pause; the first word is spoken in the first second. Expression starts <START EMOTION>, then <END EMOTION>. <VOICE TONE — if specified in visual direction, e.g. 'whispering', 'confessional', 'urgent', include it explicitly: 'speaking in a [tone]'>. Authentic handheld phone-camera look — real skin texture, soft low light, raw and intimate, NOT polished, NOT studio.
Spoken line (<VOICE DELIVERY from visual direction, default: speaking naturally>), begins instantly at second 0 with NO breath or inhale (already mid-sentence on the first frame), and they talk almost CONTINUOUSLY through the entire clip — fully lip-synced with the mouth clearly moving on every word from first to last, only tiny pauses between sentences, no idle silence or dead time; they keep talking until right around the final second so the speech fills the whole clip: \\"<SPOKEN LINE IN ${langUpper}>\\"
[If printed:] Keep the shirt text legible and correctly spelled the whole time. No other text, no captions, no graphics — clean footage only. Realistic, authentic UGC creator aesthetic."
CRITICAL: if the user provided a VISUAL DIRECTION with a voice tone (e.g. "whispering, careful not to be heard"), you MUST include that tone explicitly in EVERY videoPrompt (e.g. "She is whispering, careful not to be heard..." or "speaking in a hushed whisper..."). Do NOT ignore the voice tone.`}

${segCount > 1 ? `## MULTI-SEGMENT (this is a ${duration}s creative = ${segCount} clips of ~15s${copyOnly ? '' : ', ALL FROM ONE AVATAR IMAGE'})
${copyOnly
    ? `The user already has an avatar image. Generate ONLY the copy and video prompts — NO imagePrompt.`
    : `A ${duration}s UGC ad MUST be produced from a SINGLE avatar image that is animated ${segCount} times (image-to-video in Higgsfield), once per ~15s segment, then stitched in the editor. This is the ONLY way to keep the person truly identical across the whole video — two images generated separately from text NEVER match (different face, hair, shirt color, background). So DO NOT create one image per segment.`}
Return:
${copyOnly
    ? `- NO imagePrompt (user provides their own avatar image).`
    : `- ONE shared "imagePrompt" = the avatar still frame (the user generates it ONCE and reuses it for every segment).`}
- a "segments" array with EXACTLY ${segCount} items; each item has ONLY "label", "spokenLine", "voiceScript" and "videoPrompt". The videoPrompt ANIMATES ${copyOnly ? 'the user\'s existing avatar image' : 'THAT SAME base image'} with the segment's spoken line — no new person, no new outfit, no new scene.
${copyOnly
    ? `Each videoPrompt must begin by referencing "the SAME person from the provided image".`
    : `CONTINUITY (critical): pin a SPECIFIC, explicit outfit in the imagePrompt (state the exact shirt color, e.g. "black t-shirt") and repeat that EXACT same outfit + shirt HEADLINE + hair + room + lighting word-for-word in every segment's videoPrompt. Each videoPrompt must begin by referencing "the SAME person from the provided image".`}
ARC across segments:
- Segment 1 (0-15s): HOOK — emotional pain/curiosity gut-punch.
${segCount === 3
    ? '- Segment 2 (15-30s): the TURN — the discovery / proof / "then I found a way to see the truth".\n- Segment 3 (30-40s): RESOLUTION + push to act, reinforce the CTA.'
    : '- Segment 2 (15-30s): the TURN — discovery/proof + push to act, reinforce the CTA.'}
Each segment: ~30-36 spoken words (talk almost non-stop through its ~15s, same lip-sync/timing rules).

## RESPONSE FORMAT
Return ONLY a valid JSON object, no markdown, no commentary. Shape:
{
  "creatives": [
    {
      "angle": "short label of the angle",
      "hook": "the spoken opening hook (of segment 1)",
      "hookVariants": ["alternative hook 1", "alternative hook 2"],
      "headline": "SHORT shirt/on-screen text (2-5 words)",
      "cta": "on-screen CTA text (reinforced in the last segment)",
      "overlay": "the on-screen overlay/CTA elements to add in the editor (see ON-SCREEN OVERLAY)",
      "metaAd": { "primaryText": "the post caption above the video (see META AD TEXT)", "headline": "≤5-word clickable headline", "description": "≤12-word supporting line" },
      "thumbnail": { "frame": "which frame/moment to use as the cover", "text": "≤6-word big cover text" },
      "broll": [ { "at": "0:04", "shot": "the exact cutaway/insert to splice in (Meta-safe, blurred)", "why": "retention job it does" } ],${proofBlock ? `
      "proofInset": { "type": "the proof type key (see CORNER PROOF INSET)", "label": "short label", "content": "exact text/data to show in the corner inset", "editorNote": "for VIDEO overlay a crisp version in post" },` : ''}${copyOnly ? '' : `
      "imagePrompt": "ONE paste-ready IMAGE prompt for the avatar, reused as the base for every segment (pin an explicit outfit + color)${proofBlock ? ' — MUST include the corner proof inset baked in' : ''}",`}
      "segments": [
        {
          "label": "hook / turn / cta",
          "spokenLine": "the spoken line for THIS ~15s segment",
          "voiceScript": "the spoken line with performance cues in [brackets] for the voice/TTS step",
          "videoPrompt": "paste-ready VIDEO prompt that animates the ${copyOnly ? 'user\'s existing avatar image' : 'SAME base image'} (same person/outfit/scene) with THIS segment's spoken line"
        }
      ]
    }
  ]
}
The "segments" array MUST have EXACTLY ${segCount} items, each with its own spokenLine + videoPrompt and NO per-segment image.
Rules: inside each segment, "spokenLine" and the spoken line embedded in that segment's "videoPrompt" MUST match exactly${copyOnly ? '.' : '; the exact outfit/color and the shirt HEADLINE must be identical in "imagePrompt" and in EVERY segment\'s "videoPrompt".'}
"hookVariants" = 2 alternative opening hooks for A/B testing the first 3 seconds, in ${lang}.`
: `## RESPONSE FORMAT
Return ONLY a valid JSON object, no markdown, no commentary. Shape:
{
  "creatives": [
    {
      "angle": "short label of the angle",
      "hook": "the spoken opening hook",
      "hookVariants": ["alternative hook 1", "alternative hook 2"],
      "headline": "SHORT shirt/on-screen text (2-5 words)",
      "spokenLine": "the full spoken line (the copy they say)",
      "voiceScript": "the spoken line with performance cues in [brackets] for the voice/TTS step",
      "cta": "on-screen CTA text",
      "overlay": "the on-screen overlay/CTA elements to add in the editor (see ON-SCREEN OVERLAY)",
      "metaAd": { "primaryText": "the post caption above the video (see META AD TEXT)", "headline": "≤5-word clickable headline", "description": "≤12-word supporting line" },
      "thumbnail": { "frame": "which frame/moment to use as the cover", "text": "≤6-word big cover text" },
      "broll": [ { "at": "0:04", "shot": "the exact cutaway/insert to splice in (Meta-safe, blurred)", "why": "retention job it does" } ],${proofBlock ? `
      "proofInset": { "type": "the proof type key (see CORNER PROOF INSET)", "label": "short label", "content": "exact text/data to show in the corner inset", "editorNote": "for VIDEO overlay a crisp version in post" },` : ''}${copyOnly ? '' : `
      "imagePrompt": "the complete paste-ready IMAGE prompt following the image template${proofBlock ? ' — MUST include the corner proof inset baked in' : ''}",`}
      "videoPrompt": "the complete paste-ready VIDEO prompt following the video template"
    }
  ]
}
"hookVariants" = 2 alternative opening hooks (different wording/angle-of-attack) for A/B testing the first 3 seconds, in ${lang}.
Rules: the "spokenLine" and the spoken line embedded inside "videoPrompt" MUST match exactly${copyOnly ? '.' : '; and the shirt HEADLINE text must be identical in "headline", "imagePrompt" and "videoPrompt".'}`}`;
}

function buildVisualDirection(visual) {
    if (!visual || typeof visual !== 'object') return '';
    const clean = (v) => (typeof v === 'string' ? v.trim().slice(0, 300) : '');
    const lines = [];
    if (clean(visual.appearance)) lines.push(`- Person / appearance: ${clean(visual.appearance)}`);
    if (clean(visual.hair)) lines.push(`- Hair: ${clean(visual.hair)}`);
    if (clean(visual.age)) lines.push(`- Approximate age: ${clean(visual.age)}`);
    if (clean(visual.emotion)) lines.push(`- Primary emotion: ${clean(visual.emotion)}`);
    if (clean(visual.outfit)) lines.push(`- Outfit: ${clean(visual.outfit)}`);
    if (clean(visual.scene)) lines.push(`- EXACT scene / setting (this is the COMPLETE description of who & what is in frame): ${clean(visual.scene)}`);
    if (clean(visual.tone)) lines.push(`- Voice tone / delivery of the spoken line: ${clean(visual.tone)}`);
    if (clean(visual.platform)) lines.push(`- Target platform (keep native to it): ${clean(visual.platform)}`);
    if (clean(visual.visualNotes)) lines.push(`- Extra visual notes: ${clean(visual.visualNotes)}`);
    if (lines.length === 0) return '';
    return `

VISUAL DIRECTION (MANDATORY — MUST be followed exactly in EVERY creative):
${lines.join('\n')}

RULES FOR VISUAL DIRECTION:
1. EVERY item above MUST appear in BOTH the imagePrompt AND the videoPrompt — do NOT skip any.
2. Voice tone (e.g. "whispering") MUST be explicitly stated in the videoPrompt (e.g. "speaking in a hushed whisper, careful not to be heard").
3. Scene/background (e.g. "partner cheating in background") MUST appear in BOTH prompts.
4. Emotion MUST be described in BOTH prompts.
5. Fill any detail NOT specified yourself, keeping the authentic UGC selfie aesthetic.
6. If (AND ONLY IF) a background person/action is described (e.g. the partner cheating with someone else, a partner secretly texting, a partner asleep), depict it CLEARLY and RECOGNIZABLY — the background person(s) must be visible, well-lit enough to read the action, and in focus (do NOT hide them in darkness or heavy blur). The viewer must instantly understand what is happening behind the main subject. Keep the emotional main subject as the sharp foreground, but the background story must be unmistakable. Match the genders to the avatar: if the avatar is a woman her cheating partner is a man (with another woman); if the avatar is a man his cheating partner is a woman (with another man).
7. SCENE IS EXCLUSIVE — follow it EXACTLY, nothing more: the Scene/setting line above is the COMPLETE description of who and what is in the frame. If it does NOT mention another person (e.g. it says "alone in the bedroom", "alone in the car", "lying in bed unable to sleep"), then the subject is COMPLETELY ALONE — do NOT add a partner, spouse, or any other background person or cheating storyline on your own, EVEN THOUGH the product is about catching a cheating partner. Only include a background person when the scene explicitly describes one. Never invent people or actions the scene didn't ask for.
8. PHONE REALISM (critical): if anyone in the scene is holding a phone, it MUST be held NATURALLY with the screen facing the PERSON using it — NEVER rotate a phone so its screen faces the camera/viewer, and never describe "a photo of another person visible on the screen". A phone turned toward the camera looks fake and bugged. Convey what someone is doing on their phone ONLY through their expression, posture and sneaky behavior (grinning, hiding it, angling it away), not by making the screen readable to the viewer.
9. IMAGE-MODERATION SAFETY: image generators block explicit/intimate content. When showing infidelity in the background, convey it through SOCIAL, NON-EXPLICIT cues only — e.g. "an arm around another person", "sitting close and laughing with another person", "smiling at another person", "showing a photo of another person on the phone". NEVER use words like "intimate", "in bed with", "kissing", "making out", "sexual", "nude", "undressed", or any physical-intimacy wording in the prompts, or the image will be rejected. Keep it clearly a betrayal but fully clothed and non-physical.`;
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

    const lang = params.languageName || localeName(params.locale);
    const cta = typeof params.cta === 'string' ? params.cta.trim() : '';
    let ctaLine = '';
    if (cta === '__none__') {
        ctaLine = `\nCTA: do NOT include any call-to-action. Leave the "cta" field empty ("").`;
    } else if (cta) {
        ctaLine = `\nCTA: use this exact call-to-action as the on-screen "cta" for every creative (translate/localize it naturally to ${lang} if it isn't already, keep it short): "${cta}". In multi-segment creatives, reinforce it in the last segment.`;
    }

    const distinct = (params.count > 1)
        ? `\n\nDISTINCTNESS (critical): the ${params.count} creatives must be clearly DIFFERENT from each other — each "hook" must open with a different idea and different first words (no shared opening phrase), and use a different emotional entry point (fear, curiosity, anger, relief, doubt...). Do NOT produce near-duplicates or reworded versions of the same hook.`
        : '';

    // Force VISUAL variety across a batch on the axes the user did NOT pin — this is what stops
    // every creative from coming out with the same t-shirt in the same dim bedroom.
    const v = (params.visual && typeof params.visual === 'object') ? params.visual : {};
    const isSet = (k) => typeof v[k] === 'string' && v[k].trim() && v[k].trim() !== '__custom__';
    const samePerson = !!v.samePerson;
    const varyAxes = [];
    if (!isSet('outfit')) varyAxes.push('OUTFIT + COLOR (CRITICAL — no two creatives should have the same shirt): rotate BOTH the garment type AND the color. GARMENT TYPES: plain t-shirt, cropped t-shirt, oversized t-shirt, v-neck tee, hoodie (hood up sometimes), oversized worn sweater, tank top / spaghetti-strap, sleep/pajama top, bathrobe, cardigan, work blouse, sports bra / athletic top, off-shoulder top. COLORS: black, white, gray, navy blue, burgundy/wine, forest green, cream/beige, pastel pink, dusty rose, olive, mustard yellow, burnt orange, lavender. Each creative MUST specify a DIFFERENT color explicitly in the imagePrompt (e.g. "wearing a black oversized t-shirt", "wearing a cream-colored hoodie", "wearing a dusty rose tank top"). Do NOT default everyone to gray or black.');
    // Typography variation for printed shirt text
    varyAxes.push('SHIRT TEXT TYPOGRAPHY (when text is printed on clothing): vary the font style and text color across creatives. FONT STYLES: bold sans-serif block letters, distressed/vintage print, handwritten/script style, minimalist thin letters, college/varsity style, stencil/military style. TEXT COLORS (must contrast with shirt): white text on dark shirts, black text on light shirts, neon/bright colors (hot pink, electric blue, lime green) on neutral shirts, metallic/gold on dark shirts, red on black or white. Each creative should have a visually DISTINCT text treatment — NOT the same white block letters on every shirt.');
    if (!isSet('scene')) varyAxes.push('SETTING / BACKGROUND — rotate: bedroom at night, sitting in a car at night, kitchen late at night, in front of a bathroom mirror, on a couch in the dark, a home-office desk, a balcony at night, a hallway, lying in bed. Do NOT always use the same bedroom; change the room, the wall colour, the light source.');
    if (!isSet('hair') && !samePerson) varyAxes.push('HAIR — rotate: down and messy, messy bun, ponytail, wavy, straight, half-up, damp from a shower.');
    if (!isSet('appearance') && !samePerson) varyAxes.push('PERSON / ETHNICITY / AGE (CRITICAL — must be VISIBLY DIFFERENT people, not the same face): explicitly rotate through DISTINCT ethnicities and skin tones — e.g. Black/African-American, White/Caucasian, Latina/Hispanic, East Asian, South Asian, Middle Eastern, mixed-race. ALSO vary age (early 20s, late 20s, mid-30s, early 40s), face shape, and body type. Each creative MUST name a SPECIFIC ethnicity in the imagePrompt (e.g. "a Black woman in her late 20s", "a Latina woman in her early 30s", "a white woman with freckles in her mid-20s", "an Asian woman in her 30s"). Do NOT use vague terms like "diverse" or "various" — be EXPLICIT so the image generator produces truly different-looking people.');
    if (!isSet('emotion')) varyAxes.push('EMOTION — rotate to match each angle: crying, anxious, numb/empty, angry-hurt, relieved, determined, exhausted.');
    const variety = (params.count > 1 && varyAxes.length)
        ? `\n\nVISUAL VARIETY (critical — they must NOT look like the same clip re-shot): the user left these visual choices open, so DELIBERATELY give each of the ${params.count} creatives a DIFFERENT combination (no two alike) on these axes:\n- ${varyAxes.join('\n- ')}\nAlso vary framing & lighting (close-up vs mid-shot; warm lamp vs cool phone-screen glow vs daylight). When the outfit is NOT a printable shirt/top, put the HEADLINE as an on-screen overlay instead of printing it on the garment. Keep image and video of the SAME creative matching; only the pinned VISUAL DIRECTION items (if any) must stay identical across all creatives.`
        : '';

    // "Same person" series mode: lock the actor (face/hair/ethnicity/age) across the whole batch,
    // vary only outfit/scene/framing/emotion. Opposite of the default (which also varies the person).
    const sameBlock = (params.count > 1 && samePerson)
        ? `\n\nSAME-PERSON SERIES (critical): ALL ${params.count} creatives must feature the EXACT SAME individual — identical face, ${isSet('appearance') ? 'the appearance given in VISUAL DIRECTION' : 'ONE consistent ethnicity/age/face you choose ONCE'}, same hair colour & style${isSet('hair') ? ' (as given)' : ''}. Describe that same person with the SAME wording in EVERY imagePrompt and videoPrompt so the image model keeps the face consistent (this is a recurring character / ad series). Only the OUTFIT, SETTING/BACKGROUND, framing, lighting and emotion may change between creatives; the person must be recognisably the same actor in all of them.`
        : '';

    return `Offer / funnel context: ${offer}

Generate exactly ${params.count} creative(s). ${angle}${ctaLine}${distinct}${variety}${sameBlock}
${buildVisualDirection(params.visual)}

Remember: language = ${lang}, duration ~${params.duration}s, and return ONLY the JSON object.`;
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

function parseSegments(raw) {
    let arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (typeof raw === 'string') { try { arr = JSON.parse(raw) || []; } catch (_) { arr = []; } }
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    return (Array.isArray(arr) ? arr : [])
        .map((s) => ({
            label: str(s && s.label),
            spokenLine: str(s && s.spokenLine),
            voiceScript: str(s && s.voiceScript),
            imagePrompt: str(s && s.imagePrompt),
            videoPrompt: str(s && s.videoPrompt),
        }))
        .filter((s) => s.spokenLine && s.videoPrompt)
        .slice(0, 3);
}

const PROOF_TYPES = Object.keys(PROOF_SPECS);

/** Normalizes a proof-inset object (or null) coming from the model or the DB. */
function parseProofInset(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch (_) { return null; } }
    if (!o || typeof o !== 'object') return null;
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const type = PROOF_TYPES.includes(o.type) ? o.type : 'conversation';
    const content = str(o.content);
    if (!content) return null;
    return {
        type,
        label: str(o.label),
        content,
        editorNote: str(o.editorNote),
    };
}

/** Normalizes the Meta ad post text (caption above the video) coming from the model or the DB. */
function parseMetaAd(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch (_) { return null; } }
    if (!o || typeof o !== 'object') return null;
    const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const primaryText = str(o.primaryText, 700);
    const headline = str(o.headline, 60);
    const description = str(o.description, 120);
    if (!primaryText && !headline && !description) return null;
    return { primaryText, headline, description };
}

/** Normalizes the thumbnail / cover-frame suggestion coming from the model or the DB. */
function parseThumbnail(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch (_) { return null; } }
    if (!o || typeof o !== 'object') return null;
    const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const frame = str(o.frame, 300);
    const text = str(o.text, 80);
    if (!frame && !text) return null;
    return { frame, text };
}

/**
 * Normalizes the B-roll / cutaway suggestions (retention beats the editor can drop mid-video).
 * Shape: [{ at: "0:04", shot: "phone screen with a notification", why: "curiosity spike" }, ...]
 */
function parseBroll(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch (_) { return null; } }
    if (!Array.isArray(o)) return null;
    const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const items = o.map((it) => {
        if (!it || typeof it !== 'object') return null;
        const at = str(it.at, 12);
        const shot = str(it.shot, 240);
        const why = str(it.why, 160);
        if (!shot) return null;
        return { at, shot, why };
    }).filter(Boolean).slice(0, 4);
    return items.length ? items : null;
}

function sanitizeCreative(x) {
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const variants = Array.isArray(x.hookVariants)
        ? x.hookVariants.map(str).filter(Boolean).slice(0, 3)
        : [];
    const segments = parseSegments(x.segments);
    // For multi-segment creatives the base fields mirror segment 1 so the rest of
    // the pipeline (persistence, single-clip display) keeps working.
    const base = segments.length
        ? { spokenLine: str(x.spokenLine) || segments[0].spokenLine,
            voiceScript: str(x.voiceScript) || segments[0].voiceScript,
            imagePrompt: str(x.imagePrompt) || segments[0].imagePrompt,
            videoPrompt: str(x.videoPrompt) || segments[0].videoPrompt }
        : { spokenLine: str(x.spokenLine), voiceScript: str(x.voiceScript), imagePrompt: str(x.imagePrompt), videoPrompt: str(x.videoPrompt) };
    return {
        angle: str(x.angle),
        hook: str(x.hook),
        hookVariants: variants,
        headline: str(x.headline),
        spokenLine: base.spokenLine,
        voiceScript: base.voiceScript,
        cta: str(x.cta),
        overlay: str(x.overlay),
        proofInset: parseProofInset(x.proofInset),
        metaAd: parseMetaAd(x.metaAd),
        thumbnail: parseThumbnail(x.thumbnail),
        broll: parseBroll(x.broll),
        imagePrompt: base.imagePrompt,
        videoPrompt: base.videoPrompt,
        segments,
    };
}

/**
 * Calls Claude with the given system + user prompt and returns parsed creatives.
 * Returns { ok, creatives, usage } or { ok:false, status, error, detail }.
 */
// Wrapper: if the response gets truncated (parse_error while stop_reason=max_tokens),
// retry ONCE automatically with a larger token budget before surfacing the error.
async function callClaude(systemPrompt, userPrompt, maxTokens, opts) {
    const first = await callClaudeOnce(systemPrompt, userPrompt, maxTokens, opts);
    if (first.ok || !first.retryable) return first;
    const bumped = Math.min(30000, Math.round((parseInt(maxTokens, 10) || 4000) * 1.6));
    console.warn(`⚠️ AI response truncated — retrying once with ${bumped} tokens.`);
    const second = await callClaudeOnce(systemPrompt, userPrompt, bumped, opts);
    return second;
}

async function callClaudeOnce(systemPrompt, userPrompt, maxTokens, opts) {
    const rawMode = opts && opts.raw === true; // return parsed JSON as-is instead of creatives
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) return { ok: false, status: 503, error: 'ANTHROPIC_API_KEY not configured' };

    // Extended thinking: let the model reason deeply before writing (max intelligence).
    // Newer Claude models use adaptive thinking + output_config.effort (NOT {type:'enabled',budget_tokens}).
    const wantThinking = opts && opts.thinkingBudget ? Math.max(1024, parseInt(opts.thinkingBudget, 10) || 0) : 0;
    const max = Math.max(2000, Math.min(32000, parseInt(maxTokens, 10) || 4000));
    // effort is soft guidance for adaptive thinking depth (low|medium|high|xhigh|max on Opus 4.8).
    const effort = wantThinking >= 3000 ? 'high' : 'medium';

    const userContent = (opts && opts.userContent) ? opts.userContent : userPrompt;
    const baseBody = {
        model: MODEL,
        max_tokens: max,
        system: systemPrompt,
        messages: [{ role: 'user', content: userContent }],
    };
    const thinkingBody = wantThinking
        ? { ...baseBody, thinking: { type: 'adaptive' }, output_config: { effort } }
        : baseBody;

    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 220000);
    const doFetch = (bodyObj) => fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
        },
        body: JSON.stringify(bodyObj),
        signal: ctrl.signal,
    });
    try {
        let r = await doFetch(thinkingBody);
        // If this model rejects the thinking params, gracefully retry once without them.
        if (!r.ok && wantThinking) {
            const peek = await r.clone().text().catch(() => '');
            if (/thinking|output_config|effort/i.test(peek)) {
                r = await doFetch(baseBody);
            }
        }
        clearTimeout(tm);

        if (!r.ok) {
            const errText = await r.text().catch(() => '');
            let detail = errText.slice(0, 300);
            try {
                const parsedErr = JSON.parse(errText);
                if (parsedErr && parsedErr.error && parsedErr.error.message) detail = parsedErr.error.message;
            } catch (_) { /* keep raw */ }
            return { ok: false, status: 502, error: `anthropic_${r.status}`, detail };
        }

        const data = await r.json();
        const text = (data.content || [])
            .filter((c) => c && c.type === 'text')
            .map((c) => c.text || '')
            .join('\n')
            .trim();
        if (!text) return { ok: false, status: 502, error: 'empty_response' };

        const truncated = data.stop_reason === 'max_tokens';
        const usage = data.usage
            ? { inputTokens: data.usage.input_tokens || 0, outputTokens: data.usage.output_tokens || 0 }
            : null;

        if (opts && opts.skipParse) {
            return { ok: true, text, usage, truncated };
        }

        let parsed;
        try {
            parsed = extractJson(text);
        } catch (e) {
            return {
                ok: false,
                status: 502,
                error: 'parse_error',
                retryable: truncated,
                text,
                detail: truncated
                    ? 'A resposta da IA foi cortada por tamanho. Gere menos criativos por vez (ex: 1-3) ou use uma duração menor.'
                    : 'A IA não retornou um JSON válido. Tente gerar de novo.',
            };
        }

        if (rawMode) {
            return { ok: true, json: parsed, usage };
        }

        const list = Array.isArray(parsed.creatives) ? parsed.creatives : [];
        const creatives = list
            .filter((x) => x && typeof x === 'object')
            .map(sanitizeCreative)
            .filter((c) => c.spokenLine && c.videoPrompt);
        if (creatives.length === 0) return { ok: false, status: 502, error: 'empty_creatives' };

        return { ok: true, creatives, usage };
    } catch (err) {
        clearTimeout(tm);
        const msg = err && err.name === 'AbortError' ? 'timeout' : (err && err.message) || 'network_error';
        return { ok: false, status: 500, error: msg };
    }
}

/** Persists creatives, assigns each a unique code, returns the saved rows. */
async function persistCreatives(creatives, meta) {
    await ensureTable();
    const n = creatives.length || 1;
    const perIn = Math.round(((meta.usage && meta.usage.inputTokens) || 0) / n);
    const perOut = Math.round(((meta.usage && meta.usage.outputTokens) || 0) / n);
    const saved = [];
    for (const c of creatives) {
        const ins = await pool.query(
            `INSERT INTO ad_creatives
                (angle, hook, hook_variants, headline, spoken_line, voice_script, cta, overlay, image_prompt, video_prompt, segments,
                 locale, duration, offer, status, created_by, batch_label, base_id, input_tokens, output_tokens, format, gender, proof_inset, meta_ad, thumbnail, broll)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'new',$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
             RETURNING id, status, created_at`,
            [c.angle, c.hook, JSON.stringify(c.hookVariants || []), c.headline, c.spokenLine, c.voiceScript || '', c.cta,
             c.overlay || '', c.imagePrompt || '', c.videoPrompt, JSON.stringify(c.segments || []),
             meta.locale, meta.duration, meta.offer, meta.createdBy,
             meta.batchLabel || null, meta.baseId || null, perIn, perOut, meta.format || null, meta.gender || null,
             c.proofInset ? JSON.stringify(c.proofInset) : null, c.metaAd ? JSON.stringify(c.metaAd) : null,
             c.thumbnail ? JSON.stringify(c.thumbnail) : null, c.broll ? JSON.stringify(c.broll) : null]
        );
        const id = ins.rows[0].id;
        const code = makeCode(meta.tag || meta.locale, meta.duration, id);
        await pool.query(`UPDATE ad_creatives SET code = $1 WHERE id = $2`, [code, id]);
        saved.push({
            ...c,
            segments: c.segments || [],
            id,
            code,
            status: ins.rows[0].status,
            favorite: false,
            notes: '',
            productionStage: 'copy',
            assetImageUrl: '',
            assetVideoUrl: '',
            adSpend: 0,
            locale: meta.locale,
            duration: meta.duration,
            format: meta.format || '',
            gender: meta.gender || '',
            batchLabel: meta.batchLabel || '',
            baseId: meta.baseId || null,
            createdAt: ins.rows[0].created_at,
        });
    }
    return saved;
}

function rowToItem(r) {
    let variants = [];
    if (Array.isArray(r.hook_variants)) variants = r.hook_variants;
    else if (typeof r.hook_variants === 'string') { try { variants = JSON.parse(r.hook_variants) || []; } catch (_) {} }
    return {
        id: r.id,
        code: r.code || null,
        angle: r.angle,
        hook: r.hook,
        hookVariants: variants,
        headline: r.headline,
        spokenLine: r.spoken_line,
        voiceScript: r.voice_script || '',
        cta: r.cta,
        overlay: r.overlay || '',
        proofInset: parseProofInset(r.proof_inset),
        metaAd: parseMetaAd(r.meta_ad),
        thumbnail: parseThumbnail(r.thumbnail),
        broll: parseBroll(r.broll),
        imagePrompt: r.image_prompt || '',
        videoPrompt: r.video_prompt,
        segments: parseSegments(r.segments),
        locale: r.locale,
        duration: r.duration,
        format: r.format || '',
        gender: r.gender || '',
        offer: r.offer,
        status: r.status,
        notes: r.notes || '',
        favorite: !!r.favorite,
        batchLabel: r.batch_label || '',
        baseId: r.base_id || null,
        productionStage: r.production_stage || 'copy',
        assetImageUrl: r.asset_image_url || '',
        assetVideoUrl: r.asset_video_url || '',
        adSpend: r.ad_spend != null ? Number(r.ad_spend) : 0,
        createdBy: r.created_by,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
    };
}

const SELECT_COLS = `id, code, angle, hook, hook_variants, headline, spoken_line, voice_script, cta, overlay, proof_inset, meta_ad, thumbnail, broll, image_prompt, video_prompt, segments,
    locale, duration, offer, status, notes, favorite, batch_label, base_id, format, gender,
    production_stage, asset_image_url, asset_video_url, ad_spend,
    created_by, created_at, updated_at`;

// ─────────────────────────────────────── Generate
router.post('/generate', authenticateToken, requireAdmin, async (req, res) => {
    const body = req.body || {};
    const locale = String(body.locale || 'en');
    const duration = String(body.duration || '15');
    const count = Math.max(1, Math.min(15, parseInt(body.count, 10) || 3));
    const offer = typeof body.offer === 'string' ? body.offer : '';
    const angle = typeof body.angle === 'string' ? body.angle : '';
    const cta = typeof body.cta === 'string' ? body.cta.slice(0, 200) : '';
    const batchLabel = typeof body.batchLabel === 'string' ? body.batchLabel.slice(0, 120) : '';
    const visual = body.visual && typeof body.visual === 'object' ? body.visual : null;
    const shirtText = body.shirtText === 'off' ? 'off' : (body.shirtText === 'on' ? 'on' : 'auto');
    const customLanguage = typeof body.customLanguage === 'string' ? body.customLanguage : '';
    const copyOnly = body.copyOnly === true;
    const format = resolveFormat(body.format);
    const gender = body.gender === 'man' ? 'man' : body.gender === 'woman' ? 'woman' : 'auto';
    const workflow = body.workflow === 'direct' ? 'direct' : (body.workflow === 'native' ? 'native' : 'sync');
    const proofInset = (PROOF_TYPES.includes(body.proofInset) || body.proofInset === 'auto') ? body.proofInset : 'none';

    if (!customLanguage && !KNOWN_LANGS[locale]) return res.status(400).json({ error: 'invalid_locale' });
    if (!DURATIONS.includes(duration)) return res.status(400).json({ error: 'invalid_duration' });

    const { languageName, tag } = resolveLanguage(locale, customLanguage);
    const storeLocale = tag.toLowerCase().slice(0, 10);

    const result = await callClaude(
        buildSystemPrompt({ locale, duration, languageName, shirtText, copyOnly, format, gender, workflow, proofInset }),
        buildUserPrompt({ offer, locale, duration, angle, count, visual: copyOnly ? null : visual, languageName, cta }),
        budgetTokens(count, duration)
    );
    if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

    const createdBy = (req.user && (req.user.email || req.user.username)) || null;
    try {
        const saved = await persistCreatives(result.creatives, { locale: storeLocale, tag, duration, offer, batchLabel, createdBy, usage: result.usage, format, gender });
        return res.json({ success: true, creatives: saved, usage: result.usage, cost: costUsd(result.usage && result.usage.inputTokens, result.usage && result.usage.outputTokens), persisted: true });
    } catch (dbErr) {
        console.error('⚠️ Failed to persist creatives:', dbErr.message);
        return res.json({ success: true, creatives: result.creatives, usage: result.usage, persisted: false });
    }
});

// ─────────────────────────────────────── Variations of a winner
router.post('/variations/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const count = Math.max(1, Math.min(10, parseInt((req.body || {}).count, 10) || 3));

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const base = rowToItem(q.rows[0]);
        const locale = LOCALES.includes(base.locale) ? base.locale : 'en';
        const duration = DURATIONS.includes(base.duration) ? base.duration : '15';

        const visualRef = base.imagePrompt
            ? `\n\nKEEP THE SAME VISUAL LOOK as this reference (same type of person/appearance, outfit and scene) so the variations feel like the same campaign:\n${base.imagePrompt}`
            : '';
        const userPrompt = `Below is a WINNING creative that already performs well. Create exactly ${count} NEW variations that keep the SAME core angle, emotional beat and structure, but with fresh wording, different opening hooks and small creative twists. Do not just reword it — make each variation feel distinct while staying on the same winning idea.

WINNING CREATIVE:
- Angle: ${base.angle}
- Hook: ${base.hook}
- Spoken line: ${base.spokenLine}
- CTA: ${base.cta}${visualRef}

Language = ${localeName(locale)}, duration ~${duration}s. Return ONLY the JSON object.`;

        const result = await callClaude(buildSystemPrompt({ locale, duration, format: base.format, gender: base.gender }), userPrompt, budgetTokens(count, duration));
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const createdBy = (req.user && (req.user.email || req.user.username)) || null;
        const saved = await persistCreatives(result.creatives, {
            locale, duration, offer: base.offer,
            batchLabel: `Variações de ${base.code || ('#' + base.id)}`,
            baseId: base.id, createdBy, usage: result.usage, gender: base.gender, format: base.format,
        });
        return res.json({ success: true, creatives: saved, usage: result.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Translate to the other locales
router.post('/translate/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const base = rowToItem(q.rows[0]);
        const duration = DURATIONS.includes(base.duration) ? base.duration : '15';
        const targets = TRANSLATE_LOCALES.filter((l) => l !== base.locale);

        const createdBy = (req.user && (req.user.email || req.user.username)) || null;
        const allSaved = [];
        let usage = { inputTokens: 0, outputTokens: 0 };

        for (const target of targets) {
            const userPrompt = `Adapt (localize, do NOT translate literally) the following creative into ${localeName(target)}, keeping the same angle, emotional beat and structure, and following all the rules. Return exactly 1 creative.

SOURCE CREATIVE (${localeName(base.locale)}):
- Angle: ${base.angle}
- Hook: ${base.hook}
- Spoken line: ${base.spokenLine}
- CTA: ${base.cta}

Language = ${localeName(target)}, duration ~${duration}s. Return ONLY the JSON object.`;

            const result = await callClaude(buildSystemPrompt({ locale: target, duration, format: base.format, gender: base.gender }), userPrompt, budgetTokens(1, duration));
            if (!result.ok) continue; // skip a failing locale, keep the others
            if (result.usage) {
                usage.inputTokens += result.usage.inputTokens;
                usage.outputTokens += result.usage.outputTokens;
            }
            const saved = await persistCreatives(result.creatives.slice(0, 1), {
                locale: target, duration, offer: base.offer,
                batchLabel: `Tradução de ${base.code || ('#' + base.id)}`,
                baseId: base.id, createdBy, usage: result.usage, gender: base.gender, format: base.format,
            });
            allSaved.push(...saved);
        }

        if (allSaved.length === 0) return res.status(502).json({ error: 'translation_failed' });
        return res.json({ success: true, creatives: allSaved, usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Regenerate a single field
router.post('/regenerate/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const field = String((req.body || {}).field || '');
        const col = REGEN_FIELDS[field];
        if (!col) return res.status(400).json({ error: 'invalid_field' });

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const base = rowToItem(q.rows[0]);
        const locale = LOCALES.includes(base.locale) ? base.locale : 'en';
        const duration = DURATIONS.includes(base.duration) ? base.duration : '15';

        // Special handling: if regenerating imagePrompt but it's empty, we need to GENERATE it from scratch
        const isGeneratingMissingImage = field === 'imagePrompt' && !base.imagePrompt;
        
        const userPrompt = isGeneratingMissingImage 
            ? `Create an imagePrompt for this existing creative that has only copy (no image prompt was generated). The imagePrompt must match the creative's tone, angle, and content. Return the FULL creative in the standard JSON shape (a "creatives" array with exactly 1 object), with all fields preserved and a NEW "imagePrompt" that visualizes this creative.

EXISTING CREATIVE:
- angle: ${base.angle}
- hook: ${base.hook}
- headline: ${base.headline}
- spokenLine: ${base.spokenLine}
- cta: ${base.cta}
- videoPrompt: ${base.videoPrompt}

Language = ${localeName(locale)}, duration ~${duration}s. The imagePrompt must describe a person matching the creative's tone (emotional, curious, knowing) in a selfie/talking-head format. Include the headline "${base.headline}" printed on their shirt if appropriate. Return ONLY the JSON object.`
            : `Here is an EXISTING creative. Keep ALL fields exactly the same EXCEPT regenerate a fresh, clearly different "${field}". Return the FULL creative in the standard JSON shape (a "creatives" array with exactly 1 object), with all other fields unchanged and a NEW "${field}".

EXISTING CREATIVE:
- angle: ${base.angle}
- hook: ${base.hook}
- headline: ${base.headline}
- spokenLine: ${base.spokenLine}
- cta: ${base.cta}
- imagePrompt: ${base.imagePrompt}
- videoPrompt: ${base.videoPrompt}

Language = ${localeName(locale)}, duration ~${duration}s. Return ONLY the JSON object.`;

        const result = await callClaude(buildSystemPrompt({ locale, duration, format: base.format, gender: base.gender }), userPrompt, budgetTokens(1, duration));
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });
        const fresh = result.creatives[0] || {};
        const value = fresh[field];
        if (!value || typeof value !== 'string') return res.status(502).json({ error: 'empty_regeneration' });

        // When the spoken line changes, its voice script must follow (else the audio stays stale).
        let extraVoice = null;
        if (field === 'spokenLine' && typeof fresh.voiceScript === 'string' && fresh.voiceScript.trim()) {
            extraVoice = fresh.voiceScript.trim();
        }
        if (extraVoice) {
            await pool.query(
                `UPDATE ad_creatives SET ${col} = $1, voice_script = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
                [value, extraVoice, id]
            );
        } else {
            await pool.query(`UPDATE ad_creatives SET ${col} = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`, [value, id]);
        }
        return res.json({ success: true, field, value, voiceScript: extraVoice || undefined });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// Shared: generate scroll-stopping hooks scored 0-10, best-first. Uses extended thinking.
async function generateScoredHooks({ lang, contextBlock, count }) {
    const sys = `You are a senior direct-response copywriter for paid-social (Meta/TikTok) UGC ads in the "find out the truth about a partner's phone / suspected cheating" niche (product: ZapSpy — see a partner's phone activity without installing anything).
Write scroll-stopping first-line HOOKS (the very first thing the person says in the first 3 seconds) in ${lang}.
RULES: first person; emotional OR curiosity/anger/relief driven; NO emojis; max ~14 words; every hook must be clearly DIFFERENT from the others (different opening words AND different emotional entry point); no rewordings of the same idea; safe for ad moderation (no explicit/sexual wording, no direct 2nd-person accusation).
Think before writing: consider which psychological triggers stop the scroll fastest in this niche, then rank.
For EACH hook also return "score" = integer 0-10 = how likely it stops the scroll and drives clicks in THIS niche (be critical, use the FULL range, do not give everything 8-9), and "reason" = max 12 words explaining the score.
Return ONLY valid JSON, ranked best-first: {"hooks":[{"text":"...","score":8,"reason":"..."}]}`;

    const userPrompt = `${contextBlock}

Generate exactly ${count} fresh hooks. Return ONLY the JSON object.`;

    const result = await callClaude(sys, userPrompt, Math.min(5000, 1200 + count * 220), { raw: true, thinkingBudget: 3000 });
    if (!result.ok) return { ok: false, status: result.status, error: result.error, detail: result.detail };

    const rawHooks = (result.json && Array.isArray(result.json.hooks)) ? result.json.hooks : [];
    const hooks = rawHooks
        .map((h) => ({
            text: typeof h.text === 'string' ? h.text.trim() : '',
            score: Math.max(0, Math.min(10, Math.round(Number(h.score)) || 0)),
            reason: typeof h.reason === 'string' ? h.reason.trim().slice(0, 140) : '',
        }))
        .filter((h) => h.text)
        .sort((a, b) => b.score - a.score);
    if (!hooks.length) return { ok: false, status: 502, error: 'empty_hooks' };
    return { ok: true, hooks, usage: result.usage };
}

// ─────────────────────────────────────── Hook Lab: fresh scored hooks for a saved creative
router.post('/hooks/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const count = Math.max(3, Math.min(12, parseInt((req.body || {}).count, 10) || 6));

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const base = rowToItem(q.rows[0]);
        const lang = localeName(base.locale) || 'English';
        const contextBlock = `Creative context to base the hooks on:
- Angle/theme: ${base.angle || '(choose strong angles yourself)'}
- Current hook: ${base.hook || '(none)'}
- Offer: ${base.offer || 'ZapSpy — discover the truth about a partner\'s phone activity'}`;

        const r = await generateScoredHooks({ lang, contextBlock, count });
        if (!r.ok) return res.status(r.status || 500).json({ error: r.error, detail: r.detail });
        return res.json({ success: true, hooks: r.hooks, usage: r.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Hook Lab: hooks from an arbitrary copy text (e.g. a Copy Lab variation)
router.post('/hooks-text', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
        if (!reference || reference.length < 10) return res.status(400).json({ error: 'reference_required' });
        const count = Math.max(3, Math.min(12, parseInt(body.count, 10) || 6));
        const localeRaw = typeof body.locale === 'string' ? body.locale.trim() : 'auto';
        const lang = (!localeRaw || localeRaw === 'auto') ? 'the SAME language as the copy below' : localeName(localeRaw);
        const contextBlock = `Base the hooks on this ad copy (extract its strongest angles):
"""
${reference.slice(0, 3000)}
"""`;

        const r = await generateScoredHooks({ lang, contextBlock, count });
        if (!r.ok) return res.status(r.status || 500).json({ error: r.error, detail: r.detail });
        return res.json({ success: true, hooks: r.hooks, usage: r.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Meta Ads policy scan: simulate the automated ad review bot
router.post('/policy-scan', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text || text.length < 8) return res.status(400).json({ error: 'text_required' });

        const sys = `You ARE the automated ad-review system of Meta (Facebook/Instagram) Ads — the classifier + policy models that scan an ad's primary text/script BEFORE and after it goes live. Analyze the given ad copy for a UGC ad in the "find out the truth about a partner's phone / suspected cheating" niche (product: ZapSpy) and predict how the real Meta review would treat it.

Judge exactly like Meta's automated review does, checking these policy areas (the most relevant for this niche):
- "Personal Attributes" — asserting/implying you KNOW something about the individual viewer or their partner (e.g. "your partner is cheating", "your husband is hiding messages"). This is the #1 rejection cause in this niche.
- "Spyware / Unauthorized Surveillance" — promoting spying, hacking, secret tracking, accessing someone's phone/accounts without consent.
- "Sensational / Shocking Content" — fear-mongering, shocking or overly negative claims.
- "Deceptive / Unrealistic Outcomes" — guarantees, "instantly see everything", miracle claims.
- "Personal Health & Emotional Exploitation" — exploiting emotional distress.
- "Adult / Sexual Content".
- "Non-functional / Circumvention" — language implying evading platform rules.

Be realistic and calibrated: most aggressive cheating-niche copy is HIGH risk on Personal Attributes and Spyware. Reserve "low" for genuinely compliant, first-person, curiosity-framed copy.

Return ONLY valid JSON with this exact shape:
{
 "approvalChance": 0-100 (integer estimated chance of PASSING automated review as-is),
 "riskLevel": "low" | "medium" | "high" | "critical",
 "verdict": "one short sentence, human, like a review outcome",
 "policies": [ { "name": "Personal Attributes", "status": "pass"|"warn"|"fail", "note": "max 14 words" } ],
 "flags": [ { "phrase": "exact risky phrase from the copy", "policy": "which policy", "severity": "low"|"medium"|"high", "why": "max 16 words", "fix": "a compliant rewrite of that phrase" } ],
 "summary": "1-2 sentences overall assessment and the single biggest fix"
}
Include a "policies" entry for every area you checked (pass ones too). Keep flags to the real offenders (max 8).`;

        const userPrompt = `Ad copy to review:
"""
${text.slice(0, 4000)}
"""

Return ONLY the JSON object.`;

        const result = await callClaude(sys, userPrompt, 6000, { raw: true, thinkingBudget: 3500 });
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const json = result.json || {};
        const riskOk = { low: 'low', medium: 'medium', high: 'high', critical: 'critical' };
        const statusOk = { pass: 'pass', warn: 'warn', fail: 'fail' };
        const report = {
            approvalChance: Math.max(0, Math.min(100, Math.round(Number(json.approvalChance)) || 0)),
            riskLevel: riskOk[String(json.riskLevel || '').toLowerCase()] || 'medium',
            verdict: typeof json.verdict === 'string' ? json.verdict.trim().slice(0, 200) : '',
            summary: typeof json.summary === 'string' ? json.summary.trim().slice(0, 400) : '',
            policies: Array.isArray(json.policies)
                ? json.policies.filter((p) => p && typeof p === 'object').map((p) => ({
                    name: typeof p.name === 'string' ? p.name.trim().slice(0, 60) : '',
                    status: statusOk[String(p.status || '').toLowerCase()] || 'warn',
                    note: typeof p.note === 'string' ? p.note.trim().slice(0, 140) : '',
                })).filter((p) => p.name).slice(0, 10)
                : [],
            flags: Array.isArray(json.flags)
                ? json.flags.filter((f) => f && typeof f === 'object').map((f) => ({
                    phrase: typeof f.phrase === 'string' ? f.phrase.trim().slice(0, 200) : '',
                    policy: typeof f.policy === 'string' ? f.policy.trim().slice(0, 60) : '',
                    severity: riskOk[String(f.severity || '').toLowerCase()] || 'medium',
                    why: typeof f.why === 'string' ? f.why.trim().slice(0, 200) : '',
                    fix: typeof f.fix === 'string' ? f.fix.trim().slice(0, 300) : '',
                })).filter((f) => f.phrase).slice(0, 8)
                : [],
        };
        return res.json({ success: true, report, usage: result.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Banned-words list (for the instant client-side scan)
router.get('/banned-words', authenticateToken, requireAdmin, (req, res) => {
    res.json({ words: BANNED_WORDS });
});

// ─────────────────────────────────────── Predictive score of a full saved creative
router.post('/score/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const base = rowToItem(q.rows[0]);
        const lang = localeName(base.locale);

        const sys = `You are a ruthless senior paid-social creative strategist who has scaled UGC ads in the "find out the truth about a partner's phone / suspected cheating" niche (product: ZapSpy). Predict how a SINGLE video ad creative will perform on Meta/TikTok BEFORE spending money on it.
Judge the WRITTEN creative only (hook, spoken line, headline, CTA, on-screen overlay, and the ad post text). Base ad language: ${lang}.
Be brutally calibrated and use the FULL 0-10 range — most creatives are 4-7. Reserve 9-10 for genuinely scroll-stopping, high-retention, clear-offer creatives; give low scores to generic/confusing/weak-hook ones. Do NOT be generous.
Score these axes (0-10 each), then an OVERALL (weighted by your judgment, hook + retention matter most):
- hook = does the first line stop the scroll in 3s?
- retention = does the middle keep them watching (curiosity gap, story, no dead time)?
- clarity = is the offer/what-to-do clear without being spammy?
- cta = strength and placement of the call-to-action.
- emotion = authentic emotional pull vs generic AI feel.

Return ONLY valid JSON, ALL text fields written in Brazilian Portuguese (the operator reads Portuguese):
{
 "overall": 0-10 integer,
 "verdict": "one short punchy sentence",
 "predictedCtr": "baixo" | "médio" | "alto",
 "breakdown": [ { "name": "Gancho (3s)"|"Retenção"|"Clareza"|"CTA"|"Emoção", "score": 0-10, "note": "max 14 words" } ],
 "strengths": ["max 3 short bullets"],
 "improvements": ["max 4 short, ACTIONABLE bullets — concrete rewrites/changes"]
}`;

        const parts = [
            `Angle: ${base.angle}`,
            `Hook: ${base.hook}`,
            base.headline ? `Headline: ${base.headline}` : '',
            `Spoken line: ${base.spokenLine}`,
            base.cta ? `CTA: ${base.cta}` : '',
            base.overlay ? `On-screen overlay: ${base.overlay}` : '',
            base.metaAd && base.metaAd.primaryText ? `Meta post text: ${base.metaAd.primaryText}` : '',
        ].filter(Boolean);
        const userPrompt = `Creative to score (${lang}, ~${base.duration}s):
"""
${parts.join('\n').slice(0, 4000)}
"""

Return ONLY the JSON object.`;

        const result = await callClaude(sys, userPrompt, 4000, { raw: true, thinkingBudget: 3500 });
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const j = result.json || {};
        const clamp = (v) => Math.max(0, Math.min(10, Math.round(Number(v)) || 0));
        const ctrOk = { 'baixo': 'baixo', 'médio': 'médio', 'medio': 'médio', 'alto': 'alto' };
        const arr = (a, n) => (Array.isArray(a) ? a.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 180)).slice(0, n) : []);
        const score = {
            overall: clamp(j.overall),
            verdict: typeof j.verdict === 'string' ? j.verdict.trim().slice(0, 200) : '',
            predictedCtr: ctrOk[String(j.predictedCtr || '').toLowerCase()] || 'médio',
            breakdown: Array.isArray(j.breakdown)
                ? j.breakdown.filter((b) => b && typeof b === 'object').map((b) => ({
                    name: typeof b.name === 'string' ? b.name.trim().slice(0, 40) : '',
                    score: clamp(b.score),
                    note: typeof b.note === 'string' ? b.note.trim().slice(0, 160) : '',
                })).filter((b) => b.name).slice(0, 6)
                : [],
            strengths: arr(j.strengths, 3),
            improvements: arr(j.improvements, 4),
        };
        return res.json({ success: true, score, usage: result.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Improve a creative based on its own weaknesses (score loop)
router.post('/improve/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const base = rowToItem(q.rows[0]);
        const locale = LOCALES.includes(base.locale) ? base.locale : 'en';
        const duration = DURATIONS.includes(base.duration) ? base.duration : '15';

        const userPrompt = `Below is an EXISTING creative. FIRST, silently diagnose its weaknesses like a ruthless performance strategist (scroll-stopping power of the hook, retention through the middle, offer clarity, CTA strength, authentic emotion vs generic AI feel, Meta moderation risk). THEN produce exactly 1 IMPROVED creative that KEEPS the winning core (same angle, same offer, same format, same language) but FIXES those weaknesses — sharper hook, tighter/continuous spoken line, stronger emotional pull, cleaner CTA, safer wording where risky. Do NOT drift to a different idea; make the SAME creative clearly better.

EXISTING CREATIVE:
- Angle: ${base.angle}
- Hook: ${base.hook}
- Headline: ${base.headline}
- Spoken line: ${base.spokenLine}
- CTA: ${base.cta}
${base.overlay ? `- Overlay: ${base.overlay}` : ''}

Language = ${localeName(locale)}, duration ~${duration}s. Return ONLY the JSON object (a "creatives" array with exactly 1 improved creative).`;

        const result = await callClaude(
            buildSystemPrompt({ locale, duration, format: base.format, gender: base.gender }),
            userPrompt,
            budgetTokens(1, duration),
            { thinkingBudget: 4000 }
        );
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const createdBy = (req.user && (req.user.email || req.user.username)) || null;
        const saved = await persistCreatives(result.creatives.slice(0, 1), {
            locale, duration, offer: base.offer,
            batchLabel: `Melhoria de ${base.code || ('#' + base.id)}`,
            baseId: base.id, createdBy, usage: result.usage, gender: base.gender, format: base.format,
        });
        return res.json({ success: true, creatives: saved, usage: result.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Copy Lab: improve only the critical/risky points, keep the rest
router.post('/copy-fix', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const copy = typeof body.copy === 'string' ? body.copy.trim() : '';
        if (!copy || copy.length < 15) return res.status(400).json({ error: 'copy_required' });
        const localeRaw = typeof body.locale === 'string' ? body.locale.trim() : 'auto';
        const langInstruction = (!localeRaw || localeRaw === 'auto')
            ? 'Keep the SAME language as the copy.'
            : `Write in ${localeName(localeRaw)}.`;
        const riskTargetRaw = String(body.riskTarget || 'low').toLowerCase();
        const riskTarget = ['keep_punch', 'low', 'min'].includes(riskTargetRaw) ? riskTargetRaw : 'low';
        const riskLine = {
            keep_punch: 'Target ad-policy risk: you MAY keep "medium" risk if it preserves the punch.',
            low: 'Target ad-policy risk: aim for "low".',
            min: 'Target ad-policy risk: minimize as much as possible.',
        }[riskTarget];
        // Optional: risky phrases the user already identified (from a policy scan).
        const providedFlags = Array.isArray(body.flags)
            ? body.flags.filter((f) => f && typeof f.phrase === 'string').map((f) => `- "${String(f.phrase).slice(0, 160)}"${f.fix ? ` → suggested: "${String(f.fix).slice(0, 200)}"` : ''}`).slice(0, 10).join('\n')
            : '';

        const sys = `You are an elite direct-response copywriter AND Meta/TikTok ad-policy compliance expert for the "find out the truth about a partner's phone / suspected cheating" niche (product: ZapSpy).

Your task: take ONE ad copy and IMPROVE ONLY its critical/risky points — the phrases that get it blocked — while PRESERVING its meaning, persuasion, emotional pull and conversion power. This is surgical editing, NOT a rewrite.

RULES:
- Keep the SAME structure, story, tone, length and 90%+ of the exact wording.
- Change ONLY the specific words/phrases that create ad-policy risk (2nd-person accusation, spy/hack/track/surveillance, promising covert access to someone's private phone data, guaranteed outcomes). Rephrase them so they keep the SAME emotional meaning but are policy-safe (first-person, curiosity, "find out the truth / get clarity / stop wondering").
- Do NOT weaken the hook or remove persuasion — find safer wording that hits just as hard.
- ${riskLine}
${langInstruction}

Return ONLY valid JSON:
{"copy":"the improved full copy","risk":"low|medium|high","edits":[{"from":"original risky phrase","to":"safer replacement","why":"max 12 words"}],"note":"1 sentence on what changed overall"}`;

        const userPrompt = `Copy to improve (fix only the critical points):
"""
${copy.slice(0, 4000)}
"""
${providedFlags ? `\nKnown risky phrases to fix first:\n${providedFlags}` : ''}

Return ONLY the JSON object.`;

        const result = await callClaude(sys, userPrompt, 6000, { raw: true, thinkingBudget: 4000 });
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const json = result.json || {};
        const riskOk = { low: 'low', medium: 'medium', high: 'high' };
        const improved = {
            copy: typeof json.copy === 'string' ? json.copy.trim() : '',
            risk: riskOk[String(json.risk || '').toLowerCase()] || 'medium',
            note: typeof json.note === 'string' ? json.note.trim().slice(0, 300) : '',
            edits: Array.isArray(json.edits)
                ? json.edits.filter((e) => e && typeof e === 'object').map((e) => ({
                    from: typeof e.from === 'string' ? e.from.trim().slice(0, 200) : '',
                    to: typeof e.to === 'string' ? e.to.trim().slice(0, 200) : '',
                    why: typeof e.why === 'string' ? e.why.trim().slice(0, 140) : '',
                })).filter((e) => e.from || e.to).slice(0, 12)
                : [],
        };
        if (!improved.copy) return res.status(502).json({ error: 'empty_result' });
        return res.json({ success: true, improved, usage: result.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Copy Lab history: save / list / favorite / delete
router.post('/copy-save', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureCopyLabTable();
        const b = req.body || {};
        const copy = typeof b.copy === 'string' ? b.copy.trim() : '';
        if (!copy) return res.status(400).json({ error: 'copy_required' });
        const clampPct = Math.max(0, Math.min(100, Math.round(Number(b.conversionRetention)) || 0));
        const riskOk = { low: 'low', medium: 'medium', high: 'high' };
        const q = await pool.query(
            `INSERT INTO copy_lab_items (copy, framework, hook_line, angle, changes, risk, conversion_retention, mode, fidelity, locale, label, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, created_at`,
            [
                copy.slice(0, 8000),
                (b.framework || '').toString().slice(0, 80),
                (b.hookLine || '').toString().slice(0, 500),
                (b.angle || '').toString().slice(0, 160),
                (b.changes || '').toString().slice(0, 500),
                riskOk[String(b.risk || '').toLowerCase()] || null,
                clampPct,
                (b.mode || '').toString().slice(0, 20),
                (b.fidelity || '').toString().slice(0, 20),
                (b.locale || '').toString().slice(0, 20),
                (b.label || '').toString().slice(0, 160),
                (req.user && (req.user.email || req.user.username || req.user.id)) ? String(req.user.email || req.user.username || req.user.id).slice(0, 255) : null,
            ]
        );
        return res.json({ success: true, id: q.rows[0].id, createdAt: q.rows[0].created_at });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

router.get('/copy-history', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureCopyLabTable();
        const favOnly = String(req.query.favorite || '') === '1';
        const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
        const params = [];
        const where = [];
        if (favOnly) where.push('favorite = true');
        if (search) { params.push(`%${search}%`); where.push(`(copy ILIKE $${params.length} OR angle ILIKE $${params.length} OR label ILIKE $${params.length})`); }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const q = await pool.query(
            `SELECT id, copy, framework, hook_line, angle, changes, risk, conversion_retention, mode, fidelity, locale, label, favorite, created_at
             FROM copy_lab_items ${whereSql} ORDER BY created_at DESC LIMIT 300`,
            params
        );
        const items = q.rows.map((r) => ({
            id: r.id,
            copy: r.copy,
            framework: r.framework || '',
            hookLine: r.hook_line || '',
            angle: r.angle || '',
            changes: r.changes || '',
            risk: r.risk || '',
            conversionRetention: r.conversion_retention || 0,
            mode: r.mode || '',
            fidelity: r.fidelity || '',
            locale: r.locale || '',
            label: r.label || '',
            favorite: !!r.favorite,
            createdAt: r.created_at,
        }));
        const favCount = items.filter((i) => i.favorite).length;
        return res.json({ success: true, items, total: items.length, favorites: favCount });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

router.post('/copy-favorite/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureCopyLabTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const q = await pool.query(
            `UPDATE copy_lab_items SET favorite = NOT favorite WHERE id = $1 RETURNING favorite`,
            [id]
        );
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        return res.json({ success: true, favorite: q.rows[0].favorite });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

router.delete('/copy-history/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureCopyLabTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const q = await pool.query(`DELETE FROM copy_lab_items WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── Copy Lab: variations of a reference copy (text only)
router.post('/copy', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
        const fromScratch = reference.length < 15; // no model copy → create originals
        const count = Math.max(2, Math.min(8, parseInt(body.count, 10) || 4));
        const goal = typeof body.goal === 'string' ? body.goal.trim().slice(0, 400) : '';
        const offer = typeof body.offer === 'string' ? body.offer.trim().slice(0, 800) : '';
        const angle = typeof body.angle === 'string' ? body.angle.trim().slice(0, 200) : '';
        const localeRaw = typeof body.locale === 'string' ? body.locale.trim() : 'auto';
        const fidelityRaw = String(body.fidelity || 'balanced').toLowerCase();
        const fidelity = ['faithful', 'balanced', 'rewrite'].includes(fidelityRaw) ? fidelityRaw : 'balanced';
        const riskTargetRaw = String(body.riskTarget || 'low').toLowerCase();
        const riskTarget = ['keep_punch', 'low', 'min'].includes(riskTargetRaw) ? riskTargetRaw : 'low';
        const riskInstruction = {
            keep_punch: 'RISK TARGET: KEEP THE PUNCH — you MAY accept "medium" policy risk if lowering it further would weaken conversion. Prioritize selling power over absolute safety.',
            low: 'RISK TARGET: aim for "low" policy risk while keeping as much conversion as possible.',
            min: 'RISK TARGET: MINIMIZE policy risk as much as possible (safest possible phrasing), even at some cost to punch.',
        }[riskTarget];
        const langInstruction = (!localeRaw || localeRaw === 'auto')
            ? (fromScratch ? 'Write every variation in English (unless the brief clearly implies another language).' : 'Write every variation in the SAME language as the reference copy.')
            : `Write every variation in ${localeName(localeRaw)}.`;

        const commonRules = `RULES for every copy:
- First-person / relatable confession framing, NOT 2nd-person accusation ("I felt something was off" not "your partner is lying to you").
- Drive curiosity, doubt, relief, self-empowerment — not fear-mongering or direct personal claims.
- Replace "spy/hack/track/catch" wording with "find out the truth", "see what's really going on", "stop wondering", "get clarity".
- No guaranteed outcomes, no illegal-surveillance implication, no shaming of protected groups.
- Natural, spoken, human — ready for an editor to record as UGC.

${riskInstruction}
${langInstruction}

For EACH variation return:
- "copy": the full ready-to-use script text.
- "framework": the DR framework used (short label).
- "hookLine": the single strongest first line to test from this copy.
- "angle": max 8 words on what makes it different.
- "changes": max 18 words${fromScratch ? ' on the persuasion move it leans on' : ' on the EXACT edits/phrase swaps made vs the original'}.
- "risk": "low" | "medium" | "high" — honest estimate of ad-policy risk.
- "conversionRetention": integer 0-100 — ${fromScratch ? 'your honest estimate of this copy\'s conversion strength' : 'how much of the original\'s converting power this keeps'} (be critical, use the full range).`;

        const diversityRule = `- Each variation MUST use a DIFFERENT proven DR framework (e.g. PAS, AIDA, Before-After-Bridge, Open Loop / curiosity gap, Story/confession, Social proof, Problem-agitate, Contrarian/pattern-interrupt). Never repeat a framework. Each clearly distinct in opening AND emotional entry point.`;

        const fidelityBlock = {
            faithful: `FIDELITY: FAITHFUL — stay as close as possible to the original.
- Keep the reference copy ALMOST VERBATIM: same structure, same story beats and order, same length, same tone and the same wording everywhere it is safe.
- Edit ONLY the exact words/phrases that trip the policy blocks (the riskFlags). Leave everything else untouched.
- The ${count} variations differ from EACH OTHER only by trying DIFFERENT safe replacements for those risky spots — they must read like near-duplicates of the original with surgical swaps, NOT like new copies.
- Do NOT change the framework, do NOT rewrite, do NOT add/remove sentences beyond the minimal risky ones. It is acceptable to keep "medium" risk if a safer phrasing would kill the punch.
- For "framework" return "Fiel ao original (edição cirúrgica)". conversionRetention should be HIGH (you kept almost everything).`,
            balanced: `FIDELITY: BALANCED — recognizably the SAME copy, just safer.
- Preserve the reference's core structure, main beats, voice and its most memorable lines. It must still read as the SAME copy, only cleaned up.
- Soften/replace the risky parts and lightly tighten for flow — do NOT switch to a brand-new framework and do NOT invent a different story.
- The variations explore slightly different SAFE phrasings and openings while staying clearly close to the original.`,
            rewrite: `FIDELITY: REWRITE — free re-engineering for maximum durability.
${diversityRule}`,
        }[fidelity];

        let sys;
        let userPrompt;
        if (fromScratch) {
            sys = `You are an elite direct-response strategist and UGC ad copywriter AND a Meta/TikTok ad-policy compliance expert for the "find out the truth about a partner's phone / suspected cheating" niche (product: ZapSpy — see a partner's phone activity without installing anything).

Create ${count} ORIGINAL, high-converting ad copies (UGC scripts) from scratch for this niche, each strong enough to be a champion, but written to LAST in the ad account (low policy risk). Think hard about the strongest emotional angles before writing.

${diversityRule}

${commonRules}

Return ONLY valid JSON with this exact shape (no diagnosis needed):
{"copies":[{"copy":"...","framework":"...","hookLine":"...","angle":"...","changes":"...","risk":"low","conversionRetention":85}]}`;

            userPrompt = `Brief for the original copies:
- Offer / product context: ${offer || 'ZapSpy — discover the truth about a partner\'s phone activity without installing anything or touching their phone.'}
- Angle/theme: ${angle || '(choose strong, varied angles yourself)'}
${goal ? `- Extra objective from the user: ${goal}` : ''}

Generate exactly ${count} original variations. Return ONLY the JSON object.`;
        } else {
            sys = `You are an elite direct-response strategist, a UGC ad copywriter, AND a Meta/TikTok ad-policy compliance expert for the "find out the truth about a partner's phone / suspected cheating" niche (product: ZapSpy — see a partner's phone activity without installing anything).

The user pastes a CHAMPION copy that converts extremely well but is TOO AGGRESSIVE: it trips ad-policy classifiers and gets ads/accounts blocked, so it burns out fast. Your mission is to REVERSE-ENGINEER it and produce variations that keep the selling power but reduce blocks — following the FIDELITY level below EXACTLY.

WORK IN TWO STAGES (think hard before writing):

STAGE 1 — DIAGNOSIS of the reference copy:
- conversionDna: the 3-6 specific persuasion mechanisms that make it convert (e.g. open loop, pattern interrupt, specific relatable detail, emotional spike, implied social proof, urgency). Be concrete, tie each to the actual copy.
- riskFlags: the exact phrases/moves that cause the blocks, each with why it's risky and a severity (low/medium/high). Focus on: direct 2nd-person accusation ("your partner is cheating"), personal-attribute targeting, "spy/hack/track secretly/catch the cheater", guaranteed outcomes, implying illegal surveillance, fear-mongering.
- verdict: one sharp sentence on the core tension (why it sells AND why it dies).

STAGE 2 — Produce ${count} variations that KEEP the conversionDna but DEFUSE the riskFlags, respecting the fidelity level.

${fidelityBlock}

${commonRules}

Return ONLY valid JSON with this exact shape:
{"diagnosis":{"conversionDna":["..."],"riskFlags":[{"phrase":"...","why":"...","severity":"high"}],"verdict":"..."},"copies":[{"copy":"...","framework":"...","hookLine":"...","angle":"...","changes":"...","risk":"low","conversionRetention":85}]}`;

            userPrompt = `REFERENCE (champion) copy:
"""
${reference.slice(0, 4000)}
"""

${goal ? `Extra objective from the user: ${goal}` : 'Objective: reduce ad-policy blocks while keeping conversion.'}
Fidelity level requested: ${fidelity.toUpperCase()}.

Diagnose it, then generate exactly ${count} variations following the ${fidelity.toUpperCase()} fidelity rules. Return ONLY the JSON object.`;
        }

        const result = await callClaude(sys, userPrompt, Math.min(12000, 2200 + count * 800), { raw: true, thinkingBudget: 6000 });
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const json = result.json || {};
        const rawCopies = Array.isArray(json.copies) ? json.copies : [];
        const riskOk = { low: 'low', medium: 'medium', high: 'high' };
        const clampPct = (n) => Math.max(0, Math.min(100, Math.round(Number(n)) || 0));
        const copies = rawCopies
            .map((c) => ({
                copy: typeof c.copy === 'string' ? c.copy.trim() : '',
                framework: typeof c.framework === 'string' ? c.framework.trim().slice(0, 60) : '',
                hookLine: typeof c.hookLine === 'string' ? c.hookLine.trim().slice(0, 200) : '',
                angle: typeof c.angle === 'string' ? c.angle.trim().slice(0, 120) : '',
                changes: typeof c.changes === 'string' ? c.changes.trim().slice(0, 220) : '',
                risk: riskOk[String(c.risk || '').toLowerCase()] || 'medium',
                conversionRetention: clampPct(c.conversionRetention),
            }))
            .filter((c) => c.copy);
        if (!copies.length) return res.status(502).json({ error: 'empty_copies' });

        let diagnosis = null;
        if (!fromScratch) {
            const rawDiag = json.diagnosis || {};
            diagnosis = {
                conversionDna: Array.isArray(rawDiag.conversionDna)
                    ? rawDiag.conversionDna.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 200)).slice(0, 8)
                    : [],
                riskFlags: Array.isArray(rawDiag.riskFlags)
                    ? rawDiag.riskFlags.filter((f) => f && typeof f === 'object').map((f) => ({
                        phrase: typeof f.phrase === 'string' ? f.phrase.trim().slice(0, 160) : '',
                        why: typeof f.why === 'string' ? f.why.trim().slice(0, 200) : '',
                        severity: riskOk[String(f.severity || '').toLowerCase()] || 'medium',
                    })).filter((f) => f.phrase).slice(0, 8)
                    : [],
                verdict: typeof rawDiag.verdict === 'string' ? rawDiag.verdict.trim().slice(0, 300) : '',
            };
        }

        return res.json({ success: true, mode: fromScratch ? 'scratch' : 'reengineer', diagnosis, copies, usage: result.usage });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

const PROMPT_LAB_MIMES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'image/gif': 1 };
const PROMPT_LAB_MAX_BYTES = 5 * 1024 * 1024; // Claude vision hard cap per image

function decodePromptLabImage(body) {
    let mime = String((body && body.mime) || '').toLowerCase().split(';')[0].trim();
    let b64 = typeof (body && body.image) === 'string' ? body.image.trim() : '';
    const dataUrl = b64.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
    if (dataUrl) {
        if (!mime) mime = dataUrl[1].toLowerCase();
        b64 = dataUrl[2];
    }
    b64 = b64.replace(/\s/g, '');
    if (!PROMPT_LAB_MIMES[mime] || !b64 || b64.length < 80) {
        return { error: 'Envie uma imagem JPEG, PNG ou WebP.' };
    }
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    const bytes = Math.floor(b64.length * 3 / 4) - pad;
    if (bytes < 800 || bytes > PROMPT_LAB_MAX_BYTES) {
        return { error: bytes > PROMPT_LAB_MAX_BYTES ? 'Imagem grande demais (máx. 5 MB). Comprima e tente de novo.' : 'Imagem inválida ou vazia.' };
    }
    return { mime, data: b64 };
}

function promptLabStr(v, n) {
    return typeof v === 'string' ? v.trim().slice(0, n) : '';
}

function normalizePromptLab(json) {
    const rawBrief = json.brief && typeof json.brief === 'object' ? json.brief : {};
    const brief = {
        layout: promptLabStr(rawBrief.layout, 400),
        hook: promptLabStr(rawBrief.hook, 220),
        palette: promptLabStr(rawBrief.palette, 220),
        cta: promptLabStr(rawBrief.cta, 180),
        visualDna: Array.isArray(rawBrief.visualDna)
            ? rawBrief.visualDna.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 160)).filter(Boolean).slice(0, 8)
            : [],
    };
    const clonePrompt = promptLabStr(json.clonePrompt, 8000);
    const variations = (Array.isArray(json.variations) ? json.variations : [])
        .map((v) => ({
            label: promptLabStr(v && v.label, 80),
            angle: promptLabStr(v && v.angle, 140),
            prompt: promptLabStr(v && v.prompt, 8000),
        }))
        .filter((v) => v.prompt)
        .slice(0, 6);
    if (!clonePrompt && !variations.length) return null;
    return { brief, clonePrompt, variations };
}

function splitPromptLabBlocks(text) {
    const chunks = String(text || '').split(/^===\s*/m).map((c) => c.trim()).filter(Boolean);
    const out = { brief: {}, clonePrompt: '', variations: [] };
    for (const chunk of chunks) {
        const nl = chunk.indexOf('\n');
        const head = (nl === -1 ? chunk : chunk.slice(0, nl)).trim().replace(/=+$/, '').trim().toUpperCase();
        const body = (nl === -1 ? '' : chunk.slice(nl + 1)).trim();
        if (!body) continue;
        if (head === 'CLONE' || head === 'CLONE_PROMPT') {
            out.clonePrompt = body;
        } else if (head.startsWith('VAR')) {
            const lines = body.split('\n');
            const first = (lines[0] || '').trim();
            let label = '';
            let angle = '';
            let prompt = body;
            if (first.includes('|') && first.length < 180) {
                const parts = first.split('|').map((s) => s.trim());
                label = parts[0] || '';
                angle = parts[1] || '';
                prompt = lines.slice(1).join('\n').trim();
            }
            if (prompt) out.variations.push({ label, angle, prompt });
        } else if (head === 'BRIEF') {
            body.split('\n').forEach((line) => {
                const i = line.indexOf('|');
                if (i < 1) return;
                const k = line.slice(0, i).trim().toLowerCase();
                const v = line.slice(i + 1).trim();
                if (k === 'layout') out.brief.layout = v;
                else if (k === 'hook') out.brief.hook = v;
                else if (k === 'palette') out.brief.palette = v;
                else if (k === 'cta') out.brief.cta = v;
                else if (k === 'dna') out.brief.visualDna = v.split(';').map((s) => s.trim()).filter(Boolean);
            });
        }
    }
    return out;
}

function parsePromptLabOutput(text) {
    let raw = String(text || '').trim();
    if (!raw) return null;
    const fenced = raw.match(/```(?:\w+)?\s*([\s\S]*?)```/);
    if (fenced) raw = fenced[1].trim();
    if (/i('m| am) (not |unable|sorry)|can('t|not) (help|assist)|refuse/i.test(raw.slice(0, 400)) && raw.length < 1200) {
        return { refused: true };
    }
    try {
        const json = extractJson(raw);
        const n = normalizePromptLab(json);
        if (n) return n;
    } catch (_) { /* fall through to blocks */ }
    const blocks = splitPromptLabBlocks(raw);
    return normalizePromptLab(blocks);
}

// ─────────────────────────────────────── Prompt Lab: image → Higgsfield GPT prompts
router.post('/prompt-from-image', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const body = req.body || {};
        const img = decodePromptLabImage(body);
        if (img.error) return res.status(400).json({ error: 'bad_image', detail: img.error });

        const count = Math.max(2, Math.min(6, parseInt(body.count, 10) || 4));
        const fidelityRaw = String(body.fidelity || 'balanced').toLowerCase();
        const fidelity = ['clone', 'balanced', 'rewrite'].includes(fidelityRaw) ? fidelityRaw : 'balanced';
        const localeRaw = typeof body.locale === 'string' ? body.locale.trim() : 'keep';
        const offer = typeof body.offer === 'string' ? body.offer.trim().slice(0, 800) : '';
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 400) : '';

        const langInstruction = (!localeRaw || localeRaw === 'keep')
            ? `ON-SCREEN LANGUAGE (critical): the uploaded ad's copy is the source of truth.
- Detect the language of the HOOKS, CTA and UI labels IN THE IMAGE (not the language of this chat, not the offer brief).
- EVERY prompt (clone AND all variations) must quote on-screen text in THAT SAME language.
- If the source ad is English, ALL variation hooks/CTAs/alert cards MUST stay English. Do NOT translate to Portuguese/Spanish/etc.
- The product brief below may be in another language — ignore that for on-screen copy. It is context only.
- Handles, fake usernames and UI chrome stay fictional.`
            : `ON-SCREEN LANGUAGE: rewrite ALL quoted on-screen text (hooks, CTAs, UI labels, proof cards) in ${localeName(localeRaw)} — in the clone AND every variation. The English prompt body stays English. Handles/usernames stay fictional.`;

        const fidelityBlock = {
            clone: `FIDELITY: CLONE — reverse-engineer the uploaded ad as closely as possible.
- "clonePrompt" must be able to recreate the SAME layout, palette, type hierarchy, UI mock, glow, grain and composition.
- Variations may ONLY swap the hook line, the proof-card contents and small CTA wording. Do NOT change layout, color system, or visual metaphor.`,
            balanced: `FIDELITY: BALANCED — keep the visual DNA, explore distinct compositions.
- Preserve: color system, glow/grain, typography energy, "leaked evidence / secret dashboard" language, 9:16 story format, CTA placement.
- Each variation MUST change at least two of: layout (card vs phone mock vs split vs stacked cards), the proof being shown, the hook, the visual metaphor.
- Still look like they belong to the SAME ad account / same designer.`,
            rewrite: `FIDELITY: REWRITE — same niche and conversion job, more original frames.
- Keep the dark neon "secret proof" aesthetic family so it still converts in this niche.
- Invent NEW compositions (not copies of the upload). Do not clone the exact card/phone/split of the source.`,
        }[fidelity];

        const sys = `You are an elite paid-social art director. Reverse-engineer a static 9:16 ad graphic into paste-ready IMAGE prompts for Higgsfield Image GPT (Soul / Nano Banana / Flux).

This is GRAPHIC DESIGN work: posters, UI mockups, split layouts, phone mockups, neon glow, bold hooks. NOT a talking-head selfie. NOT instructions to access anyone's account.

HIGGSFIELD PROMPT RULES (every prompt):
- English prompt body (instructions to the image model). Quoted on-screen copy follows ON-SCREEN LANGUAGE below — same language in clone AND every variation.
- Start: "Vertical 9:16 Instagram Story ad, 1080x1920, graphic design poster, not a talking-head photo."
- Describe composition top→bottom. Quote every on-screen text in double quotes with placement.
- Name colors, glow, grain, tape, bezel. Describe UI as a fictional social-analytics dashboard (camera-outline icon, not a trademark lockup).
- End: "No watermarks, crisp readable text, high-end dark neon ad."
- Each prompt: 120–180 words. Dense, not a novel. No markdown bullets inside the prompt.

${fidelityBlock}

${langInstruction}

Return EXACTLY this block format (no JSON, no markdown fences):

===BRIEF===
layout | 1-2 sentences
hook | the main on-screen hook
palette | 3-6 colors
dna | trait 1; trait 2; trait 3; trait 4
cta | CTA you read
===CLONE===
<clone prompt>
===VAR 1===
<label> | <what changed>
<variation prompt>
===VAR 2===
<label> | <what changed>
<variation prompt>

You MUST output ===CLONE=== plus exactly ${count} ===VAR n=== blocks.`;

        const userPrompt = `Analyze the uploaded ad graphic and write the clone prompt + ${count} variation prompts.

Offer / product context (do NOT copy this language onto the ad unless ON-SCREEN LANGUAGE says so): ${offer || 'ZapSpy — see a partner\'s phone / Instagram activity without installing anything on their device.'}
${note ? `Extra direction from the user: ${note}` : ''}
Fidelity: ${fidelity.toUpperCase()}.
On-screen language mode: ${(!localeRaw || localeRaw === 'keep') ? 'KEEP SOURCE IMAGE LANGUAGE on clone + every variation' : localeName(localeRaw)}.

Use the ===BRIEF=== / ===CLONE=== / ===VAR n=== format. No JSON.`;

        const claudeOpts = {
            skipParse: true,
            userContent: [
                { type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } },
                { type: 'text', text: userPrompt },
            ],
        };
        let result = await callClaudeOnce(sys, userPrompt, 16000, claudeOpts);
        if (result.ok && result.truncated) {
            console.warn('⚠️ Prompt Lab truncated — retrying with 24000 tokens.');
            const retry = await callClaudeOnce(sys, userPrompt, 24000, claudeOpts);
            if (retry.ok) result = retry;
        }
        if (!result.ok) return res.status(result.status || 500).json({ error: result.error, detail: result.detail });

        const parsed = parsePromptLabOutput(result.text || '');
        if (parsed && parsed.refused) {
            return res.status(502).json({ error: 'refused', detail: 'A IA recusou analisar esta imagem. Tente outro recorte (sem logo de app) ou uma arte mais genérica.' });
        }
        if (!parsed || (!parsed.clonePrompt && !(parsed.variations || []).length)) {
            console.warn('⚠️ Prompt Lab parse miss, first 400 chars:', String(result.text || '').slice(0, 400));
            return res.status(502).json({
                error: 'parse_error',
                detail: result.truncated
                    ? 'A resposta foi cortada. Gere 3 variações e tente de novo.'
                    : 'A IA não montou os prompts certinho. Tente gerar de novo.',
            });
        }

        return res.json({
            success: true,
            fidelity,
            brief: parsed.brief,
            clonePrompt: parsed.clonePrompt,
            variations: parsed.variations,
            usage: result.usage,
        });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'error' });
    }
});

// ─────────────────────────────────────── AI cost usage (current month)
router.get('/usage', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const q = await pool.query(
            `SELECT COALESCE(SUM(input_tokens),0)::bigint AS in_tok,
                    COALESCE(SUM(output_tokens),0)::bigint AS out_tok,
                    COUNT(*)::int AS n
             FROM ad_creatives WHERE created_at >= date_trunc('month', now())`
        );
        const inTok = Number(q.rows[0].in_tok);
        const outTok = Number(q.rows[0].out_tok);
        const usd = costUsd(inTok, outTok);
        return res.json({
            success: true,
            month: { inputTokens: inTok, outputTokens: outTok, count: q.rows[0].n, costUsd: usd, costBrl: usd * USD_TO_BRL },
            rates: { inputPerMTok: PRICE_IN, outputPerMTok: PRICE_OUT, usdToBrl: USD_TO_BRL },
            audioEnabled: !!ELEVEN_KEY,
        });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// ─────────────────────────────────────── Creative -> real sales report
router.get('/sales', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const days = Math.max(1, Math.min(365, parseInt(req.query.days, 10) || 30));

        // Aggregate approved sales grouped by the utm_content the marketer set (= creative code).
        const agg = await pool.query(
            `SELECT LOWER(TRIM(code_src)) AS code,
                    COUNT(DISTINCT transaction_id) AS sales,
                    ROUND(SUM(revenue)::numeric, 2) AS revenue_brl
             FROM (
                 SELECT t.transaction_id,
                        COALESCE(
                            NULLIF(TRIM(l.utm_content), ''),
                            NULLIF(t.raw_data->'metadata'->>'utm_content', ''),
                            NULLIF(t.raw_data->'venda'->>'utm_content', '')
                        ) AS code_src,
                        CASE WHEN t.funnel_source = 'perfectpay'
                             THEN CAST(NULLIF(t.value,'') AS DECIMAL) * $2
                             ELSE CAST(NULLIF(t.value,'') AS DECIMAL) END AS revenue
                 FROM transactions t
                 LEFT JOIN leads l ON LOWER(TRIM(t.email)) = LOWER(TRIM(l.email))
                 WHERE t.status = 'approved'
                   AND t.created_at >= NOW() - make_interval(days => $1)
             ) x
             WHERE code_src IS NOT NULL AND code_src <> ''
             GROUP BY 1`,
            [days, USD_TO_BRL]
        );
        // Each row is a distinct utm_content value the marketer set. UTMify usually
        // sends the ad name into utm_content and appends "|<ad.id>", so the creative
        // code is a SUBSTRING of utm_content, not an exact match — we match by "contains".
        const aggRows = agg.rows.map((r) => ({
            utm: String(r.code || '').toLowerCase(),
            sales: Number(r.sales),
            revenue: Number(r.revenue_brl) || 0,
        }));

        // All creatives that have a code.
        const cr = await pool.query(
            `SELECT id, code, angle, hook, status, locale, duration, format, ad_spend, batch_label
             FROM ad_creatives WHERE code IS NOT NULL ORDER BY created_at DESC`
        );
        // Token match: the code must appear in the utm delimited by non-alphanumeric
        // boundaries (start/end, space, "|", etc.) so "ZS-EN-15-001" does NOT match
        // "zs-en-15-0010". UTMify appends "|<ad.id>", so a boundary match is correct.
        const isAlnum = (ch) => /[a-z0-9]/i.test(ch);
        const codeMatches = (utm, code) => {
            if (!utm || !code) return false;
            let from = 0;
            while (true) {
                const i = utm.indexOf(code, from);
                if (i === -1) return false;
                const before = i === 0 ? '' : utm[i - 1];
                const after = utm[i + code.length] || '';
                if ((before === '' || !isAlnum(before)) && (after === '' || !isAlnum(after))) return true;
                from = i + 1;
            }
        };
        const codes = cr.rows.map((r) => ({ id: r.id, code: String(r.code).toLowerCase() }));
        // Attribute each sales row (utm) to a SINGLE creative — the longest matching code.
        const salesByCreative = new Map();
        const consumed = new Set();
        aggRows.forEach((a, idx) => {
            let best = null;
            for (const c of codes) {
                if (codeMatches(a.utm, c.code) && (!best || c.code.length > best.code.length)) best = c;
            }
            if (best) {
                const cur = salesByCreative.get(best.id) || { sales: 0, revenue: 0 };
                cur.sales += a.sales; cur.revenue += a.revenue;
                salesByCreative.set(best.id, cur);
                consumed.add(idx);
            }
        });
        const items = cr.rows.map((r) => {
            const acc = salesByCreative.get(r.id) || { sales: 0, revenue: 0 };
            const sales = acc.sales, revenue = acc.revenue, matched = salesByCreative.has(r.id);
            const spend = r.ad_spend != null ? Number(r.ad_spend) : 0;
            const roas = spend > 0 ? revenue / spend : null;
            // Simple verdict to guide scale/kill decisions.
            let verdict = 'no_data';
            if (spend > 0) {
                if (roas >= 2) verdict = 'winner';
                else if (roas >= 1) verdict = 'ok';
                else verdict = 'kill';
            } else if (sales > 0) {
                verdict = 'selling';
            }
            return {
                id: r.id,
                code: r.code,
                angle: r.angle,
                hook: r.hook,
                status: r.status,
                locale: r.locale,
                duration: r.duration,
                format: r.format || '',
                batchLabel: r.batch_label || '',
                adSpend: spend,
                sales,
                revenue,
                roas,
                cpa: sales > 0 && spend > 0 ? spend / sales : null,
                matched,
                verdict,
            };
        });

        // "What's working": aggregate performance by angle / format / locale.
        const breakdownBy = (keyFn, labelFn) => {
            const map = new Map();
            items.forEach((it) => {
                const key = keyFn(it);
                if (!key) return;
                const cur = map.get(key) || { key, label: labelFn ? labelFn(it) : key, sales: 0, revenue: 0, spend: 0, count: 0 };
                cur.sales += it.sales; cur.revenue += it.revenue; cur.spend += it.adSpend; cur.count += 1;
                map.set(key, cur);
            });
            return Array.from(map.values())
                .map((g) => ({ ...g, roas: g.spend > 0 ? g.revenue / g.spend : null }))
                .sort((a, b) => b.revenue - a.revenue || b.sales - a.sales);
        };
        const breakdown = {
            byAngle: breakdownBy((it) => (it.angle || '').trim().toLowerCase(), (it) => it.angle).slice(0, 12),
            byFormat: breakdownBy((it) => it.format),
            byLocale: breakdownBy((it) => it.locale),
        };

        // Sales whose utm_content doesn't contain any known creative code.
        const unmatched = aggRows
            .filter((_, idx) => !consumed.has(idx))
            .map((a) => ({ code: a.utm, sales: a.sales, revenue: a.revenue }))
            .sort((a, b) => b.revenue - a.revenue);

        const totals = items.reduce((acc, it) => {
            acc.sales += it.sales; acc.revenue += it.revenue; acc.spend += it.adSpend; return acc;
        }, { sales: 0, revenue: 0, spend: 0 });
        totals.roas = totals.spend > 0 ? totals.revenue / totals.spend : null;

        items.sort((a, b) => b.revenue - a.revenue || b.sales - a.sales);
        return res.json({ success: true, days, items, unmatched, totals, breakdown });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// ─────────────────────────────────────── History (filters + counts)
router.get('/history', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const limit = Math.max(1, Math.min(500, parseInt(req.query.limit, 10) || 200));
        const params = [];
        const wheres = [];

        if (req.query.status && STATUSES.includes(String(req.query.status))) {
            params.push(req.query.status);
            wheres.push(`status = $${params.length}`);
        }
        if (req.query.locale && /^[a-z]{2,10}$/i.test(String(req.query.locale))) {
            params.push(String(req.query.locale).toLowerCase());
            wheres.push(`locale = $${params.length}`);
        }
        if (req.query.duration && DURATIONS.includes(String(req.query.duration))) {
            params.push(req.query.duration);
            wheres.push(`duration = $${params.length}`);
        }
        if (String(req.query.favorite) === '1') {
            wheres.push(`favorite = true`);
        }
        const term = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
        if (term) {
            params.push(`%${term}%`);
            const p = `$${params.length}`;
            wheres.push(`(hook ILIKE ${p} OR spoken_line ILIKE ${p} OR headline ILIKE ${p} OR angle ILIKE ${p} OR code ILIKE ${p} OR batch_label ILIKE ${p})`);
        }
        const where = wheres.length ? `WHERE ${wheres.join(' AND ')}` : '';
        params.push(limit);

        const q = await pool.query(
            `SELECT ${SELECT_COLS} FROM ad_creatives ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
            params
        );
        const items = q.rows.map(rowToItem);

        const countsQ = await pool.query(`SELECT status, COUNT(*)::int AS n FROM ad_creatives GROUP BY status`);
        const counts = {};
        countsQ.rows.forEach((row) => { counts[row.status] = row.n; });
        const favQ = await pool.query(`SELECT COUNT(*)::int AS n FROM ad_creatives WHERE favorite = true`);
        counts.favorite = favQ.rows[0] ? favQ.rows[0].n : 0;

        return res.json({ success: true, items, counts });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// ─────────────────────────────────────── CSV export
function csvCell(v) {
    const s = v == null ? '' : String(v);
    return `"${s.replace(/"/g, '""')}"`;
}
router.get('/export.csv', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives ORDER BY created_at DESC LIMIT 5000`);
        const header = ['code', 'status', 'favorite', 'format', 'locale', 'duration', 'angle', 'hook', 'headline', 'spoken_line', 'voice_script', 'cta', 'overlay', 'notes', 'batch_label', 'created_at'];
        const lines = [header.join(',')];
        q.rows.forEach((r) => {
            const it = rowToItem(r);
            lines.push([
                csvCell(it.code), csvCell(it.status), csvCell(it.favorite ? 'sim' : ''), csvCell(it.format),
                csvCell(it.locale), csvCell(it.duration), csvCell(it.angle), csvCell(it.hook),
                csvCell(it.headline), csvCell(it.spokenLine), csvCell(it.voiceScript), csvCell(it.cta), csvCell(it.overlay), csvCell(it.notes),
                csvCell(it.batchLabel), csvCell(it.createdAt),
            ].join(','));
        });
        const csv = '\uFEFF' + lines.join('\r\n'); // BOM for Excel
        const stamp = new Date().toISOString().slice(0, 10);
        res.set('content-type', 'text/csv; charset=utf-8');
        res.set('content-disposition', `attachment; filename="criativos-${stamp}.csv"`);
        res.set('cache-control', 'no-store');
        return res.send(csv);
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// ─────────────────────────────────────── Update status / notes / favorite
router.patch('/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });

        const body = req.body || {};
        const sets = [];
        const params = [];

        if (body.status !== undefined) {
            if (!STATUSES.includes(String(body.status))) return res.status(400).json({ error: 'invalid_status' });
            params.push(body.status);
            sets.push(`status = $${params.length}`);
        }
        if (body.notes !== undefined) {
            params.push(String(body.notes).slice(0, 2000));
            sets.push(`notes = $${params.length}`);
        }
        if (body.favorite !== undefined) {
            params.push(!!body.favorite);
            sets.push(`favorite = $${params.length}`);
        }
        if (body.productionStage !== undefined) {
            if (!PRODUCTION_STAGES.includes(String(body.productionStage))) return res.status(400).json({ error: 'invalid_stage' });
            params.push(body.productionStage);
            sets.push(`production_stage = $${params.length}`);
        }
        if (body.assetImageUrl !== undefined) {
            params.push(String(body.assetImageUrl).slice(0, 1000));
            sets.push(`asset_image_url = $${params.length}`);
        }
        if (body.assetVideoUrl !== undefined) {
            params.push(String(body.assetVideoUrl).slice(0, 1000));
            sets.push(`asset_video_url = $${params.length}`);
        }
        if (body.adSpend !== undefined) {
            const spend = Math.max(0, parseFloat(body.adSpend) || 0);
            params.push(spend);
            sets.push(`ad_spend = $${params.length}`);
        }
        if (sets.length === 0) return res.status(400).json({ error: 'nothing_to_update' });
        sets.push(`updated_at = CURRENT_TIMESTAMP`);
        params.push(id);

        const q = await pool.query(
            `UPDATE ad_creatives SET ${sets.join(', ')} WHERE id = $${params.length}
             RETURNING id, status, notes, favorite, updated_at`,
            params
        );
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        return res.json({ success: true, item: q.rows[0] });
    } catch (err) {
        return res.status(500).json({ error: err.message || 'db_error' });
    }
});

// ─────────────────────────────────────── Text-to-speech (ElevenLabs, optional)
// Turns a creative's voice script into an MP3. Requires ELEVENLABS_API_KEY.
router.post('/audio/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!ELEVEN_KEY) {
            return res.status(503).json({ error: 'audio_disabled', detail: 'Configure a variável ELEVENLABS_API_KEY no Railway para gerar áudio aqui.' });
        }
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });
        const body = req.body || {};

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const item = rowToItem(q.rows[0]);

        // Pick the text: explicit override > a chosen segment's voiceScript > the base voiceScript > spokenLine.
        let text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text && body.seg != null && Array.isArray(item.segments)) {
            const s = item.segments[parseInt(body.seg, 10)];
            if (s) text = (s.voiceScript || s.spokenLine || '').trim();
        }
        if (!text) text = (item.voiceScript || item.spokenLine || '').trim();
        if (!text) return res.status(400).json({ error: 'no_text' });
        text = text.slice(0, 2500);

        // Voice: explicit id > explicit gender override > the creative's stored language+gender.
        const genderOverride = body.gender === 'man' || body.gender === 'woman' ? body.gender : null;
        const voiceId = (typeof body.voiceId === 'string' && body.voiceId.trim())
            ? body.voiceId.trim()
            : voiceForLocale(item.locale, genderOverride || item.gender);
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 60000);
        const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
            method: 'POST',
            headers: { 'xi-api-key': ELEVEN_KEY, 'content-type': 'application/json', accept: 'audio/mpeg' },
            body: JSON.stringify({
                text,
                model_id: ELEVEN_MODEL,
                voice_settings: { stability: 0.2, similarity_boost: 0.85, style: 0.8, use_speaker_boost: true },
            }),
            signal: ctrl.signal,
        });
        clearTimeout(tm);
        if (!r.ok) {
            const detail = (await r.text().catch(() => '')).slice(0, 300);
            return res.status(502).json({ error: `elevenlabs_${r.status}`, detail });
        }
        const buf = Buffer.from(await r.arrayBuffer());
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Disposition', `inline; filename="${(item.code || 'voz-' + id)}.mp3"`);
        return res.send(buf);
    } catch (err) {
        const msg = err && err.name === 'AbortError' ? 'timeout' : (err && err.message) || 'error';
        return res.status(500).json({ error: msg });
    }
});

// ─────────────────────────────────────── Delete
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

// ═══════════════════════════════════════════════════════════════════════════
// AUTO MEDIA — GPT Image 2 (OpenAI) + Seedance 2.0 (fal.ai)
//
// Replaces the manual copy/paste flow:
//   1) POST /media/generate-image/:id  → GPT Image 2 renders the avatar still,
//      the still is hosted on fal storage, and asset_image_url is saved.
//   2) POST /media/generate-video/:id  → Seedance 2.0 animates that still using
//      the creative's video prompt, and asset_video_url is saved.
// ═══════════════════════════════════════════════════════════════════════════

// Lets the UI know which providers are configured.
router.get('/media/status', authenticateToken, requireAdmin, (req, res) => {
    return res.json({
        openai: imageGen.isConfigured(),
        fal: fal.isConfigured(),
        imageModel: imageGen.MODEL,
        videoModel: fal.VIDEO_ENDPOINT,
        videoResolution: fal.RESOLUTION,
        videoBitrate: fal.BITRATE,
    });
});

// Generate the avatar still with GPT Image 2, host it, and save asset_image_url.
router.post('/media/generate-image/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!imageGen.isConfigured()) {
            return res.status(503).json({ error: 'openai_disabled', message: 'Configure OPENAI_API_KEY no Railway para gerar imagens aqui.' });
        }
        if (!fal.isConfigured()) {
            return res.status(503).json({ error: 'fal_disabled', message: 'Configure FAL_KEY no Railway (a imagem é hospedada na fal.ai para o Seedance conseguir usá-la).' });
        }
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const item = rowToItem(q.rows[0]);

        const prompt = (req.body && req.body.prompt) || item.imagePrompt;
        if (!prompt || !String(prompt).trim()) {
            return res.status(400).json({ error: 'missing_image_prompt', message: 'Este criativo não tem prompt de imagem. Gere o prompt primeiro (✨ Gerar Prompt Imagem).' });
        }

        const { buffer } = await imageGen.generateImage({ prompt });
        const imageUrl = await fal.uploadImage(buffer, 'image/png');

        await pool.query(
            `UPDATE ad_creatives SET asset_image_url = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [imageUrl, id]
        );

        return res.json({ success: true, imageUrl });
    } catch (err) {
        const status = err && err.code === 'not_configured' ? 503 : 502;
        return res.status(status).json({
            error: err && err.code ? err.code : 'image_error',
            message: (err && err.message) || 'Falha ao gerar imagem.',
            detail: (err && err.detail) || undefined,
        });
    }
});

// Kick off video generation on the fal QUEUE (non-blocking). Returns { requestId }.
// The client then polls /media/video-status/:id to get the result — this avoids
// holding the HTTP connection open for minutes (which lost results + credits).
router.post('/media/generate-video/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!fal.isConfigured()) {
            return res.status(503).json({ error: 'fal_disabled', message: 'Configure FAL_KEY no Railway para gerar vídeos aqui.' });
        }
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });

        const q = await pool.query(`SELECT ${SELECT_COLS} FROM ad_creatives WHERE id = $1`, [id]);
        if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
        const item = rowToItem(q.rows[0]);

        const imageUrl = (req.body && req.body.imageUrl) || item.assetImageUrl;
        if (!imageUrl) {
            return res.status(400).json({ error: 'missing_image', message: 'Gere ou cole a URL da imagem primeiro, depois gere o vídeo.' });
        }

        // Prefer the base video prompt; fall back to the first segment's prompt.
        let prompt = (req.body && req.body.prompt) || item.videoPrompt || '';
        if (!prompt && Array.isArray(item.segments) && item.segments.length) {
            const seg = item.segments.find((s) => s && s.videoPrompt);
            if (seg) prompt = seg.videoPrompt;
        }
        if (!prompt || !String(prompt).trim()) {
            return res.status(400).json({ error: 'missing_video_prompt', message: 'Este criativo não tem prompt de vídeo.' });
        }

        const { requestId } = await fal.submitVideo({
            imageUrl,
            prompt,
            duration: (req.body && req.body.duration) || item.duration,
        });

        // Persist so the render can be recovered even if the page reloads.
        await pool.query(
            `UPDATE ad_creatives SET asset_video_request_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [requestId, id]
        );

        return res.json({ success: true, requestId });
    } catch (err) {
        const status = err && err.code === 'not_configured' ? 503 : 502;
        return res.status(status).json({
            error: err && err.code ? err.code : 'video_error',
            message: (err && err.message) || 'Falha ao iniciar o vídeo.',
            detail: (err && err.detail) || undefined,
        });
    }
});

// Poll the queued video job. When COMPLETED, saves asset_video_url and returns it.
router.get('/media/video-status/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!fal.isConfigured()) {
            return res.status(503).json({ error: 'fal_disabled', message: 'Configure FAL_KEY no Railway.' });
        }
        await ensureTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: 'invalid_id' });

        let requestId = (req.query && req.query.requestId) || '';
        if (!requestId) {
            const q = await pool.query(`SELECT asset_video_request_id FROM ad_creatives WHERE id = $1`, [id]);
            if (q.rowCount === 0) return res.status(404).json({ error: 'not_found' });
            requestId = q.rows[0].asset_video_request_id || '';
        }
        if (!requestId) return res.status(400).json({ error: 'no_request_id', message: 'Nenhum vídeo em processamento.' });

        const out = await fal.videoStatus(requestId);

        if (out.status === 'COMPLETED' && out.videoUrl) {
            await pool.query(
                `UPDATE ad_creatives SET asset_video_url = $1, asset_video_request_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                [out.videoUrl, id]
            );
        } else if (out.status === 'ERROR') {
            await pool.query(`UPDATE ad_creatives SET asset_video_request_id = NULL WHERE id = $1`, [id]);
        }

        return res.json(out);
    } catch (err) {
        return res.status(502).json({
            error: err && err.code ? err.code : 'status_error',
            message: (err && err.message) || 'Falha ao consultar status do vídeo.',
            detail: (err && err.detail) || undefined,
        });
    }
});

module.exports = router;
