/**
 * Geo Locations Widget — Insta Stalker
 *
 * Renders a map (Leaflet + OpenStreetMap tiles) and a list of "tagged
 * locations" near the visitor's real geo, fetched from
 *   GET /api/insta/geo-locations?lang=&target=&count=&target_gender=
 *
 * Modes:
 *   - "preview" : compact (~140px map, max 3 list items, no stats grid).
 *                 Used inside direct.html, between DM rows, before the CTA.
 *   - "full"    : ~200px map + stats grid + full list. Used inside cta.html.
 *
 * Usage (HTML):
 *   <div id="geoWidget" data-geo-mode="preview" data-geo-count="6"></div>
 *   <script src="/insta-stalker/shared/js/geo-locations-widget.js"></script>
 *   <script>GeoLocationsWidget.mount('#geoWidget')</script>
 *
 * Or via the data-attribute auto-bootstrap (any element with [data-geo-widget]).
 *
 * The widget pulls Leaflet from CDN on demand (only when "full" mode runs).
 * In "preview" mode the map is also rendered, but disabled to keep the
 * focus on the page-level CTA flow.
 */
(function (window, document) {
    'use strict';

    const ENDPOINT = '/api/insta/geo-locations';
    const CACHE_PREFIX = 'instaGeoLocations_';
    const CACHE_TTL = 24 * 60 * 60 * 1000; // 24h
    const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    const TILES_URL = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
    const TILES_ATTR = '&copy; OpenStreetMap & CARTO';

    const COPY = {
        en: {
            title: 'Tagged locations near you',
            subtitle: (city) => `${city} · last 30 days`,
            statHotels: 'Suspicious places',
            statLateNight: 'Late-night visits',
            statKm: 'Closest pin',
            mapCta: '🔒 Unlock to see exact pins',
            ctaText: (n) => `${n} more pins hidden — ALL within ~10 km of you.`,
            ctaBtn: 'Unlock map',
            visits: (n) => `${n} ${n === 1 ? 'visit' : 'visits'}`,
            distance: 'from your area',
            unknownCity: 'Your area',
            you: 'You'
        },
        es: {
            title: 'Ubicaciones detectadas cerca de ti',
            subtitle: (city) => `${city} · últimos 30 días`,
            statHotels: 'Lugares sospechosos',
            statLateNight: 'Visitas nocturnas',
            statKm: 'Pin más cercano',
            mapCta: '🔒 Desbloquea para ver los pines exactos',
            ctaText: (n) => `${n} pines más ocultos — TODOS a ~10 km de ti.`,
            ctaBtn: 'Desbloquear mapa',
            visits: (n) => `${n} ${n === 1 ? 'visita' : 'visitas'}`,
            distance: 'de tu zona',
            unknownCity: 'Tu zona',
            you: 'Tú'
        },
        pt: {
            title: 'Localizações marcadas perto de você',
            subtitle: (city) => `${city} · últimos 30 dias`,
            statHotels: 'Lugares suspeitos',
            statLateNight: 'Visitas de madrugada',
            statKm: 'Ponto mais próximo',
            mapCta: '🔒 Desbloqueie para ver os pontos exatos',
            ctaText: (n) => `${n} pontos ocultos — TODOS a ~10 km de você.`,
            ctaBtn: 'Desbloquear mapa',
            visits: (n) => `${n} ${n === 1 ? 'visita' : 'visitas'}`,
            distance: 'da sua região',
            unknownCity: 'Sua região',
            you: 'Você'
        },
        fr: {
            title: 'Lieux repérés près de vous',
            subtitle: (city) => `${city} · 30 derniers jours`,
            statHotels: 'Lieux suspects',
            statLateNight: 'Visites nocturnes',
            statKm: 'Point le plus proche',
            mapCta: '🔒 Débloquez pour voir les points exacts',
            ctaText: (n) => `${n} points cachés — TOUS à ~10 km de vous.`,
            ctaBtn: 'Débloquer la carte',
            visits: (n) => `${n} ${n === 1 ? 'visite' : 'visites'}`,
            distance: 'de votre zone',
            unknownCity: 'Votre zone',
            you: 'Vous'
        },
        it: {
            title: 'Luoghi rilevati vicino a te',
            subtitle: (city) => `${city} · ultimi 30 giorni`,
            statHotels: 'Luoghi sospetti',
            statLateNight: 'Visite notturne',
            statKm: 'Punto più vicino',
            mapCta: '🔒 Sblocca per vedere i punti esatti',
            ctaText: (n) => `${n} punti nascosti — TUTTI a ~10 km da te.`,
            ctaBtn: 'Sblocca la mappa',
            visits: (n) => `${n} ${n === 1 ? 'visita' : 'visite'}`,
            distance: 'dalla tua zona',
            unknownCity: 'La tua zona',
            you: 'Tu'
        },
        de: {
            title: 'Erkannte Orte in deiner Nähe',
            subtitle: (city) => `${city} · letzte 30 Tage`,
            statHotels: 'Verdächtige Orte',
            statLateNight: 'Nächtliche Besuche',
            statKm: 'Nächster Punkt',
            mapCta: '🔒 Freischalten, um genaue Punkte zu sehen',
            ctaText: (n) => `${n} weitere Punkte verborgen — ALLE ~10 km von dir entfernt.`,
            ctaBtn: 'Karte freischalten',
            visits: (n) => `${n} ${n === 1 ? 'Besuch' : 'Besuche'}`,
            distance: 'aus deiner Umgebung',
            unknownCity: 'Deine Umgebung',
            you: 'Du'
        }
    };

    function detectLang() {
        const tag = (document.documentElement.lang || '').toLowerCase();
        if (tag.startsWith('es')) return 'es';
        if (tag.startsWith('pt')) return 'pt';
        if (tag.startsWith('fr')) return 'fr';
        if (tag.startsWith('it')) return 'it';
        if (tag.startsWith('de')) return 'de';
        const p = (window.__ZS_VPATH||location.pathname);
        if (/\/insta-stalker\/es\//.test(p) || /\/insta-es\//.test(p)) return 'es';
        if (/\/insta-pt\//.test(p)) return 'pt';
        if (/\/insta-fr\//.test(p)) return 'fr';
        if (/\/insta-it\//.test(p)) return 'it';
        if (/\/insta-de\//.test(p)) return 'de';
        return 'en';
    }

    function detectTarget() {
        try {
            const usp = new URLSearchParams(window.location.search);
            return (
                usp.get('username') ||
                localStorage.getItem('espionado_username') ||
                localStorage.getItem('username') ||
                'anon'
            );
        } catch (e) { return 'anon'; }
    }

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const existing = document.querySelector(`script[src="${src}"]`);
            if (existing) {
                if (existing.dataset.loaded === 'true') return resolve();
                existing.addEventListener('load', () => resolve());
                existing.addEventListener('error', reject);
                return;
            }
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.onload = () => { s.dataset.loaded = 'true'; resolve(); };
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }

    function loadStylesheet(href) {
        if (document.querySelector(`link[href="${href}"]`)) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.appendChild(link);
    }

    async function fetchLocations(lang, target, count) {
        const cacheKey = `${CACHE_PREFIX}${lang}_${target}_${count}`;
        try {
            const raw = sessionStorage.getItem(cacheKey);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.ts && Date.now() - parsed.ts < CACHE_TTL && parsed.payload) {
                    return parsed.payload;
                }
            }
        } catch (e) {}

        const url = `${ENDPOINT}?lang=${encodeURIComponent(lang)}&target=${encodeURIComponent(target)}&count=${count}`;
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = await res.json();
        try {
            sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), payload }));
        } catch (e) {}
        return payload;
    }

    function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    function tagClassFromLabel(label) {
        const l = (label || '').toLowerCase();
        if (l.includes('night') || l.includes('noche') || l.includes('madrugada') || l.includes('nuit')) return 'geo-tag-latenight';
        if (l.includes('frequent') || l.includes('frecuente') || l.includes('fréquent')) return 'geo-tag-frequent';
        if (l.includes('hidden') || l.includes('oculto') || l.includes('caché') || l.includes('cach')) return 'geo-tag-hidden';
        if (l.includes('weekend') || l.includes('week-end') || l.includes('fin de semana') || l.includes('fim de semana')) return 'geo-tag-weekend';
        if (l.includes('recent') || l.includes('recient') || l.includes('récent') || l.includes('today') || l.includes('hoy') || l.includes('hoje') || l.includes('aujourd')) return 'geo-tag-recent';
        return '';
    }

    function buildShell(host, mode) {
        host.classList.add('geo-widget');
        if (mode === 'preview') host.classList.add('geo-widget--compact');
        host.classList.add('geo-widget--loading');
        host.innerHTML = `
            <div class="geo-widget__header">
                <div class="geo-widget__header-icon">📍</div>
                <div>
                    <div class="geo-widget__title">…</div>
                    <div class="geo-widget__subtitle">…</div>
                </div>
            </div>
            <div class="geo-widget__map-wrap">
                <div class="geo-widget__map"></div>
                <div class="geo-widget__map-overlay"></div>
                <div class="geo-widget__map-blur"></div>
                <div class="geo-widget__map-cta">…</div>
            </div>
            <div class="geo-widget__stats">
                <div class="geo-widget__stat"><div class="geo-widget__stat-value">--</div><div class="geo-widget__stat-label">…</div></div>
                <div class="geo-widget__stat"><div class="geo-widget__stat-value">--</div><div class="geo-widget__stat-label">…</div></div>
                <div class="geo-widget__stat"><div class="geo-widget__stat-value">--</div><div class="geo-widget__stat-label">…</div></div>
            </div>
            <div class="geo-widget__list"></div>
            <div class="geo-widget__footer">
                <div class="geo-widget__footer-text">…</div>
                <button class="geo-widget__footer-btn" type="button">…</button>
            </div>
        `;
    }

    function renderHeader(host, copy, geo) {
        const titleEl = host.querySelector('.geo-widget__title');
        const subEl = host.querySelector('.geo-widget__subtitle');
        if (titleEl) titleEl.textContent = copy.title;
        if (subEl) {
            const cityName = geo && geo.city ? geo.city : copy.unknownCity;
            subEl.innerHTML = `<span class="geo-widget__city-pulse"></span>${escapeHtml(copy.subtitle(cityName))}`;
        }
        const mapCtaEl = host.querySelector('.geo-widget__map-cta');
        if (mapCtaEl) mapCtaEl.textContent = copy.mapCta;
    }

    function renderStats(host, copy, locations) {
        const stats = host.querySelectorAll('.geo-widget__stat');
        if (stats.length < 3) return;

        const lateNightCount = locations.filter(l =>
            (l.tags || []).some(t => /night|noche|madrugada|nuit/i.test(t))
        ).length;
        const closest = locations.reduce((min, l) => {
            if (l.distance_label == null) return min;
            const km = parseFloat(String(l.distance_label).replace(/[^\d.]/g, ''));
            const isMeters = String(l.distance_label).toLowerCase().includes('m') &&
                             !String(l.distance_label).toLowerCase().includes('km');
            const realKm = isMeters ? km / 1000 : km;
            if (min == null || realKm < min) return realKm;
            return min;
        }, null);
        const closestLabel = closest == null
            ? '—'
            : closest < 1 ? `${Math.round(closest * 1000)} m` : `${closest.toFixed(1)} km`;

        stats[0].querySelector('.geo-widget__stat-value').textContent = locations.length;
        stats[0].querySelector('.geo-widget__stat-label').textContent = copy.statHotels;
        stats[1].querySelector('.geo-widget__stat-value').textContent = lateNightCount;
        stats[1].querySelector('.geo-widget__stat-label').textContent = copy.statLateNight;
        stats[2].querySelector('.geo-widget__stat-value').textContent = closestLabel;
        stats[2].querySelector('.geo-widget__stat-label').textContent = copy.statKm;
    }

    function renderList(host, copy, locations) {
        const list = host.querySelector('.geo-widget__list');
        if (!list) return;
        list.innerHTML = locations.map((loc) => {
            const tags = (loc.tags || []).map(t => {
                const cls = tagClassFromLabel(t);
                return `<span class="geo-loc__tag ${cls}">${escapeHtml(t)}</span>`;
            }).join('');
            const distance = loc.distance_label
                ? `· ${escapeHtml(loc.distance_label)} ${escapeHtml(copy.distance)}`
                : '';
            const blurClass = loc.blurred ? 'geo-loc geo-loc--blurred' : 'geo-loc';
            return `
                <div class="${blurClass}">
                    <div class="geo-loc__icon">${escapeHtml(loc.icon || '📍')}</div>
                    <div class="geo-loc__body">
                        <div class="geo-loc__top">
                            <div class="geo-loc__name">${escapeHtml(loc.name)}</div>
                            <div class="geo-loc__time">${escapeHtml(loc.time_seen || '')}</div>
                        </div>
                        <div class="geo-loc__sub">
                            <strong>${escapeHtml(copy.visits(loc.visits || 1))}</strong> · ${escapeHtml(loc.last_seen || '')} ${distance}
                        </div>
                        <div class="geo-loc__tags">${tags}</div>
                    </div>
                    <svg class="geo-loc__lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                        <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                </div>
            `;
        }).join('');
    }

    function renderFooter(host, copy, hiddenCount, ctaUrl) {
        const text = host.querySelector('.geo-widget__footer-text');
        const btn = host.querySelector('.geo-widget__footer-btn');
        if (text) text.innerHTML = copy.ctaText(hiddenCount);
        if (btn) {
            btn.textContent = copy.ctaBtn;
            btn.addEventListener('click', () => {
                if (ctaUrl) window.location.href = ctaUrl;
            });
        }
    }

    async function renderMap(host, geo, locations, mode) {
        if (!geo || geo.lat == null || geo.lon == null) {
            const wrap = host.querySelector('.geo-widget__map-wrap');
            if (wrap) wrap.style.display = 'none';
            return;
        }

        loadStylesheet(LEAFLET_CSS);
        try {
            await loadScript(LEAFLET_JS);
        } catch (e) {
            const wrap = host.querySelector('.geo-widget__map-wrap');
            if (wrap) wrap.style.display = 'none';
            return;
        }
        if (!window.L) return;

        const mapEl = host.querySelector('.geo-widget__map');
        if (!mapEl) return;
        mapEl.innerHTML = '';

        const map = window.L.map(mapEl, {
            zoomControl: false,
            attributionControl: false,
            dragging: false,
            scrollWheelZoom: false,
            doubleClickZoom: false,
            touchZoom: false,
            boxZoom: false,
            keyboard: false
        }).setView([geo.lat, geo.lon], mode === 'preview' ? 12 : 13);

        window.L.tileLayer(TILES_URL, {
            attribution: TILES_ATTR,
            subdomains: 'abcd',
            maxZoom: 18
        }).addTo(map);

        const userIcon = window.L.divIcon({
            className: '',
            html: `<div class="geo-pin geo-pin--user">●</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 26]
        });
        window.L.marker([geo.lat, geo.lon], { icon: userIcon, interactive: false }).addTo(map);

        const bounds = [[geo.lat, geo.lon]];
        locations.forEach((loc) => {
            if (loc.lat == null || loc.lon == null) return;
            const pinIcon = window.L.divIcon({
                className: '',
                html: `<div class="geo-pin">${escapeHtml(loc.icon || '!')}</div>`,
                iconSize: [26, 26],
                iconAnchor: [13, 26]
            });
            window.L.marker([loc.lat, loc.lon], { icon: pinIcon, interactive: false }).addTo(map);
            bounds.push([loc.lat, loc.lon]);
        });

        try {
            map.fitBounds(bounds, { padding: [22, 22], maxZoom: 14 });
        } catch (e) {}

        setTimeout(() => map.invalidateSize(), 50);
    }

    async function mount(target, options = {}) {
        const host = typeof target === 'string' ? document.querySelector(target) : target;
        if (!host || host.dataset.geoMounted === 'true') return null;
        host.dataset.geoMounted = 'true';

        const lang = (options.lang || host.dataset.geoLang || detectLang()).toLowerCase();
        const mode = (options.mode || host.dataset.geoMode || 'full').toLowerCase();
        const count = parseInt(options.count || host.dataset.geoCount || (mode === 'preview' ? 5 : 7), 10);
        const targetUser = options.target || host.dataset.geoTarget || detectTarget();
        const ctaUrl = options.ctaUrl || host.dataset.geoCta || 'cta.html';
        const copy = COPY[lang] || COPY.en;

        buildShell(host, mode);

        let payload;
        try {
            payload = await fetchLocations(lang, targetUser, count);
        } catch (e) {
            console.warn('[geo-widget] fetch failed:', e);
            host.style.display = 'none';
            return null;
        }

        if (!payload || !payload.locations || payload.locations.length === 0) {
            host.style.display = 'none';
            return null;
        }

        const locations = payload.locations;
        const geo = payload.geo || {};
        const hiddenCount = locations.filter(l => l.blurred).length;

        renderHeader(host, copy, geo);
        renderStats(host, copy, locations);
        renderList(host, copy, locations);
        renderFooter(host, copy, hiddenCount, ctaUrl);

        host.classList.remove('geo-widget--loading');

        await renderMap(host, geo, locations, mode);

        return { host, payload };
    }

    function autoBootstrap() {
        document.querySelectorAll('[data-geo-widget]').forEach((el) => {
            mount(el).catch(() => {});
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', autoBootstrap);
    } else {
        autoBootstrap();
    }

    window.GeoLocationsWidget = { mount };
})(window, document);
