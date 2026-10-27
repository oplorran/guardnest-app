/**
 * aovivo-fx.js — efeitos do painel /ao-vivo (sem dependências além do Leaflet já carregado).
 *  - Odômetro de dígitos (odo)
 *  - FLIP em listas que reordenam (flipRender)
 *  - Arcos animados no mapa Leaflet (Arcs)
 *  - Camada de calor por densidade (Heat)
 *  - Sankey animado com gotas (Sankey)
 *  - Confete (confetti)
 * Tudo respeita window.AOVIVO_REDUCED (prefers-reduced-motion / preferência do usuário).
 */
(function () {
  'use strict';
  const reduced = () => !!window.AOVIVO_REDUCED;

  /* ───────── Odômetro ───────── */
  // odo(el, value): cada dígito é uma roda 0–9 que gira até o novo valor.
  function odo(el, value) {
    if (!el) return;
    el.classList.remove('skel');
    const s = String(value);
    if (el.dataset.v === s) return;
    const prev = el.dataset.v;
    el.dataset.v = s;
    if (reduced() || prev == null || prev.length !== s.length || !/^\d+$/.test(s)) {
      el.innerHTML = [...s].map(ch => /\d/.test(ch)
        ? `<span class="od"><span class="odw" style="transform:translateY(-${ch}em)">${'0123456789'.split('').join('<br>')}</span></span>`
        : `<span class="odx">${ch}</span>`).join('');
      return;
    }
    const wheels = el.querySelectorAll('.odw');
    [...s].forEach((ch, i) => { const w = wheels[i]; if (w) w.style.transform = `translateY(-${ch}em)`; });
  }

  /* ───────── FLIP ───────── */
  // flipRender(container, renderFn): grava posição dos filhos [data-k], renderiza, anima o deslocamento.
  function flipRender(container, render) {
    if (!container) return;
    const before = new Map();
    if (!reduced()) container.querySelectorAll('[data-k]').forEach(el => before.set(el.dataset.k, el.getBoundingClientRect()));
    render();
    if (reduced() || !before.size) return;
    container.querySelectorAll('[data-k]').forEach(el => {
      const b = before.get(el.dataset.k);
      if (!b) { el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' }); return; }
      const a = el.getBoundingClientRect();
      const dx = b.left - a.left, dy = b.top - a.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  }

  /* ───────── Arcos no mapa ───────── */
  // Curva em lat/lon com "barriga" para o norte; o Leaflet reprojeta no zoom.
  function arcPoints(a, b, n, lift) {
    n = n || 42; lift = lift == null ? 0.22 : lift;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([a[0] + (b[0] - a[0]) * t + Math.sin(Math.PI * t) * d * lift, a[1] + (b[1] - a[1]) * t]);
    }
    return pts;
  }
  const Arcs = {
    map: null, live: [], lastEntry: 0,
    init(map) { this.map = map; },
    // draw(from, to, {color, gold}) — desenha o arco "crescendo" e um cometa percorrendo; some sozinho.
    draw(from, to, opt) {
      if (!this.map || reduced() || from[0] == null || to[0] == null) return;
      opt = opt || {};
      const gold = !!opt.gold;
      const color = opt.color || (gold ? '#f5c542' : '#7c6bff');
      const pts = arcPoints(from, to, 42, gold ? 0.28 : 0.2);
      const glow = gold ? L.polyline(pts, { color, weight: 9, opacity: 0.18, className: 'arc arc-glow', interactive: false }).addTo(this.map) : null;
      const line = L.polyline(pts, { color, weight: gold ? 2.4 : 1.4, opacity: gold ? 0.95 : 0.6, className: 'arc' + (gold ? ' gold' : ''), interactive: false }).addTo(this.map);
      [line, glow].forEach(l => { if (l && l._path) { l._path.setAttribute('pathLength', '100'); } });
      const head = L.circleMarker(pts[0], { radius: gold ? 4.5 : 2.5, color: '#fff', weight: gold ? 2 : 1, fillColor: color, fillOpacity: 1, interactive: false, className: 'arc-head' }).addTo(this.map);
      const t0 = performance.now(), dur = gold ? 1500 : 1100, hold = gold ? 1400 : 500, fade = 700;
      const map = this.map;
      const tick = (t) => {
        const k = Math.min(1, (t - t0) / dur);
        const e = 1 - Math.pow(1 - k, 3);
        const idx = Math.min(pts.length - 1, Math.floor(e * (pts.length - 1)));
        try { head.setLatLng(pts[idx]); } catch (_) {}
        if (k < 1) requestAnimationFrame(tick);
        else {
          setTimeout(() => {
            [line, glow, head].forEach(l => { if (l && l._path) { l._path.style.transition = `opacity ${fade}ms`; l._path.style.opacity = '0'; } });
            setTimeout(() => { [line, glow, head].forEach(l => { if (l) try { map.removeLayer(l); } catch (_) {} }); }, fade + 50);
          }, hold);
        }
      };
      requestAnimationFrame(tick);
    },
    // Arco de entrada (visitante → servidor): limitado a 1 a cada 250 ms para não virar teia.
    entry(from, to, color) {
      const now = Date.now();
      if (now - this.lastEntry < 250) return;
      this.lastEntry = now;
      this.draw(from, to, { color, gold: false });
    },
  };

  /* ───────── Calor (densidade) ───────── */
  const Heat = {
    map: null, canvas: null, ctx: null, on: false, points: [],
    init(map) {
      this.map = map;
      const c = L.DomUtil.create('canvas', 'heat-canvas', map.getPanes().overlayPane);
      c.style.position = 'absolute'; c.style.pointerEvents = 'none'; c.style.display = 'none';
      this.canvas = c; this.ctx = c.getContext('2d');
      map.on('move zoom viewreset resize', () => { if (this.on) this.draw(this.points); });
    },
    set(on) {
      this.on = !!on;
      if (this.canvas) this.canvas.style.display = this.on ? 'block' : 'none';
      const mp = this.map && this.map.getPane('markerPane'); if (mp) mp.style.display = this.on ? 'none' : '';
      if (this.on) this.draw(this.points);
    },
    draw(points) {
      this.points = points || [];
      if (!this.on || !this.map) return;
      const map = this.map, size = map.getSize(), dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = this.canvas, ctx = this.ctx;
      c.width = size.x * dpr; c.height = size.y * dpr; c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
      L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, size.x, size.y);
      ctx.globalCompositeOperation = 'lighter';
      const z = map.getZoom();
      for (const p of this.points) {
        const pt = map.latLngToContainerPoint([p.lat, p.lon]);
        const r = (26 + Math.sqrt(p.n) * 16) * (0.8 + z * 0.12);
        let ig = 0, wa = 0; for (const f in (p.funnels || {})) { if (f.startsWith('insta')) ig += p.funnels[f]; else if (f.startsWith('whatsapp')) wa += p.funnels[f]; }
        const col = ig && wa ? [124, 107, 255] : ig ? [255, 77, 141] : wa ? [34, 201, 138] : [124, 107, 255];
        const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r);
        const a = Math.min(0.85, 0.35 + Math.sqrt(p.n) * 0.12);
        g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${a})`);
        g.addColorStop(0.45, `rgba(${col[0]},${col[1]},${col[2]},${a * 0.35})`);
        g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2); ctx.fill();
        if (p.stuck) { ctx.strokeStyle = 'rgba(255,92,108,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(pt.x, pt.y, 10 + Math.sqrt(p.n) * 3, 0, Math.PI * 2); ctx.stroke(); }
      }
      ctx.globalCompositeOperation = 'source-over';
    },
  };

  /* ───────── Sankey ───────── */
  // Sankey.render(svg, { steps:[{label}], reached:[n0..], drops:[d0..], active:[a0..], sold, colorHex })
  // reached[i] = quantos chegaram à etapa i; drops[i] = quantos pararam na etapa i e saíram;
  // active[i] = quantos estão na etapa i agora. Links i→i+1 = reached[i+1]. Gotas = <animateMotion>.
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const Sankey = {
    render(svg, m) {
      if (!svg) return;
      const W = Math.max(600, svg.clientWidth || 900), H = 230;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const steps = m.steps.concat([{ label: 'Venda', venda: true }]);
      const n = steps.length;
      const reached = m.reached.concat([m.sold || 0]);
      const padL = 10, padR = 10, nodeW = 14, top = 26, bottom = 56, innerH = H - top - bottom;
      const colW = (W - padL - padR - nodeW) / (n - 1);
      const max = Math.max(1, ...reached);
      const hOf = v => Math.max(v > 0 ? 6 : 2, (v / max) * innerH);
      const x = i => padL + i * colW;
      const nodes = steps.map((s, i) => ({ x: x(i), h: hOf(reached[i]), y: top + (innerH - hOf(reached[i])) / 2, v: reached[i], s }));
      const col = m.colorHex || '#7c6bff';
      let defs = '', links = '', drops = '', nodesHtml = '', labels = '';
      const uid = 'sk' + Math.random().toString(36).slice(2, 7);
      for (let i = 0; i < n - 1; i++) {
        const a = nodes[i], b = nodes[i + 1];
        const v = reached[i + 1];
        if (v <= 0) {
          // sem passagem: linha fina tracejada
          links += `<path d="M${a.x + nodeW},${a.y + a.h / 2} C${a.x + nodeW + colW * .5},${a.y + a.h / 2} ${b.x - colW * .5},${b.y + b.h / 2} ${b.x},${b.y + b.h / 2}" fill="none" stroke="var(--bd2)" stroke-width="1.5" stroke-dasharray="4 5"/>`;
          continue;
        }
        const w = Math.max(2, (v / max) * innerH);
        const ay = a.y + a.h / 2, by = b.y + b.h / 2;
        const id = `${uid}-l${i}`;
        const d = `M${a.x + nodeW},${ay} C${a.x + nodeW + colW * .5},${ay} ${b.x - colW * .5},${by} ${b.x},${by}`;
        const lc = steps[i + 1].venda ? '#f5c542' : col;
        defs += `<path id="${id}" d="${d}" fill="none"/>`;
        links += `<use href="#${id}" stroke="${lc}" stroke-opacity=".18" stroke-width="${w}" stroke-linecap="butt"/>`;
        links += `<use href="#${id}" stroke="${lc}" stroke-opacity=".55" stroke-width="1.2"/>`;
        // % de passagem no meio do link
        const pct = reached[i] > 0 ? Math.round(100 * v / reached[i]) : 0;
        labels += `<text x="${a.x + nodeW + colW / 2}" y="${(ay + by) / 2 - w / 2 - 6}" text-anchor="middle" class="sk-pct">${pct}%</text>`;
        if (!reduced()) {
          const k = Math.min(5, Math.max(1, Math.round(v / 2)));
          for (let j = 0; j < k; j++) {
            drops += `<circle r="${steps[i + 1].venda ? 3.6 : 3}" fill="${lc}" class="sk-drop"><animateMotion dur="${(2.2 + (j % 3) * .35).toFixed(2)}s" repeatCount="indefinite" begin="${(-j * 0.6).toFixed(2)}s"><mpath href="#${id}"/></animateMotion></circle>`;
          }
        }
      }
      // nós + vazamento (saiu nesta etapa)
      nodes.forEach((nd, i) => {
        const venda = !!nd.s.venda;
        nodesHtml += `<rect x="${nd.x}" y="${nd.y}" width="${nodeW}" height="${nd.h}" rx="4" fill="${venda ? '#f5c542' : col}" opacity="${nd.v ? .95 : .25}"/>`;
        labels += `<text x="${nd.x + nodeW / 2}" y="${H - bottom + 18}" text-anchor="middle" class="sk-n">${nd.v}</text>`;
        labels += `<text x="${nd.x + nodeW / 2}" y="${H - bottom + 32}" text-anchor="middle" class="sk-l">${esc(nd.s.label)}</text>`;
        const drop = (m.drops && m.drops[i]) || 0, act = (m.active && m.active[i]) || 0;
        if (!venda && drop > 0) {
          const dw = Math.max(2, (drop / max) * innerH * .6);
          const sx = nd.x + nodeW / 2, sy = nd.y + nd.h;
          links += `<path d="M${sx},${sy} C${sx},${sy + 18} ${sx + 10},${H - bottom - 4} ${sx + 16},${H - bottom - 2}" fill="none" stroke="#ff5c6c" stroke-opacity=".35" stroke-width="${dw}" stroke-linecap="round"/>`;
          labels += `<text x="${sx + 22}" y="${H - bottom - 4}" class="sk-drop-l">−${drop} saíram</text>`;
        }
        if (!venda && act > 0) labels += `<text x="${nd.x + nodeW / 2}" y="${nd.y - 6}" text-anchor="middle" class="sk-act">${act} agora</text>`;
      });
      svg.innerHTML = `<defs>${defs}</defs>${links}${nodesHtml}${drops}${labels}`;
    },
  };

  /* ───────── Confete ───────── */
  // confetti(container, opts) — DOM leve; para tela cheia use confettiCanvas(canvas).
  function confetti(container, n) {
    if (!container || reduced()) return;
    const cols = ['#f5c542', '#ffd978', '#a893ff', '#22c98a', '#ff4d8d', '#fff'];
    n = n || 26;
    for (let i = 0; i < n; i++) {
      const s = document.createElement('i'); s.className = 'confetti';
      s.style.setProperty('--x', (5 + Math.random() * 90) + '%'); s.style.setProperty('--dx', ((Math.random() - .5) * 120) + 'px'); s.style.setProperty('--c', cols[i % cols.length]); s.style.animationDelay = (Math.random() * .25) + 's';
      container.appendChild(s); setTimeout(() => s.remove(), 1700);
    }
  }
  // Tela cheia: sistema de partículas simples em canvas por ~3s.
  function confettiCanvas(canvas, ms) {
    if (!canvas || reduced()) return;
    ms = ms || 3000;
    const ctx = canvas.getContext('2d'); const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr; canvas.style.display = 'block';
    const cols = ['#f5c542', '#ffd978', '#a893ff', '#22c98a', '#ff4d8d', '#ffffff', '#38bdf8'];
    const P = Array.from({ length: 220 }, () => ({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .5, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 4, r: 4 + Math.random() * 6, a: Math.random() * Math.PI, va: (Math.random() - .5) * .3, c: cols[Math.floor(Math.random() * cols.length)] }));
    const t0 = performance.now();
    const tick = (t) => {
      const k = (t - t0) / ms;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, innerWidth, innerHeight);
      ctx.globalAlpha = k > .8 ? Math.max(0, 1 - (k - .8) / .2) : 1;
      for (const p of P) { p.x += p.vx; p.y += p.vy; p.vy += .03; p.a += p.va; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 3, p.r, p.r * .6); ctx.restore(); }
      if (k < 1) requestAnimationFrame(tick); else { ctx.clearRect(0, 0, innerWidth, innerHeight); canvas.style.display = 'none'; }
    };
    requestAnimationFrame(tick);
  }

  window.AoVivoFX = { odo, flipRender, Arcs, Heat, Sankey, confetti, confettiCanvas, arcPoints };
})();
