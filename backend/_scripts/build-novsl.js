// Gera a versão sem vídeo do VSL (novsl) a partir do index.html do VSL: mesmo relatório, planos, pixel e
// rastreamento; as etapas abrem uma atrás da outra e a varredura começa logo depois de confirmar o Instagram.
const fs = require('fs');
const SRC = '/Users/pablolorran/Desktop/zapspy-funnel-backend/backend/public/insta-vsl/index.html';
const OUT = '/Users/pablolorran/Desktop/zapspy-funnel-backend/backend/public/insta-vsl/novsl/index.html';
let s = fs.readFileSync(SRC, 'utf8');

function rep(a, b, n, firstOnly) {
  const c = s.split(a).length - 1;
  if (c !== (n || 1)) { console.log('ABORT', JSON.stringify(a.slice(0, 90)), 'achou', c, 'esperava', n || 1); process.exit(1); }
  s = firstOnly ? s.replace(a, b) : s.split(a).join(b);
}

const IG_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="#fff"/></svg>';
const WA_SVG = '<svg viewBox="0 0 24 24" fill="#fff"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.1.1.7-.1 1.3z"/></svg>';

// 1) sem player da Vturb
rep("var vs=document.createElement('script');\nvs.src='https://scripts.converteai.net/d331dfa7-f65a-427e-934f-2c0eb96fde35/players/6b22b090cb3c847cf9c3013f/v4/player.js';\nvs.async=true;document.head.appendChild(vs);",
  "// Versão sem vídeo: nenhum player é carregado");
rep('      <vturb-smartplayer id="vid-6b22b090cb3c847cf9c3013f" style="display:block;margin:0 auto;width:100%;max-width:400px;">\n        <div class="vturb-player-placeholder" style="position:relative;width:100%;padding:149.44444444444446% 0 0;z-index:0;background-color:black;"></div>\n      </vturb-smartplayer>',
  '      <div class="nv-hero">\n'
  + '        <div class="nv-logos"><span class="ig">' + IG_SVG + '</span><span class="wa">' + WA_SVG + '</span></div>\n'
  + '        <h2 class="nv-h">See who they\'re <em>really</em> talking to</h2>\n'
  + '        <p class="nv-s">Instagram DMs, WhatsApp chats, deleted messages, hidden photos and recent locations — using only their @username and phone number.</p>\n'
  + '        <div class="nv-ul"><div>✓ Even deleted &amp; vanish-mode messages</div><div>✓ They are never notified</div><div>✓ Results in about 60 seconds</div></div>\n'
  + '        <button class="m-btn eo-btn" onclick="GS.nvStart()">🔍 Start Free Scan</button>\n'
  + '        <div class="eo-f">Free preview · No app to install · 100% anonymous</div>\n'
  + '      </div>');
rep('<p class="subline">🔴 LIVE — Watch before access is revoked</p>', '<p class="subline">🔴 LIVE — Free scans open for a few more minutes</p>');
rep("document.addEventListener('DOMContentLoaded',function(){findPlayer(bindPlayer);});", '// sem player: as etapas são encadeadas por nvNext/nvScan');

