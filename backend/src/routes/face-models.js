/**
 * Face-api.js model proxy
 * 
 * Proxies the 4 model files needed for tinyFaceDetector + ageGenderNet
 * from cdn.jsdelivr.net to our domain (avoids CORS + same-origin requirement
 * for face-api.loadFromUri()).
 * 
 * Files are cached in memory after first fetch (~620KB total).
 */
const express = require('express');
const router = express.Router();

const FACE_API_CDN = 'https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@master/weights/';

const ALLOWED_FILES = new Set([
    'tiny_face_detector_model-weights_manifest.json',
    'tiny_face_detector_model-shard1',
    'age_gender_model-weights_manifest.json',
    'age_gender_model-shard1'
]);

// In-memory cache (survives until process restart)
const cache = new Map();

router.get('/:filename', async (req, res) => {
    const { filename } = req.params;

    if (!ALLOWED_FILES.has(filename)) {
        return res.status(404).send('Not found');
    }

    // Cached?
    if (cache.has(filename)) {
        const { contentType, body } = cache.get(filename);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable'); // 7 days
        res.setHeader('X-Cache', 'HIT');
        return res.send(body);
    }

    // Fetch from CDN
    try {
        const response = await fetch(FACE_API_CDN + filename);
        if (!response.ok) {
            return res.status(502).send('CDN fetch failed');
        }

        const contentType = filename.endsWith('.json')
            ? 'application/json'
            : 'application/octet-stream';

        const buffer = Buffer.from(await response.arrayBuffer());

        // Cache in memory
        cache.set(filename, { contentType, body: buffer });

        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader('X-Cache', 'MISS');
        return res.send(buffer);
    } catch (err) {
        console.error('[face-models] Error fetching', filename, ':', err.message);
        return res.status(500).send('Proxy error');
    }
});

module.exports = router;
