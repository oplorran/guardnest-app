/**
 * Face-api.js model proxy
 * 
 * Proxies the 4 model files needed for tinyFaceDetector + ageGenderNet
 * from cdn.jsdelivr.net to our domain (avoids CORS + same-origin requirement
 * for face-api.loadFromUri()).
 * 
 * Files are cached in memory after first fetch (~620KB total).
 * Uses Node's native https module (Node 18 fetch has issues with large binaries).
 */
const express = require('express');
const https = require('https');
const router = express.Router();

const FACE_API_CDN_HOST = 'cdn.jsdelivr.net';
const FACE_API_CDN_PATH = '/gh/justadudewhohacks/face-api.js@master/weights/';

const ALLOWED_FILES = new Set([
    'tiny_face_detector_model-weights_manifest.json',
    'tiny_face_detector_model-shard1',
    'age_gender_model-weights_manifest.json',
    'age_gender_model-shard1'
]);

// In-memory cache (survives until process restart)
const cache = new Map();
// Track in-flight requests to prevent duplicate fetches
const inFlight = new Map();

function fetchFromCdn(filename) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: FACE_API_CDN_HOST,
            path: FACE_API_CDN_PATH + filename,
            method: 'GET',
            timeout: 15000,
            headers: {
                'User-Agent': 'face-models-proxy/1.0',
                'Accept': '*/*'
            }
        };

        const req = https.request(options, (response) => {
            // Follow redirects
            if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
                response.resume(); // discard
                const loc = response.headers.location;
                const url = loc.startsWith('http') ? new URL(loc) : new URL(loc, `https://${FACE_API_CDN_HOST}`);
                const followOpts = {
                    hostname: url.hostname,
                    path: url.pathname + url.search,
                    method: 'GET',
                    timeout: 15000,
                    headers: options.headers
                };
                const followReq = https.request(followOpts, (followRes) => {
                    if (followRes.statusCode !== 200) {
                        followRes.resume();
                        return reject(new Error(`Redirect target returned ${followRes.statusCode}`));
                    }
                    const chunks = [];
                    followRes.on('data', (c) => chunks.push(c));
                    followRes.on('end', () => resolve({
                        body: Buffer.concat(chunks),
                        contentType: followRes.headers['content-type'] || 'application/octet-stream'
                    }));
                    followRes.on('error', reject);
                });
                followReq.on('error', reject);
                followReq.on('timeout', () => { followReq.destroy(); reject(new Error('Redirect timeout')); });
                followReq.end();
                return;
            }

            if (response.statusCode !== 200) {
                response.resume();
                return reject(new Error(`CDN returned ${response.statusCode}`));
            }

            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => resolve({
                body: Buffer.concat(chunks),
                contentType: response.headers['content-type'] || 'application/octet-stream'
            }));
            response.on('error', reject);
        });

        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('CDN request timeout'));
        });
        req.end();
    });
}

router.get('/:filename', async (req, res) => {
    const { filename } = req.params;

    if (!ALLOWED_FILES.has(filename)) {
        return res.status(404).send('Not found');
    }

    // Cached?
    if (cache.has(filename)) {
        const { contentType, body } = cache.get(filename);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader('X-Cache', 'HIT');
        return res.send(body);
    }

    // De-dupe concurrent requests for same file (avoid 4 parallel CDN fetches on cold start)
    if (inFlight.has(filename)) {
        try {
            const result = await inFlight.get(filename);
            res.setHeader('Content-Type', result.contentType);
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
            res.setHeader('X-Cache', 'WAIT');
            return res.send(result.body);
        } catch (err) {
            return res.status(502).send('CDN fetch failed (waiting): ' + err.message);
        }
    }

    // Fetch from CDN
    const fetchPromise = fetchFromCdn(filename);
    inFlight.set(filename, fetchPromise);

    try {
        const result = await fetchPromise;
        // Override content-type for our use (face-api expects these)
        const contentType = filename.endsWith('.json')
            ? 'application/json'
            : 'application/octet-stream';

        cache.set(filename, { contentType, body: result.body });
        inFlight.delete(filename);

        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader('X-Cache', 'MISS');
        console.log(`[face-models] Cached ${filename} (${result.body.length} bytes)`);
        return res.send(result.body);
    } catch (err) {
        inFlight.delete(filename);
        console.error('[face-models] Error fetching', filename, ':', err.message);
        return res.status(502).send('CDN fetch failed: ' + err.message);
    }
});

module.exports = router;