// 2) uma etapa atrás da outra
rep("setTimeout(function(){closeM('m2');setTimeout(function(){if(D.v)D.v.play();},350);},250);", "setTimeout(function(){closeM('m2');setTimeout(nvNext,350);},250);");
rep("setTimeout(function(){try{if(D.v)D.v.play();}catch(e){}},400);", 'setTimeout(nvNext,450);');
rep("setTimeout(function(){try{if(D.v)D.v.play();}catch(e){console.warn('play error:',e);}},300);", 'setTimeout(nvScan,600);');
// suspeitos prontos depois da corrida de 15s (a lista completa continua refinando o relatório)
rep('    loadSuspects();D.followers=readFollowing();', '    loadSuspects();D.followers=readFollowing();D.suspectsReady=true;', 2, true);
rep('/* ═══ START SCAN (vai para a fase de scan) ═══════ */',
  "/* ═══ SEM VÍDEO: etapas encadeadas ═══════════════ */\n"
  + "GS.nvStart=function(){vt('start');openM('m2');};\n"
  + "function nvNext(){if(!D.done['wa']){openM('mWa');return;}if(!D.done[3]){openM('m3');return;}}\n"
  + "function nvScan(){\n"
  + "  if(!D.profile)return;\n"
  + "  setStep(4);vt('scan');\n"
  + "  if(D.followersReady||D.suspectsReady){toScan();return;}\n"
  + "  LoadSteps.start('Preparing your scan…','@'+(D.user||''),['Linking Instagram'+(D.phone?' + WhatsApp':''),'Mapping contacts & followers','Recovering deleted messages','Locating recent activity','Building your report'],{c:'#e1306c',ck:'linear-gradient(45deg,#f09433,#dc2743,#bc1888)',tx:'#fff',bar:'linear-gradient(90deg,#f09433,#dc2743,#bc1888)'});\n"
  + "  openM('mLoad');\n"
  + "  var t0=Date.now(),iv=setInterval(function(){\n"
  + "    if(!(D.followersReady||D.suspectsReady||Date.now()-t0>25000))return;\n"
  + "    clearInterval(iv);\n"
  + "    LoadSteps.finish().then(function(){closeM('mLoad');setTimeout(function(){LoadSteps.stop();},400);toScan();});\n"
  + "  },400);\n"
  + "}\n\n"
  + '/* ═══ START SCAN (vai para a fase de scan) ═══════ */');

// 3) rastreamento separado do VSL
rep("page:'/insta-vsl',funnel:'insta_vsl',", "page:'/novsl',funnel:'insta_novsl',");
rep("metadata:Object.assign({funnel:'insta_vsl',", "metadata:Object.assign({funnel:'insta_novsl',");
rep("target_gender:D.gen,language:'en',funnel:'vsl',", "target_gender:D.gen,language:'en',funnel:'novsl',");
rep('vsyncAttribution({landing_url:location.href,referrer:document.referrer||undefined});', "vsyncAttribution({landing_url:location.href,referrer:document.referrer||undefined,data:{funnel:'novsl'}});");

// 4) estilo do card de abertura; painel do WhatsApp (que andava com o vídeo) fica escondido
rep('</style>\n</head>', '.nv-hero{padding:26px 20px 24px;text-align:center;background:radial-gradient(120% 80% at 50% 0%,rgba(200,80,192,.18),transparent 70%)}\n'
  + '.nv-logos{display:flex;justify-content:center;gap:10px;margin-bottom:14px}\n'
  + '.nv-logos span{width:52px;height:52px;border-radius:16px;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 24px rgba(0,0,0,.35)}\n'
  + '.nv-logos .ig{background:linear-gradient(45deg,#f09433,#dc2743,#bc1888)}.nv-logos .wa{background:#25D366}.nv-logos svg{width:28px;height:28px}\n'
  + '.nv-h{font-size:25px;font-weight:900;line-height:1.15;margin:0 0 8px}.nv-h em{font-style:normal;background:var(--grad);-webkit-background-clip:text;-webkit-text-fill-color:transparent}\n'
  + '.nv-s{font-size:14px;color:rgba(255,255,255,.65);line-height:1.5;margin:0 0 14px}\n'
  + '.nv-ul{display:inline-flex;flex-direction:column;gap:6px;text-align:left;font-size:13.5px;color:rgba(255,255,255,.85);margin:0 0 18px}\n'
  + '#waOverlay{display:none!important}\n'
  + '</style>\n</head>');

