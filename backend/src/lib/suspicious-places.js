/**
 * Gerador determinístico de "locais suspeitos" perto da cidade REAL do visitante.
 *
 * Usado pelo Snap Map do funil Snapchat (snap-stalker). A mesma lógica existe
 * embutida em routes/insta-stalker.js (/geo-locations); aqui ela vive isolada
 * para o funil novo poder evoluir sem risco de mexer no funil que já fatura.
 *
 * Determinismo: seed = cidade|alvo|país. O mesmo alvo vê sempre os mesmos
 * lugares/horários em qualquer página do funil.
 *
 * Recência VAGA de propósito: nunca fixamos dia exato ("hoje"/"ontem"). O alvo
 * pode ter estado com o lead naquele dia — datas exatas quebram a credibilidade.
 */

// Só EN por enquanto (o funil Snapchat nasce em inglês). Ao localizar o funil,
// adicione as chaves de idioma aqui; idioma ausente cai em EN.
const PLACE_TEMPLATES = {
    en: [
        { type: 'hotel', icons: ['🏨'], names: ['Royal {city} Hotel', 'Sunset Plaza Hotel', '{city} Boutique Hotel', 'Grand Imperial Suites', 'Crystal {city} Inn'] },
        { type: 'motel', icons: ['🏩'], names: ['{city} Motor Inn', 'Roadside Express Motel', 'Sunset Motel', 'Downtown Motor Lodge'] },
        { type: 'bar', icons: ['🍸'], names: ['Sunset Lounge', 'Midnight Bar', 'The Velvet Room', '{city} Speakeasy', 'Skyline Rooftop'] },
        { type: 'restaurant', icons: ['🍽️'], names: ['The Hidden Bistro', 'Downtown Grill', 'Riverside Kitchen', 'Old Harbor Tavern'] },
        { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Neon Nightclub', 'Pulse {city}', 'After Hours Lounge'] },
        { type: 'address', icons: ['📍'], names: ['Unknown Address', 'Private Residence', 'Apt. Building'] },
    ],
};

const TAGS = {
    en: { latenight: '🌙 LATE NIGHT', frequent: '🔥 FREQUENT', hidden: '👻 GHOST MODE', weekend: '🍷 WEEKEND', recent: '⚡ RECENT' },
};

const LAST_SEEN = {
    en: ['Seen recently', 'Seen in recent weeks', 'Recurring activity', 'Frequent visits', 'Seen this month', 'Recurring pattern'],
};

const FALLBACK_CITY = { en: 'Your area' };

function makeRng(seedStr) {
    let seed = 0;
    for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
    return function rand() {
        seed = (seed + 0x6D2B79F5) >>> 0;
        let t = seed;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * @param {object} opts
 * @param {object|null} opts.geo   resultado de getDetailedGeoFromIP (city/state/lat/lon/...)
 * @param {string} opts.target     username-alvo (entra na seed)
 * @param {number} opts.count      quantos locais (4..12)
 * @param {string} opts.lang       idioma dos rótulos
 * @returns {{ geo: object, locations: object[] }}
 */
function generateSuspiciousPlaces({ geo, target = 'anon', count = 7, lang = 'en' } = {}) {
    const L = PLACE_TEMPLATES[lang] ? lang : 'en';
    const n = Math.max(4, Math.min(12, parseInt(count, 10) || 7));

    // Quando o IP não resolve a cidade, NÃO podemos injetar o rótulo genérico nos
    // nomes ("Your area Boutique Hotel" mataria a credibilidade). Nesse caso só
    // usamos templates de nome que não dependem de {city}.
    const hasRealCity = !!(geo && geo.city);
    const city = hasRealCity ? geo.city : (FALLBACK_CITY[L] || FALLBACK_CITY.en);
    const state = (geo && geo.state) || '';
    const country = (geo && geo.country_code) || '';
    const userLat = (geo && geo.latitude) != null ? geo.latitude : null;
    const userLon = (geo && geo.longitude) != null ? geo.longitude : null;

    const rand = makeRng(`${city}|${target}|${country}`);
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];

    const templates = PLACE_TEMPLATES[L];
    const tagSet = TAGS[L] || TAGS.en;
    const lastSeenSet = LAST_SEEN[L] || LAST_SEEN.en;

    const distribution = ['hotel', 'motel', 'bar', 'club', 'restaurant', 'address'];
    const usedNames = new Set();
    const locations = [];

    for (let i = 0; i < n; i++) {
        const typeWanted = distribution[i] || pick(distribution);
        const tpl = templates.find((t) => t.type === typeWanted) || pick(templates);

        const nameChoices = hasRealCity
            ? tpl.names
            : (tpl.names.filter((x) => !x.includes('{city}')).length ? tpl.names.filter((x) => !x.includes('{city}')) : tpl.names);

        let name;
        for (let attempt = 0; attempt < 5; attempt++) {
            name = pick(nameChoices).replace('{city}', city);
            if (!usedNames.has(name)) break;
        }
        usedNames.add(name);

        // Ângulo aleatório + distância 0.4–12 km a partir do ponto real do visitante.
        const angle = rand() * Math.PI * 2;
        const distanceKm = 0.4 + rand() * 11.6;
        let lat = null, lon = null, distanceLabel = null;
        if (userLat != null && userLon != null) {
            const dLat = (distanceKm / 111) * Math.sin(angle);
            const dLon = (distanceKm / (111 * Math.cos(userLat * Math.PI / 180))) * Math.cos(angle);
            lat = +(userLat + dLat).toFixed(6);
            lon = +(userLon + dLon).toFixed(6);
            distanceLabel = distanceKm < 1 ? `${Math.round(distanceKm * 1000)}m` : `${distanceKm.toFixed(1)} km`;
        }

        // Hora da visita: 60% madrugada (00-04), 25% noite (21-23), 15% tarde.
        const r = rand();
        let hour;
        if (r < 0.60) hour = Math.floor(rand() * 5);
        else if (r < 0.85) hour = 21 + Math.floor(rand() * 3);
        else hour = 14 + Math.floor(rand() * 6);
        const minute = Math.floor(rand() * 60);
        const timeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

        const visits = 1 + Math.floor(rand() * 11);
        const tags = [];
        if (hour < 5) tags.push(tagSet.latenight);
        if (visits >= 6) tags.push(tagSet.frequent);
        if (typeWanted === 'address') tags.push(tagSet.hidden);
        if (rand() < 0.20) tags.push(tagSet.weekend);
        if (rand() < 0.15) tags.push(tagSet.recent);

        locations.push({
            id: `loc_${i}_${Math.floor(rand() * 100000)}`,
            type: typeWanted,
            icon: pick(tpl.icons),
            name,
            lat, lon,
            visits,
            last_seen: pick(lastSeenSet),
            time_seen: timeLabel,
            distance_label: distanceLabel,
            tags,
            blurred: i >= 2, // os 2 primeiros ficam legíveis; o resto é o gancho do paywall
        });
    }

    return {
        geo: {
            city: hasRealCity ? city : '',
            state,
            country_code: country,
            lat: userLat,
            lon: userLon,
            timezone: (geo && geo.timezone) || null,
            has_real_geo: userLat != null && userLon != null,
        },
        locations,
    };
}

module.exports = { generateSuspiciousPlaces };
