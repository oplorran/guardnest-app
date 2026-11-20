/* IG_LINK_V1 — Instagram do alvo no funil de WhatsApp.
 *
 * Módulo enxuto e autossuficiente (não depende do instagram-api.js do funil de
 * Instagram, que faz dezenas de chamadas e dispara lead/etapas daquele funil).
 *
 *   ZSIGLink.lookup(username)      -> perfil normalizado (1 chamada; 2 no fallback)
 *   ZSIGLink.leanFetch(profile)    -> salva no localStorage, PROGRESSIVAMENTE:
 *                                     instagram_following (1–2 páginas, ~100 pessoas)
 *                                     instagram_similar   (só se following < 10)
 *                                     instagram_data_owner = username do alvo
 *   ZSIGLink.pic(url) / ZSIGLink.picFallback(url) / ZSIGLink.initials(name)
 *
 * Usado por phone.html (tela "Instagram do alvo") e conversas.html (retomada +
 * render das pessoas reais). Mesmas rotas /api/insta/* do funil de Instagram.
 */
(function () {
    var API = '/api/insta';
    var WANT = 100;          // pessoas suficientes p/ a lista de conversas
    var MAX_PAGES = 4;       // páginas de 25 (realtime) -> ~100 pessoas em ~10s

    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function lsSet(k, v) { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) {} }

    async function getJson(url) {
        var r = await fetch(url, { credentials: 'same-origin' });
        if (r.status === 429) throw new Error('RATE_LIMIT_429');
        var j = null; try { j = await r.json(); } catch (e) {}
        if (!r.ok || !j || j.error) throw new Error((j && j.error) || ('HTTP ' + r.status));
        return j;
    }
    function unwrapUser(j) {
        return (j && j.user) || ((j && (j.pk || j.id || j.username)) ? j : null);
    }
    function fmt(u) {
        return {
            pk: String(u.pk || u.id || ''),
            username: u.username || '',
            full_name: u.full_name || '',
            profile_pic_url: u.has_anonymous_profile_picture ? '' : (u.profile_pic_url || (u.hd_profile_pic_url_info && u.hd_profile_pic_url_info.url) || u.profile_pic_url_hd || ''),
            is_private: !!u.is_private,
            is_verified: !!u.is_verified,
            is_business: !!(u.is_business || u.is_business_account)
        };
    }

    /* ── Lookup do perfil (userinfo_username -> fallback userid + userinfo) ── */
    async function lookup(username) {
        var u = String(username || '').replace(/^@+/, '').trim();
        if (!u) throw new Error('Username required');
        var user = null, lastErr = null;
        try {
            user = unwrapUser(await getJson(API + '/userinfo-username?username=' + encodeURIComponent(u)));
        } catch (e1) {
            lastErr = e1;
            if (!/429/.test(String(e1.message))) {
                try {
                    var jid = await getJson(API + '/userid?username=' + encodeURIComponent(u));
                    var id = (jid && (jid.data || jid.id || (jid.user && (jid.user.pk || jid.user.id)))) || null;
                    if (id) user = unwrapUser(await getJson(API + '/userinfo?userid=' + encodeURIComponent(String(id))));
                } catch (e2) { lastErr = e2; }
            }
        }
        if (!user) throw (lastErr || new Error('Profile not found'));
        var p = fmt(user);
        p.username = p.username || u;
        p.follower_count = user.follower_count || 0;
        p.following_count = user.following_count || 0;
        p.media_count = user.media_count || 0;
        return p;
    }

    /* ── Following (1–2 páginas) -> similar se faltar ── */
    async function followingPage(uid, cursor) {
        var url = API + '/userfollowing?username_or_id=' + encodeURIComponent(String(uid));
        if (cursor) url += (/^\d+$/.test(String(cursor)) ? '&max_id=' : '&pagination_token=') + encodeURIComponent(String(cursor));
        var j = await getJson(url);
        var arr = j.users || (j.data && (j.data.items || j.data.users)) || j.items || [];
        var next = j.next_max_id || (j.data && j.data.next_max_id) || j.pagination_token || (j.data && j.data.pagination_token) || null;
        return { users: Array.isArray(arr) ? arr : [], next: next };
    }
    async function similar(uid) {
        var j = await getJson(API + '/similarusers?userid=' + encodeURIComponent(String(uid)));
        var arr = j.users || j.data || j.items || [];
        return Array.isArray(arr) ? arr : [];
    }

    async function leanFetch(profile) {
        var uid = profile.pk || profile.id;
        var owner = String(profile.username || '').toLowerCase();
        var out = [], seen = {};
        lsSet('instagram_target_username', owner);
        if (uid && !profile.is_private) {
            var cursor = null;
            for (var pg = 0; pg < MAX_PAGES && out.length < WANT; pg++) {
                try {
                    var r = await followingPage(uid, cursor);
                    if (!r.users.length) break;
                    r.users.forEach(function (u) {
                        var f = fmt(u); var k = f.username.toLowerCase();
                        if (!k || seen[k]) return; seen[k] = 1; out.push(f);
                    });
                    lsSet('instagram_following', out);      // progressivo: o conversas já pode usar
                    lsSet('instagram_data_owner', owner);
                    if (!r.next) break;
                    cursor = r.next;
                } catch (e) {
                    if (/429/.test(String(e.message)) && pg === 0) { await sleep(1800); pg--; continue; }
                    break;
                }
            }
        }
        var sim = 0;
        if (uid && out.length < 10) {
            for (var a = 0; a < 2; a++) {
                try {
                    var s = await similar(uid);
                    if (s.length) { var fs = s.map(fmt).filter(function (x) { return x.username; }); lsSet('instagram_similar', fs); sim = fs.length; break; }
                } catch (e) { if (!/429/.test(String(e.message))) break; }
                await sleep(1200);
            }
        }
        lsSet('instagram_data_owner', owner);
        return { following: out.length, similar: sim };
    }

    /* ── Fotos ── */
    function pic(url) {
        if (!url) return '';
        if (/^data:|^\//.test(url)) return url;
        if (url.indexOf('images.weserv.nl') !== -1) return url;
        if (url.indexOf('cors.php') > -1 || url.indexOf('igapi') > -1) {
            var m = url.match(/[?&]url=(.+)$/i);
            if (m && m[1]) { var inner = m[1]; try { if (/%[0-9a-f]{2}/i.test(inner)) inner = decodeURIComponent(inner); } catch (e) {} url = inner; }
        }
        var clean = url.replace(/^https?:\/\//, '');
        return 'https://images.weserv.nl/?url=' + encodeURIComponent(clean) + (/\.heic/i.test(url) ? '&output=jpg' : '') + '&w=160&h=160&fit=cover';
    }
    function picFallback(url) {           // 2ª tentativa: nosso proxy
        if (!url || /^data:|^\//.test(url)) return '';
        return API + '/proxy-img?url=' + encodeURIComponent(url) + '&w=160';
    }
    function initials(name) {
        var n = String(name || 'U').trim(); var L = (n.charAt(0) || 'U').toUpperCase();
        var pal = [['#f09433', '#dc2743'], ['#4f46e5', '#06b6d4'], ['#0d9f6e', '#84cc16'], ['#ec4899', '#8b5cf6'], ['#f59e0b', '#ef4444'], ['#0ea5e9', '#22c55e']];
        var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
        var c = pal[h % pal.length];
        var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + c[0] + '"/><stop offset="1" stop-color="' + c[1] + '"/></linearGradient></defs><circle cx="50" cy="50" r="50" fill="url(#g)"/><text x="50" y="50" dy=".36em" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="46" font-weight="600" fill="#fff">' + L + '</text></svg>';
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }

    window.ZSIGLink = { lookup: lookup, leanFetch: leanFetch, pic: pic, picFallback: picFallback, initials: initials };
})();
