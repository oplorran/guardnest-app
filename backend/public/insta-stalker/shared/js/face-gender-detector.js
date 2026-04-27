/**
 * Face-based Gender Detector
 * 
 * Cascade strategy (cheapest → most expensive):
 *   1. localStorage cache (per username, 30 days)
 *   2. face-api.js analysis on profile photo (~150ms per face)
 *   3. Name-based detection (fallback for logos/no-face profiles)
 *   4. null (unknown - placed at end)
 * 
 * Loaded via tinyFaceDetector + ageGenderNet (~620KB total)
 * Models served from /insta-stalker/shared/models/
 * Library loaded from cdn.jsdelivr.net (face-api.js@0.22.2)
 */
(function() {
    'use strict';

    const FACE_API_CDN = 'https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js';
    const MODELS_PATH = '/insta-stalker/shared/models';
    const CACHE_KEY_PREFIX = 'face_gender_v1:';
    const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
    const MIN_CONFIDENCE = 0.65; // age_gender_net returns probability

    let _faceApiReady = false;
    let _faceApiLoading = null;
    let _modelsLoaded = false;

    // ---------- Cache ----------
    function getCached(username) {
        try {
            const raw = localStorage.getItem(CACHE_KEY_PREFIX + username);
            if (!raw) return null;
            const entry = JSON.parse(raw);
            if (Date.now() - entry.t > CACHE_TTL_MS) {
                localStorage.removeItem(CACHE_KEY_PREFIX + username);
                return null;
            }
            return entry.g; // 'male' | 'female' | null
        } catch (e) {
            return null;
        }
    }

    function setCached(username, gender) {
        try {
            localStorage.setItem(
                CACHE_KEY_PREFIX + username,
                JSON.stringify({ g: gender, t: Date.now() })
            );
        } catch (e) {
            // localStorage may be full — silent fail
        }
    }

    // ---------- face-api.js loader ----------
    async function loadFaceApi() {
        if (_faceApiReady) return true;
        if (_faceApiLoading) return _faceApiLoading;

        _faceApiLoading = (async () => {
            try {
                // Load library if not already present
                if (typeof window.faceapi === 'undefined') {
                    await new Promise((resolve, reject) => {
                        const script = document.createElement('script');
                        script.src = FACE_API_CDN;
                        script.async = true;
                        script.onload = resolve;
                        script.onerror = () => reject(new Error('Failed to load face-api.js'));
                        document.head.appendChild(script);
                    });
                }

                // Load models (cached by browser after first load)
                if (!_modelsLoaded) {
                    await Promise.all([
                        faceapi.nets.tinyFaceDetector.loadFromUri(MODELS_PATH),
                        faceapi.nets.ageGenderNet.loadFromUri(MODELS_PATH)
                    ]);
                    _modelsLoaded = true;
                }

                _faceApiReady = true;
                console.log('✅ [FaceGender] face-api.js + models loaded');
                return true;
            } catch (e) {
                console.warn('⚠️ [FaceGender] Failed to load:', e.message);
                _faceApiReady = false;
                return false;
            }
        })();

        return _faceApiLoading;
    }

    // ---------- Image fetch ----------
    /**
     * Convert any image URL to a CORS-safe URL via weserv.nl
     * This is ESSENTIAL for face-api.js to read pixels via canvas.
     * Instagram CDN does NOT serve Access-Control-Allow-Origin headers.
     */
    function toCorsUrl(url) {
        if (!url || typeof url !== 'string') return url;
        if (url.startsWith('data:') || url.startsWith('./') || url.startsWith('/')) return url;
        // Already proxied through weserv? Use as-is.
        if (url.includes('images.weserv.nl')) return url;
        // Route through weserv.nl (free, fast, CORS-enabled image proxy)
        const cleanUrl = url.replace(/^https?:\/\//, '');
        return `https://images.weserv.nl/?url=${encodeURIComponent(cleanUrl)}&n=-1`;
    }

    function loadImage(url) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            const timer = setTimeout(() => {
                reject(new Error('Image load timeout'));
            }, 8000);
            img.onload = () => {
                clearTimeout(timer);
                resolve(img);
            };
            img.onerror = () => {
                clearTimeout(timer);
                reject(new Error('Image load failed'));
            };
            // Use CORS-safe URL via weserv.nl proxy
            img.src = toCorsUrl(url);
        });
    }

    // ---------- Face analysis ----------
    async function detectFromImage(imageUrl) {
        if (!_faceApiReady) {
            const ok = await loadFaceApi();
            if (!ok) return null;
        }

        try {
            const img = await loadImage(imageUrl);
            const detection = await faceapi
                .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }))
                .withAgeAndGender();

            if (!detection || !detection.gender) return null;
            if (detection.genderProbability < MIN_CONFIDENCE) return null;

            return detection.gender; // 'male' | 'female'
        } catch (e) {
            return null;
        }
    }

    // ---------- Public API ----------
    
    /**
     * Detect gender for a single user (with caching)
     * @param {Object} user - { username, profile_pic_url, full_name }
     * @param {Function} nameFallback - async function(name) → 'male'|'female'|null
     * @returns {Promise<'male'|'female'|null>}
     */
    async function detectGenderForUser(user, nameFallback) {
        if (!user || !user.username) return null;

        // 1. Cache
        const cached = getCached(user.username);
        if (cached !== null) {
            return cached === 'unknown' ? null : cached;
        }

        // 2. Face API (only if we have a real profile pic)
        let result = null;
        if (user.profile_pic_url && !user.profile_pic_url.includes('perfil-sem-foto')) {
            result = await detectFromImage(user.profile_pic_url);
        }

        // 3. Name-based fallback
        if (!result && nameFallback) {
            result = nameFallback(user.full_name) || nameFallback(user.username);
        }

        // 4. Cache result (even null, as 'unknown' to avoid re-analyzing)
        setCached(user.username, result || 'unknown');

        return result;
    }

    /**
     * Process a list of users in parallel batches
     * @param {Array} users - profiles with username and profile_pic_url
     * @param {Function} nameFallback - sync function(name) → 'male'|'female'|null
     * @param {Function} onProgress - (current, total) => void
     * @param {Number} concurrency - parallel face analyses (default 4)
     * @returns {Promise<Array>} same users with .gender field updated
     */
    async function detectBatch(users, nameFallback, onProgress, concurrency = 4) {
        if (!users || !users.length) return users;

        // Pre-load face-api in background (non-blocking)
        loadFaceApi();

        const result = new Array(users.length);
        let processed = 0;

        async function worker(startIdx) {
            for (let i = startIdx; i < users.length; i += concurrency) {
                const user = users[i];
                const gender = await detectGenderForUser(user, nameFallback);
                result[i] = { ...user, gender };
                processed++;
                onProgress?.(processed, users.length);
            }
        }

        const workers = [];
        for (let w = 0; w < concurrency; w++) {
            workers.push(worker(w));
        }
        await Promise.all(workers);

        return result;
    }

    /**
     * Clear all face-detection cache (for debugging)
     */
    function clearCache() {
        let count = 0;
        for (const k of Object.keys(localStorage)) {
            if (k.startsWith(CACHE_KEY_PREFIX)) {
                localStorage.removeItem(k);
                count++;
            }
        }
        return count;
    }

    /**
     * Get cache statistics
     */
    function getCacheStats() {
        let total = 0, male = 0, female = 0, unknown = 0;
        for (const k of Object.keys(localStorage)) {
            if (k.startsWith(CACHE_KEY_PREFIX)) {
                total++;
                try {
                    const e = JSON.parse(localStorage.getItem(k));
                    if (e.g === 'male') male++;
                    else if (e.g === 'female') female++;
                    else unknown++;
                } catch {}
            }
        }
        return { total, male, female, unknown };
    }

    window.FaceGender = {
        loadFaceApi,
        detectGenderForUser,
        detectBatch,
        clearCache,
        getCacheStats,
        isReady: () => _faceApiReady
    };

    console.log('✅ FaceGender module loaded');
    
    // Pre-load face-api library and models in the background as soon as possible.
    // This way, by the time the user clicks "Confirm Instagram", everything is ready.
    // Wrapped in setTimeout to not block initial page render.
    if (typeof window !== 'undefined') {
        setTimeout(() => {
            loadFaceApi().then(ok => {
                if (ok) {
                    console.log('🎯 [FaceGender] Pre-loaded — ready for instant detection');
                } else {
                    console.warn('⚠️ [FaceGender] Pre-load failed — will retry on first detection');
                }
            });
        }, 100);
    }
})();
