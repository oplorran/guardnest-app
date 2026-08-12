/**
 * ZS World-Map Background — fundo de "rastreio" na tela que pede o número do alvo.
 *
 * Cria um mapa-múndi escuro (estático, sem interação) atrás do conteúdo, com um
 * "pin" pulsante que recentra no país do DDI selecionado (sensação de "região
 * identificada"). Inspirado no painel do concorrente, mas leve e autocontido:
 *   - Usa Leaflet + tiles CARTO dark (sem API key). Se o Leaflet/tiles não
 *     carregarem, o fundo escuro permanece — degradação graciosa.
 *   - Injeta o próprio CSS e a própria <div> (o HTML só precisa incluir este
 *     script + o Leaflet). Não interfere no funil (pointer-events:none, z-index:0).
 *
 * Ativa-se por padrão; a página pode desligar com window.ZS_WORLD_MAP = false.
 */
(function () {
  'use strict';
  if (window.ZSWorldMap) return;
  window.ZSWorldMap = true;
  if (window.ZS_WORLD_MAP === false) return;

  // DDI -> coordenadas aproximadas do centro do país (para o "region identified").
  var DIAL = {
    '+1': [38, -97], '+44': [54, -2], '+61': [-25, 133], '+64': [-41, 174],
    '+353': [53, -8], '+27': [-29, 24], '+65': [1.35, 103.8], '+63': [12.8, 121.8],
    '+91': [22, 79], '+234': [9, 8], '+254': [0.2, 37.9], '+55': [-14, -51],
    '+52': [23, -102], '+54': [-38, -63], '+56': [-35, -71], '+57': [4.6, -74],
    '+51': [-9.2, -75], '+34': [40, -3.7], '+33': [46, 2], '+39': [42, 12.5],
    '+49': [51, 10], '+351': [39.5, -8], '+31': [52.1, 5.3], '+41': [46.8, 8.2],
    '+43': [47.5, 14.5], '+32': [50.5, 4.5], '+46': [62, 15], '+48': [52, 19],
    '+7': [61, 90], '+90': [39, 35], '+971': [24, 54], '+966': [24, 45],
    '+81': [36, 138], '+82': [36.5, 127.8], '+86': [35, 105], '+62': [-2.5, 118]
  };

  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }

  function injectCss() {
    var css = '' +
      '#zsWorldMap{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;}' +
      '#zsWorldMap .leaflet-container{width:100%;height:100%;background:#0a0a0a;font-family:inherit;}' +
      '#zsWorldMap .leaflet-tile-pane{opacity:.55;filter:saturate(.55) brightness(.85);}' +
      '#zsWorldMap .zs-veil{position:absolute;inset:0;z-index:600;background:radial-gradient(ellipse at 50% 42%, rgba(10,10,10,.45) 0%, rgba(10,10,10,.82) 62%, #0a0a0a 100%);}' +
      '#zsWorldMap .zs-ping{width:12px;height:12px;border-radius:50%;background:rgba(34,197,94,.95);box-shadow:0 0 12px rgba(34,197,94,.9);animation:zsPing 2.2s ease-out infinite;}' +
      '@keyframes zsPing{0%{box-shadow:0 0 0 0 rgba(34,197,94,.45),0 0 12px rgba(34,197,94,.9)}70%{box-shadow:0 0 0 26px rgba(34,197,94,0),0 0 12px rgba(34,197,94,.5)}100%{box-shadow:0 0 0 0 rgba(34,197,94,0),0 0 12px rgba(34,197,94,.3)}}';
    var s = document.createElement('style');
    s.id = 'zsWorldMapCss';
    s.textContent = css;
    document.head.appendChild(s);
  }

  function currentDial() {
    var sel = document.getElementById('countryCode');
    var v = sel && sel.value ? String(sel.value).trim() : '';
    return DIAL[v] ? v : null;
  }

  function init() {
    if (typeof L === 'undefined') return false; // Leaflet ainda não carregou
    if (document.getElementById('zsWorldMap')) return true;

    var host = document.createElement('div');
    host.id = 'zsWorldMap';
    host.setAttribute('aria-hidden', 'true');
    var mapEl = document.createElement('div');
    mapEl.style.cssText = 'position:absolute;inset:0;';
    var veil = document.createElement('div');
    veil.className = 'zs-veil';
    host.appendChild(mapEl);
    host.appendChild(veil);
    document.body.insertBefore(host, document.body.firstChild);

    var dial = currentDial();
    var start = dial ? DIAL[dial] : [20, 0];
    var startZoom = dial ? 4 : 2;

    var map = L.map(mapEl, {
      zoomControl: false, attributionControl: false, dragging: false,
      scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false,
      keyboard: false, touchZoom: false, tap: false, inertia: false,
      zoomSnap: 0.25, fadeAnimation: true,
    }).setView(start, startZoom);

    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png', {
      maxZoom: 8, minZoom: 1, subdomains: 'abcd',
    }).addTo(map);

    var ping = L.marker(start, {
      icon: L.divIcon({ className: '', html: '<div class="zs-ping"></div>', iconSize: [12, 12], iconAnchor: [6, 6] }),
      interactive: false, keyboard: false,
    }).addTo(map);

    // Recentra no país do DDI (sensação de "região identificada").
    var sel = document.getElementById('countryCode');
    if (sel) {
      sel.addEventListener('change', function () {
        var c = DIAL[String(sel.value).trim()];
        if (!c) return;
        try { map.flyTo(c, 4, { duration: 1.2 }); ping.setLatLng(c); } catch (e) {}
      });
    }

    // Corrige dimensionamento após layout/rotação.
    setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 300);
    window.addEventListener('resize', function () { try { map.invalidateSize(); } catch (e) {} });
    return true;
  }

  ready(function () {
    injectCss();
    if (init()) return;
    // Leaflet carrega via defer; se ainda não estiver pronto, tenta por até ~6s.
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (init() || tries > 40) clearInterval(t);
    }, 150);
  });
})();