// 5) cada etapa vira uma página de tela cheia (como as páginas do lovetrackinsta), com barra de progresso e voltar
rep('<link rel="preconnect" href="https://scripts.converteai.net">\n', '');
const PAGES = '#m2,#mWa,#mWaConfirm,#m3,#mConfirm,#mLoad';
const P = (sel) => PAGES.split(',').map(x => x + sel).join(',');
rep('#waOverlay{display:none!important}\n', '#waOverlay{display:none!important}\n'
  + PAGES + '{background:var(--bg);-webkit-backdrop-filter:none;backdrop-filter:none;align-items:stretch;justify-content:center;padding:0;transition:opacity .28s ease}\n'
  + P(' .modal-box') + '{max-width:none;width:100%;min-height:100vh;min-height:100dvh;border:none;border-radius:0;background:transparent;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;display:flex;flex-direction:column;justify-content:center;padding:calc(78px + env(safe-area-inset-top)) max(22px,calc((100% - 420px)/2)) calc(28px + env(safe-area-inset-bottom));transform:translateX(28px);opacity:0}\n'
  + P('.on .modal-box') + '{transform:none;opacity:1}\n'
  + P(' .modal-box::before') + '{display:none}\n'
  + P(' .m-title') + '{font-size:26px}\n'
  + '.nv-top{position:fixed;top:0;left:0;right:0;z-index:60;display:none;align-items:center;gap:10px;padding:calc(10px + env(safe-area-inset-top)) 16px 12px;background:rgba(8,8,16,.94);border-bottom:1px solid var(--border)}\n'
  + '.nv-top.on{display:flex}\n'
  + '.nv-back{background:none;border:none;color:#fff;font-size:30px!important;line-height:1;width:30px;padding:0}\n'
  + '.nv-brand{flex:1;font-weight:900;font-size:15px;letter-spacing:-.01em}\n'
  + '.nv-stp{font-size:12px;color:var(--dim);font-weight:700}\n'
  + '.nv-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.06)}.nv-bar i{display:block;height:100%;width:25%;background:var(--grad);transition:width .4s ease}\n');
rep('<body>\n', '<body>\n<div class="nv-top" id="nvTop"><button class="nv-back" id="nvBack" aria-label="Back">‹</button><div class="nv-brand">🔍 GramScope</div><div class="nv-stp" id="nvStp">Step 1 of 4</div><div class="nv-bar"><i id="nvBar"></i></div></div>\n');
rep("function openM(id){releaseKeyboard();$(id).classList.add('on');}\nfunction closeM(id){releaseKeyboard();$(id).classList.remove('on');}",
  "function openM(id){releaseKeyboard();$(id).classList.add('on');setTimeout(nvTop,0);}\nfunction closeM(id){releaseKeyboard();$(id).classList.remove('on');setTimeout(nvTop,0);}\n"
  + "// Barra das etapas: qual página está aberta define \"Step X of 4\"; voltar retorna à etapa anterior\n"
  + "var NV_STEP={m2:1,mWa:2,mWaConfirm:2,m3:3,mConfirm:3};\n"
  + "function nvTop(){\n"
  + "  var top=$('nvTop');if(!top)return;\n"
  + "  var open=Object.keys(NV_STEP).filter(function(k){return $(k)&&$(k).classList.contains('on');}),load=$('mLoad')&&$('mLoad').classList.contains('on');\n"
  + "  if(!open.length&&!load){top.classList.remove('on');return;}\n"
  + "  var n=open.length?NV_STEP[open[open.length-1]]:(top._n||3);top._n=n;\n"
  + "  top.classList.add('on');$('nvStp').textContent='Step '+n+' of 4';$('nvBar').style.width=(n/4*100)+'%';\n"
  + "  $('nvBack').style.visibility=(n>1&&!load)?'visible':'hidden';\n"
  + "}\n"
  + "document.addEventListener('DOMContentLoaded',function(){var b=$('nvBack');if(!b)return;b.onclick=function(){\n"
  + "  if($('mConfirm').classList.contains('on')){GS.confirmNo();return;}\n"
  + "  if($('m3').classList.contains('on')){closeM('m3');D.done['wa']=false;openM('mWa');return;}\n"
  + "  if($('mWaConfirm').classList.contains('on')){GS.confirmWaNo();return;}\n"
  + "  if($('mWa').classList.contains('on')){closeM('mWa');D.done[2]=false;openM('m2');}\n"
  + "};});");

fs.mkdirSync(require('path').dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, s);
const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi; let m, bad = 0;
while ((m = re.exec(s))) { try { new Function(m[1]); } catch (e) { bad++; console.log('ERRO', e.message); } }
console.log(OUT, s.length, 'bytes · erros de sintaxe:', bad, '· vturb:', /converteai|vturb-smartplayer id/.test(s));
