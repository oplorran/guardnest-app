/**
 * aovivo-tv.js — Modo TV do painel /ao-vivo (carregado sob demanda).
 *  - Globo WebGL (three.js, import dinâmico): texturas dia/noite com terminador pela hora UTC
 *    real, luzes de cidade, atmosfera, pontos por cidade, pings de entrada, arcos de venda.
 *  - Fallback: globo 2D (d3-geo ortográfico em canvas) se WebGL/three falharem.
 *  - Cenas rotativas: globo → funil → campanhas → vendas do dia (← → troca, espaço pausa).
 *  - Tela de venda em tela cheia com confete.
 * Depende de window.AoVivoCore (helpers do painel) e window.AoVivoFX (confete).
 */
(function () {
  'use strict';
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
  const TEX_DAY = 'https://unpkg.com/three-globe@2.31.0/example/img/earth-blue-marble.jpg';
  const TEX_NIGHT = 'https://unpkg.com/three-globe@2.31.0/example/img/earth-night.jpg';
  const SERVER = [38.95, -77.45]; // Render (Virgínia)
  const SCENES = [{ id: 'globo', dur: 30 }, { id: 'funil', dur: 15 }, { id: 'campanhas', dur: 15 }, { id: 'vendas', dur: 15 }];

  const S = { open: false, mode: null, raf: 0, scene: 0, sceneT: 0, paused: false, clock: 0, lastAgg: null, lastD: null, saleTimer: 0 };
  const G = { THREE: null, renderer: null, scene: null, camera: null, globe: null, mat: null, points: null, fx: [], ready: false };
  const F = { d3: false, proj: null, path: null, grat: null, stars: null, pings: [], rot: -30, ctx: null, dpr: 1 };

  const $ = id => document.getElementById(id);
  const core = () => window.AoVivoCore;
  const reduced = () => !!window.AOVIVO_REDUCED;

  /* ───────── util ───────── */
  function latLonToVec3(T, lat, lon, r) {
    const phi = lat * Math.PI / 180, lam = lon * Math.PI / 180;
    return new T.Vector3(r * Math.cos(phi) * Math.cos(lam), r * Math.sin(phi), -r * Math.cos(phi) * Math.sin(lam));
  }
  // Ponto subsolar (lat = declinação, lon pela hora UTC) → vetor no espaço do globo.
  function sunDir(T) {
    const now = new Date();
    const start = Date.UTC(now.getUTCFullYear(), 0, 0);
    const doy = Math.floor((now.getTime() - start) / 86400000);
    const decl = -23.44 * Math.cos(2 * Math.PI * (doy + 10) / 365);
    const utcH = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
    const lon = -(utcH - 12) * 15;
    return latLonToVec3(T, decl, lon, 1).normalize();
  }
  function glowTexture(T) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    const t = new T.CanvasTexture(c); return t;
  }
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }

  /* ───────── WebGL ───────── */
  async function initGL() {
    const canvas = $('tvGl');
    const T = await import(THREE_URL);
    G.THREE = T;
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(innerWidth, innerHeight, false);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 100);
    camera.position.set(0.9, 0.25, 3.05); camera.lookAt(0.55, 0, 0);
    const globe = new T.Group(); scene.add(globe);
    const loader = new T.TextureLoader(); loader.setCrossOrigin('anonymous');
    const [day, night] = await Promise.all([
      new Promise((res, rej) => loader.load(TEX_DAY, res, undefined, rej)),
      new Promise((res, rej) => loader.load(TEX_NIGHT, res, undefined, rej)),
    ]);
    day.colorSpace = T.SRGBColorSpace; night.colorSpace = T.SRGBColorSpace;
    day.anisotropy = 4; night.anisotropy = 4;
    const mat = new T.ShaderMaterial({
      uniforms: { dayTex: { value: day }, nightTex: { value: night }, sunDir: { value: sunDir(T) } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; void main(){ vUv=uv; vN=normalize(normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform sampler2D dayTex; uniform sampler2D nightTex; uniform vec3 sunDir; varying vec2 vUv; varying vec3 vN;
        void main(){ float c=dot(vN, normalize(sunDir)); float t=smoothstep(-0.10,0.25,c);
          vec3 d=texture2D(dayTex,vUv).rgb; vec3 n=texture2D(nightTex,vUv).rgb;
          vec3 col=mix(n*1.7, d*1.0, t); gl_FragColor=vec4(col,1.0); }`,
    });
    const sphere = new T.Mesh(new T.SphereGeometry(1, 72, 72), mat); globe.add(sphere);
    const atmo = new T.Mesh(new T.SphereGeometry(1.08, 64, 64), new T.ShaderMaterial({
      side: T.BackSide, blending: T.AdditiveBlending, transparent: true, depthWrite: false,
      vertexShader: `varying vec3 vN; void main(){ vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `varying vec3 vN; void main(){ float i=pow(0.68 - dot(vN, vec3(0.0,0.0,1.0)), 3.2); gl_FragColor=vec4(0.49,0.42,1.0,1.0)*i*1.4; }`,
    }));
    scene.add(atmo);
    // estrelas
    const starGeo = new T.BufferGeometry(); const sp = [];
    for (let i = 0; i < 1400; i++) { const v = new T.Vector3().randomDirection().multiplyScalar(40 + Math.random() * 30); sp.push(v.x, v.y, v.z); }
    starGeo.setAttribute('position', new T.Float32BufferAttribute(sp, 3));
    scene.add(new T.Points(starGeo, new T.PointsMaterial({ color: 0xffffff, size: 0.09, sizeAttenuation: true, transparent: true, opacity: 0.75 })));
    const points = new T.Group(); globe.add(points);
    Object.assign(G, { renderer, scene, camera, globe, mat, points, glow: glowTexture(T), ready: true });
    window.addEventListener('resize', onResize);
  }
  function onResize() {
    if (G.ready) { G.renderer.setSize(innerWidth, innerHeight, false); G.camera.aspect = innerWidth / innerHeight; G.camera.updateProjectionMatrix(); }
    if (S.mode === '2d') resize2D();
  }
  function setPointsGL(pts) {
    const T = G.THREE; if (!T) return;
    while (G.points.children.length) { const c = G.points.children.pop(); c.geometry && c.geometry.dispose && c.geometry.dispose(); c.material && c.material.dispose && c.material.dispose(); }
    for (const p of pts) {
      const ch = core().pointChan(p.funnels); const hex = core().chanHex(ch === 'mx' ? 'ot' : ch);
      const pos = latLonToVec3(T, p.lat, p.lon, 1.006);
      const dot = new T.Mesh(new T.SphereGeometry(0.006 + Math.sqrt(p.n) * 0.004, 10, 10), new T.MeshBasicMaterial({ color: hex }));
      dot.position.copy(pos); G.points.add(dot);
      const sp = new T.Sprite(new T.SpriteMaterial({ map: G.glow, color: hex, transparent: true, opacity: 0.9, depthWrite: false, blending: T.AdditiveBlending }));
      const sz = 0.06 + Math.sqrt(p.n) * 0.035; sp.scale.set(sz, sz, 1); sp.position.copy(pos.clone().multiplyScalar(1.004)); G.points.add(sp);
      if (p.stuck) { const ring = new T.Mesh(new T.RingGeometry(0.018, 0.022, 32), new T.MeshBasicMaterial({ color: 0xff5c6c, side: T.DoubleSide, transparent: true, opacity: .9 })); ring.position.copy(pos.clone().multiplyScalar(1.003)); ring.lookAt(pos.clone().multiplyScalar(2)); G.points.add(ring); }
    }
  }
  function pingGL(lat, lon, hex, gold) {
    const T = G.THREE; if (!T || reduced()) return;
    const pos = latLonToVec3(T, lat, lon, 1.004);
    const ring = new T.Mesh(new T.RingGeometry(gold ? 0.012 : 0.008, gold ? 0.018 : 0.011, 40), new T.MeshBasicMaterial({ color: hex, side: T.DoubleSide, transparent: true, opacity: 1, depthWrite: false }));
    ring.position.copy(pos); ring.lookAt(pos.clone().multiplyScalar(2)); G.globe.add(ring);
    G.fx.push({ obj: ring, t0: performance.now(), dur: gold ? 2600 : 2000, kind: 'ping', gold });
    if (gold) arcGL(lat, lon, hex);
  }
  function arcGL(lat, lon, hex) {
    const T = G.THREE; if (!T) return;
    const a = latLonToVec3(T, lat, lon, 1.004), b = latLonToVec3(T, SERVER[0], SERVER[1], 1.004);
    const dist = a.distanceTo(b);
    const mid = a.clone().add(b).normalize().multiplyScalar(1 + Math.min(0.9, dist * 0.45));
    const curve = new T.QuadraticBezierCurve3(a, mid, b);
    const pts = curve.getPoints(90);
    const geo = new T.BufferGeometry().setFromPoints(pts); geo.setDrawRange(0, 0);
    const line = new T.Line(geo, new T.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.95 }));
    G.globe.add(line);
    const head = new T.Sprite(new T.SpriteMaterial({ map: G.glow, color: hex, transparent: true, depthWrite: false, blending: T.AdditiveBlending })); head.scale.set(0.09, 0.09, 1); G.globe.add(head);
    G.fx.push({ obj: line, head, pts, t0: performance.now(), dur: 1600, hold: 1500, fade: 800, kind: 'arc' });
  }
  function stepFX(now) {
    const T = G.THREE; const keep = [];
    for (const f of G.fx) {
      const k = (now - f.t0) / f.dur;
      if (f.kind === 'ping') {
        if (k >= 1) { G.globe.remove(f.obj); f.obj.geometry.dispose(); f.obj.material.dispose(); continue; }
        const s = 1 + k * (f.gold ? 9 : 6); f.obj.scale.set(s, s, 1); f.obj.material.opacity = 1 - k; keep.push(f);
      } else if (f.kind === 'arc') {
        const total = f.dur + f.hold + f.fade; const e = now - f.t0;
        if (e >= total) { G.globe.remove(f.obj); G.globe.remove(f.head); f.obj.geometry.dispose(); f.obj.material.dispose(); f.head.material.dispose(); continue; }
        const kk = Math.min(1, e / f.dur); const ee = 1 - Math.pow(1 - kk, 3);
        f.obj.geometry.setDrawRange(0, Math.max(2, Math.floor(ee * f.pts.length)));
        const hp = f.pts[Math.min(f.pts.length - 1, Math.floor(ee * (f.pts.length - 1)))]; f.head.position.copy(hp);
        if (e > f.dur + f.hold) { const fo = 1 - (e - f.dur - f.hold) / f.fade; f.obj.material.opacity = 0.95 * fo; f.head.material.opacity = fo; }
        keep.push(f);
      }
    }
    G.fx = keep;
  }
  function loopGL(now) {
    if (!S.open) return;
    S.raf = requestAnimationFrame(loopGL);
    if (!G.ready) return;
    if (!S.paused) G.globe.rotation.y += reduced() ? 0.00015 : 0.0011;
    G.mat.uniforms.sunDir.value = sunDir(G.THREE);
    stepFX(now);
    G.renderer.render(G.scene, G.camera);
  }

  /* ───────── Fallback 2D (d3-geo) ───────── */
  async function init2D() {
    if (!F.d3) { await loadScript('https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js'); F.d3 = true; }
    resize2D();
  }
  function resize2D() {
    const c = $('tvCanvas'); F.dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(innerWidth * F.dpr); c.height = Math.round(innerHeight * F.dpr); F.ctx = c.getContext('2d');
    F.stars = Array.from({ length: 260 }, () => [Math.random() * innerWidth, Math.random() * innerHeight, Math.random() * 1.4 + .3, Math.random() * .6 + .2]);
    if (F.d3) { F.proj = d3.geoOrthographic().clipAngle(90); F.path = d3.geoPath(F.proj, F.ctx); F.grat = d3.geoGraticule10(); }
  }
  function loop2D() {
    if (!S.open) return;
    S.raf = requestAnimationFrame(loop2D);
    const ctx = F.ctx; if (!ctx || !F.proj) return;
    const w = innerWidth, h = innerHeight; ctx.setTransform(F.dpr, 0, 0, F.dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    for (const s of F.stars) { ctx.globalAlpha = s[3]; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s[0], s[1], s[2], 0, 6.283); ctx.fill(); } ctx.globalAlpha = 1;
    const R = Math.min(w, h) * 0.40, cx = w * 0.64, cy = h * 0.52;
    if (!S.paused) F.rot += reduced() ? 0.01 : 0.06;
    F.proj.scale(R).translate([cx, cy]).rotate([F.rot, -18]);
    let g = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.22); g.addColorStop(0, 'rgba(124,107,255,.42)'); g.addColorStop(.6, 'rgba(124,107,255,.08)'); g.addColorStop(1, 'rgba(124,107,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, 6.283); ctx.fill();
    g = ctx.createRadialGradient(cx - R * .35, cy - R * .4, R * .1, cx, cy, R); g.addColorStop(0, '#141a30'); g.addColorStop(1, '#070912');
    ctx.beginPath(); F.path({ type: 'Sphere' }); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(168,147,255,.45)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.beginPath(); F.path(F.grat); ctx.strokeStyle = 'rgba(255,255,255,.045)'; ctx.lineWidth = .6; ctx.stroke();
    const geo = core().worldGeo(); if (geo) { ctx.beginPath(); F.path(geo); ctx.fillStyle = '#232a44'; ctx.fill(); ctx.strokeStyle = 'rgba(180,190,255,.22)'; ctx.lineWidth = .7; ctx.stroke(); }
    const center = [-F.rot, 18];
    const pts = S.lastAgg ? S.lastAgg.points : [];
    for (const p of pts) {
      if (d3.geoDistance([p.lon, p.lat], center) > 1.52) continue;
      const xy = F.proj([p.lon, p.lat]); if (!xy) continue;
      const ch = core().pointChan(p.funnels); const col = core().chanHex(ch === 'mx' ? 'ot' : ch); const r = 4 + Math.sqrt(p.n) * 3.2;
      g = ctx.createRadialGradient(xy[0], xy[1], 0, xy[0], xy[1], r * 3); g.addColorStop(0, col + 'aa'); g.addColorStop(1, col + '00'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(xy[0], xy[1], r * 3, 0, 6.283); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(xy[0], xy[1], r, 0, 6.283); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.5; ctx.stroke();
      if (p.n > 1) { ctx.fillStyle = '#fff'; ctx.font = '800 11px Inter,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.n, xy[0], xy[1]); }
    }
    const now = performance.now(); F.pings = F.pings.filter(p => now - p.t < 2400);
    for (const p of F.pings) {
      if (d3.geoDistance([p.lon, p.lat], center) > 1.52) continue;
      const xy = F.proj([p.lon, p.lat]); if (!xy) continue; const k = (now - p.t) / 2400;
      ctx.strokeStyle = p.color; ctx.globalAlpha = (1 - k) * (p.gold ? 1 : .8); ctx.lineWidth = p.gold ? 3 : 2; ctx.beginPath(); ctx.arc(xy[0], xy[1], 6 + k * (p.gold ? 70 : 40), 0, 6.283); ctx.stroke(); ctx.globalAlpha = 1;
    }
  }

  /* ───────── cenas ───────── */
  function setScene(i, manual) {
    S.scene = ((i % SCENES.length) + SCENES.length) % SCENES.length; S.sceneT = performance.now();
    const id = SCENES[S.scene].id;
    document.querySelectorAll('.tvscene').forEach(el => el.classList.toggle('on', el.dataset.scene === id));
    $('tv').classList.toggle('dim', id !== 'globo');
    $('tvDots').innerHTML = SCENES.map((s, j) => `<i class="${j === S.scene ? 'on' : ''}" title="${s.id}"></i>`).join('');
    if (manual) S.paused = false;
    if (S.lastAgg) renderScenes(S.lastAgg, S.lastD);
  }
  function tickScenes() {
    if (!S.open) return;
    const sc = SCENES[S.scene];
    if (!S.paused && performance.now() - S.sceneT > sc.dur * 1000 && !$('tvSale').classList.contains('on')) setScene(S.scene + 1);
    const n = new Date();
    $('tvClock').textContent = n.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('tvDate').textContent = n.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    $('tvPause').style.display = S.paused ? 'inline-flex' : 'none';
  }
  function renderScenes(agg, d) {
    const C = core();
    const id = SCENES[S.scene].id;
    if (id === 'funil') $('tvSceneFunil').querySelector('.body').innerHTML = C.funnelHtml(agg, d) || `<div class="empty">Ninguém no funil agora</div>`;
    if (id === 'campanhas') $('tvSceneCamp').querySelector('.body').innerHTML = C.campaignsHtml(agg, 8) || `<div class="empty">Sem campanhas com UTM agora</div>`;
    if (id === 'vendas') {
      const list = (d.purchases || []).slice(0, 9);
      $('tvSceneVendas').querySelector('.body').innerHTML = (list.length ? list.map(p => `<div class="tvsale-row"><span class="t">${C.hhmm(p.t)}</span><span class="v">${C.usd(p.value)}</span>${C.ftag(p.funnel)}<span class="m">${C.where(p, true)}</span><span class="m">${C.esc(p.product || '')}</span></div>`).join('') : `<div class="empty">Nenhuma venda nas últimas 24h</div>`);
      $('tvSceneVendas').querySelector('.tot').innerHTML = `${d.sales_24h.n} ${d.sales_24h.n === 1 ? 'venda' : 'vendas'} · <b>${C.usd(d.sales_24h.value)}</b> nas últimas 24h`;
    }
  }

  /* ───────── API ───────── */
  async function open() {
    if (S.open) return;
    const el = $('tv'); el.classList.add('open'); S.open = true;
    try { await el.requestFullscreen(); } catch (_) {}
    if (!S.mode) {
      try { await initGL(); S.mode = 'gl'; $('tvGl').style.display = 'block'; $('tvCanvas').style.display = 'none'; }
      catch (e) { console.warn('[tv] WebGL indisponível, usando 2D:', e && e.message); S.mode = '2d'; $('tvGl').style.display = 'none'; $('tvCanvas').style.display = 'block'; await init2D(); }
    }
    if (S.mode === '2d') resize2D();
    cancelAnimationFrame(S.raf);
    (S.mode === 'gl' ? loopGL : loop2D)(performance.now());
    setScene(0, true);
    clearInterval(S.clock); S.clock = setInterval(tickScenes, 500);
    document.addEventListener('keydown', onKey);
    if (S.lastAgg) render(S.lastAgg, S.lastD);
  }
  function close(exitFs) {
    if (!S.open) return;
    S.open = false; $('tv').classList.remove('open'); cancelAnimationFrame(S.raf); clearInterval(S.clock);
    document.removeEventListener('keydown', onKey);
    if (exitFs !== false && document.fullscreenElement) { try { document.exitFullscreen(); } catch (_) {} }
  }
  function onKey(e) {
    if (!S.open) return;
    if (e.key === 'ArrowRight') setScene(S.scene + 1, true);
    else if (e.key === 'ArrowLeft') setScene(S.scene - 1, true);
    else if (e.key === ' ') { e.preventDefault(); S.paused = !S.paused; }
  }
  function render(agg, d) {
    S.lastAgg = agg; S.lastD = d;
    if (!S.open) return;
    const C = core();
    window.AoVivoFX.odo($('tvN'), agg.total);
    $('tvPills').innerHTML = Object.entries(agg.by_funnel).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([f, n]) => `<span class="pill ${C.chan(f)}">${C.fIcon(f)} ${C.esc(C.flabel(f))} <b>${n}</b></span>`).join('');
    window.AoVivoFX.odo($('tvOffer'), agg.offer); window.AoVivoFX.odo($('tvStuck'), agg.stuck);
    $('tvSales').textContent = `${d.sales_30m.n}${d.sales_30m.n ? ' · ' + C.usd(d.sales_30m.value) : ''}`;
    $('tvCc').textContent = agg.by_country.filter(c => c.cc !== '??').length;
    const evs = d.events.filter(C.evPasses).slice(0, 7);
    $('tvTicker').innerHTML = evs.map(e => { const buy = C.isBuy(e.event); const lbl = C.eventLabel(e.event); return `<div class="tk ${buy ? 'buy' : ''}"><span class="${buy ? 'tag buy' : C.isHot(e.event) ? 'tag hot' : 'tag'}">${buy ? C.ic('dollar', 's') + ' ' : ''}${C.esc(lbl)}${buy && e.value ? ' · ' + C.usd(e.value) : ''}</span>${C.ftag(e.funnel)}<span class="m">${C.where(e, true)}</span><span class="m">${C.hhmmss(e.t)}</span></div>`; }).join('');
    if (S.mode === 'gl' && G.ready) setPointsGL(agg.points);
    renderScenes(agg, d);
  }
  function ping(lat, lon, hex, gold) {
    if (!S.open || lat == null) return;
    if (S.mode === 'gl') pingGL(lat, lon, hex, gold);
    else { F.pings.push({ lat, lon, color: hex, gold, t: performance.now() }); if (F.pings.length > 40) F.pings.shift(); }
  }
  function sale(e) {
    if (!S.open) return;
    const C = core();
    const el = $('tvSale');
    $('tvSaleVal').textContent = e.value ? C.usd(e.value) : 'Venda';
    $('tvSaleMeta').innerHTML = `${C.ftag(e.funnel)} <span class="m">${C.where(e, false)}</span>${e.product ? `<span class="m">· ${C.esc(e.product)}</span>` : ''}`;
    el.classList.add('on');
    window.AoVivoFX.confettiCanvas($('tvConf'), 3500);
    if (e.lat != null) ping(e.lat, e.lon, '#f5c542', true);
    clearTimeout(S.saleTimer); S.saleTimer = setTimeout(() => el.classList.remove('on'), 6500);
  }

  window.AoVivoTV = { open, close, toggle: () => (S.open ? close() : open()), isOpen: () => S.open, render, ping, sale, setScene, pause: () => { S.paused = !S.paused; } };
})();
