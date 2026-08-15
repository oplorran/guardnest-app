/* Spy App — SPA de creditos pos-compra. */
(function () {
    'use strict';

    var API = '/api/app';
    var TOKEN_KEY = 'spyapp_token';
    var state = { token: localStorage.getItem(TOKEN_KEY) || null, user: null, config: null };
    var root = document.getElementById('app');

    // ---------- utils ----------
    function qs(name) { return new URLSearchParams(location.search).get(name); }
    function money(v) { return 'R$ ' + Number(v).toFixed(2).replace('.', ','); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

    function api(path, opts) {
        opts = opts || {};
        var headers = { 'Content-Type': 'application/json' };
        if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
        return fetch(API + path, {
            method: opts.method || 'GET',
            headers: headers,
            body: opts.body ? JSON.stringify(opts.body) : undefined
        }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (j) {
                if (!r.ok) { j.__status = r.status; throw j; }
                return j;
            });
        });
    }

    var toastT;
    function toast(msg, kind) {
        var t = document.getElementById('toast');
        if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
        t.textContent = msg;
        t.className = 'toast ' + (kind || '') + ' show';
        clearTimeout(toastT);
        toastT = setTimeout(function () { t.className = 'toast ' + (kind || ''); }, 3200);
    }

    // ---------- icons ----------
    var LOGO = '<svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="#fff" stroke-width="2.2"/><path d="M16.5 16.5L21 21" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>';
    var SPARK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/></svg>';
    var ICONS = {
        instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1.2" fill="#fff" stroke="none"/></svg>',
        whatsapp: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M12 2a10 10 0 00-8.5 15.2L2 22l4.9-1.4A10 10 0 1012 2zm0 2a8 8 0 016.8 12.2l-.3.5.6 2.1-2.2-.6-.5.3A8 8 0 1112 4zm-3 3.6c-.2 0-.5.1-.7.3-.3.3-.9.9-.9 2.1s.9 2.4 1 2.6c.1.2 1.8 2.9 4.5 3.9 2.2.8 2.6.7 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.7-.3-1.6-.8c-.2-.1-.4-.1-.6.1l-.7.9c-.1.2-.3.2-.5.1a6.5 6.5 0 01-1.9-1.2 7.3 7.3 0 01-1.3-1.7c-.1-.2 0-.4.1-.5l.4-.5c.1-.2.1-.3.2-.5V9c0-.1-.6-1.4-.8-1.9-.2-.4-.4-.4-.6-.4z"/></svg>',
        facebook: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M14 8.5V7c0-.7.5-1 1-1h2V3h-3c-2.2 0-3 1.6-3 3.3V8.5H9V12h2v9h3v-9h2.2l.4-3.5H14z"/></svg>',
        pin: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
        sms: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M4 5h16v11H8l-4 4z"/></svg>',
        call: '<svg viewBox="0 0 24 24" fill="#fff"><path d="M6.6 3H4a1 1 0 00-1 1c0 9.4 7.6 17 17 17a1 1 0 001-1v-2.6a1 1 0 00-.8-1l-3.4-.7a1 1 0 00-1 .3l-1.3 1.3a13 13 0 01-5.8-5.8l1.3-1.3a1 1 0 00.3-1L7.6 3.8A1 1 0 006.6 3z"/></svg>',
        camera: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><rect x="3" y="7" width="18" height="13" rx="3"/><circle cx="12" cy="13" r="3.2"/><path d="M8 7l1.5-2h5L16 7"/></svg>',
        network: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M7.6 7.8L11 15.5M16.4 7.8L13 15.5M8.5 6h7"/></svg>',
        lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/></svg>',
        chat: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M21 12a8 8 0 01-11.5 7.2L4 20l1-4.2A8 8 0 1121 12z"/></svg>',
        photo: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M4 18l5-4 4 3 3-2 4 3"/></svg>',
        video: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/></svg>',
        audio: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><path d="M12 3v18M8 7v10M16 8v8M4 10v4M20 10v4"/></svg>'
    };

    // ---------- topbar ----------
    function topbar() {
        var credits = state.user ? state.user.credits : 0;
        return '' +
            '<div class="topbar">' +
                '<div class="brand"><span class="logo">' + LOGO + '</span> ZappDetect <small>APP</small></div>' +
                (state.user ? '<div class="balance-pill" id="balancePill"><span class="spark">' + SPARK + '</span> <b id="balanceNum">' + credits + '</b> créditos</div>' : '') +
            '</div>';
    }

    // ---------- AUTH VIEW ----------
    var authMode = 'register';
    function renderAuth() {
        var prefillEmail = esc(qs('e') || qs('email') || '');
        var prefillName = esc(qs('fullName') || qs('name') || '');
        var isReg = authMode === 'register';
        root.innerHTML = topbar() +
        '<div class="center-wrap">' +
            '<div class="auth-logo"><span class="logo">' + LOGO + '</span><h1>ZappDetect Console</h1><p>Central de investigação · acesso restrito</p></div>' +
            '<div class="card">' +
                '<h2>' + (isReg ? 'Crie sua conta' : 'Entrar') + '</h2>' +
                '<div class="sub">' + (isReg ? 'Preencha seus dados para começar sua investigação.' : 'Acesse o console com seu e-mail.') + '</div>' +
                '<div id="authErr"></div>' +
                (isReg ? '<div class="field"><label>Nome completo</label><input id="f_name" value="' + prefillName + '" placeholder="Seu nome"></div>' : '') +
                '<div class="field"><label>E-mail</label><input id="f_email" type="email" value="' + prefillEmail + '" placeholder="voce@email.com"></div>' +
                '<div class="field"><label>Senha</label><input id="f_pass" type="password" placeholder="Mínimo 6 caracteres"></div>' +
                '<button class="btn" id="authBtn">' + (isReg ? 'Criar conta e entrar' : 'Entrar no console') + '</button>' +
                '<div class="switch-line">' + (isReg
                    ? 'Já tem conta? <a id="toLogin">Entrar</a>'
                    : 'Não tem conta ainda? <a id="toReg">Criar acesso</a>') + '</div>' +
            '</div>' +
            '<div class="foot">Sessão criptografada · nenhum log pessoal é mantido além do TTL do relatório.</div>' +
        '</div>';

        var btn = document.getElementById('authBtn');
        function submit() {
            var email = (document.getElementById('f_email').value || '').trim();
            var pass = document.getElementById('f_pass').value || '';
            var name = isReg ? (document.getElementById('f_name').value || '').trim() : '';
            var errBox = document.getElementById('authErr');
            errBox.innerHTML = '';
            if (!email) return (errBox.innerHTML = '<div class="form-error">Informe seu e-mail.</div>');
            if (pass.length < 6) return (errBox.innerHTML = '<div class="form-error">A senha precisa ter ao menos 6 caracteres.</div>');
            btn.disabled = true; btn.textContent = 'Aguarde...';
            var path = isReg ? '/register' : '/login';
            var body = isReg ? { email: email, password: pass, name: name, city: qs('city') || null, phone: qs('phone') || null } : { email: email, password: pass };
            api(path, { method: 'POST', body: body }).then(function (r) {
                state.token = r.token; state.user = r.user;
                localStorage.setItem(TOKEN_KEY, r.token);
                renderDashboard(true);
            }).catch(function (e) {
                btn.disabled = false; btn.textContent = isReg ? 'Criar conta e entrar' : 'Entrar no console';
                var map = { email_taken: 'Esse e-mail já tem conta. Faça login.', invalid_credentials: 'E-mail ou senha incorretos.', weak_password: 'Senha muito curta.', invalid_email: 'E-mail inválido.', rate_limited: 'Muitas tentativas, aguarde um instante.' };
                errBox.innerHTML = '<div class="form-error">' + (map[e.error] || 'Não foi possível continuar. Tente novamente.') + '</div>';
                if (e.error === 'email_taken') { authMode = 'login'; }
            });
        }
        btn.addEventListener('click', submit);
        root.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') submit(); });
        var tl = document.getElementById('toLogin'); if (tl) tl.onclick = function () { authMode = 'login'; renderAuth(); };
        var tr = document.getElementById('toReg'); if (tr) tr.onclick = function () { authMode = 'register'; renderAuth(); };
    }

    // ---------- DASHBOARD ----------
    function renderDashboard(showWelcome) {
        var cfg = state.config || { services: [], packages: [] };
        var svcCards = cfg.services.map(function (s) {
            return '<div class="svc" data-svc="' + s.id + '">' +
                '<div class="ic ic-' + s.icon + '">' + (ICONS[s.icon] || '') + '</div>' +
                '<h3>' + esc(s.name) + '</h3>' +
                '<p>' + esc(s.desc) + '</p>' +
                '<span class="cost">' + SPARK + ' ' + s.cost + ' créditos</span>' +
            '</div>';
        }).join('');

        root.innerHTML = topbar() +
        '<div class="wrap">' +
            (showWelcome ?
            '<div class="welcome">' +
                '<h2>Olá' + (state.user.name ? ', ' + esc(state.user.name.split(' ')[0]) : '') + '! 👋</h2>' +
                '<p>Escolha um serviço e comece sua investigação. Você já tem créditos para começar.</p>' +
                '<div class="row"><div class="stat"><b id="wStat">' + state.user.credits + '</b><span>créditos disponíveis</span></div><div class="stat"><b>8</b><span>serviços ativos</span></div></div>' +
            '</div>' : '') +
            '<div class="section-title">Serviços disponíveis</div>' +
            '<div class="grid">' + svcCards + '</div>' +
            '<div class="foot">O maior software de investigação. Descubra a verdade sobre qualquer pessoa.<br><a id="buyLink">Comprar créditos</a> · <a id="logoutLink">Sair</a></div>' +
        '</div>';

        Array.prototype.forEach.call(document.querySelectorAll('.svc'), function (el) {
            el.addEventListener('click', function () { openService(el.getAttribute('data-svc')); });
        });
        var bp = document.getElementById('balancePill'); if (bp) bp.onclick = openRecharge;
        var bl = document.getElementById('buyLink'); if (bl) bl.onclick = openRecharge;
        var lo = document.getElementById('logoutLink'); if (lo) lo.onclick = logout;
    }

    function refreshBalance() {
        var n = document.getElementById('balanceNum');
        if (n && state.user) n.textContent = state.user.credits;
    }

    // ---------- SERVICE RUN (analise + teaser) ----------
    function overlay(html) {
        var o = document.createElement('div');
        o.className = 'overlay'; o.id = 'overlay';
        o.innerHTML = '<div class="modal">' + html + '</div>';
        document.body.appendChild(o);
        o.addEventListener('click', function (e) { if (e.target === o) closeOverlay(); });
        return o;
    }
    function closeOverlay() { var o = document.getElementById('overlay'); if (o) o.remove(); }

    function openService(svcId) {
        var svc = (state.config.services || []).find(function (s) { return s.id === svcId; });
        if (!svc) return;
        var placeholder = svc.id === 'instagram' ? '@usuario do alvo' : (svc.id === 'whatsapp' || svc.id === 'sms' || svc.id === 'call' ? 'Número do alvo' : 'Alvo (nome, @ ou número)');
        overlay(
            '<button class="close" onclick="document.getElementById(\'overlay\').remove()">&times;</button>' +
            '<h2>' + esc(svc.name) + '</h2>' +
            '<div class="sub">' + esc(svc.desc) + '</div>' +
            '<div class="field"><label>Alvo da investigação</label><input id="svcTarget" placeholder="' + placeholder + '"></div>' +
            '<button class="btn" id="svcGo">' + SPARK + ' Iniciar (' + svc.cost + ' créditos)</button>'
        );
        document.getElementById('svcGo').onclick = function () {
            var target = (document.getElementById('svcTarget').value || '').trim();
            if (!target) { toast('Informe o alvo da investigação.', 'err'); return; }
            if (state.user.credits < svc.cost) { toast('Créditos insuficientes. Recarregue.', 'err'); openRecharge(); return; }
            runAnalysis(svc, target);
        };
    }

    function runAnalysis(svc, target) {
        var modal = document.querySelector('#overlay .modal');
        modal.innerHTML =
            '<div class="analysis">' +
                '<div class="radar"></div>' +
                '<h2>Analisando ' + esc(target) + '</h2>' +
                '<div class="sub">Conectando aos servidores e descriptografando dados...</div>' +
                '<div class="progress"><i id="prog"></i></div>' +
                '<div class="console" id="console"></div>' +
            '</div>';
        var lines = [
            'Inicializando módulo ' + svc.name + '...',
            'Estabelecendo túnel seguro [OK]',
            'Localizando dispositivo do alvo...',
            'Alvo identificado: ' + target,
            'Ignorando criptografia de ponta a ponta...',
            'Interceptando pacotes de rede [###]',
            'Enfileirando na malha de servidores...'
        ];
        var con = document.getElementById('console'), prog = document.getElementById('prog');
        var i = 0;
        var duration = 4500 + Math.random() * 2500;
        var start = Date.now();
        var typer = setInterval(function () {
            if (i < lines.length) {
                var s = document.createElement('span');
                s.textContent = '> ' + lines[i]; con.appendChild(s);
                con.scrollTop = con.scrollHeight; i++;
            }
        }, duration / lines.length);
        var pr = setInterval(function () {
            var pct = Math.min(100, ((Date.now() - start) / duration) * 100);
            prog.style.width = pct + '%';
            if (pct >= 100) { clearInterval(pr); clearInterval(typer); finish(); }
        }, 120);

        function finish() {
            api('/run', { method: 'POST', body: { serviceId: svc.id, target: target } })
                .then(function (r) {
                    state.user.credits = r.credits; refreshBalance();
                    renderProcessing(svc, target, r.run);
                })
                .catch(function (e) {
                    if (e.error === 'insufficient_credits') { closeOverlay(); toast('Créditos insuficientes.', 'err'); openRecharge(); }
                    else { closeOverlay(); toast('Erro ao processar. Tente novamente.', 'err'); }
                });
        }
    }

    function fmtEta(min) {
        if (min <= 0) return 'concluído';
        var h = Math.floor(min / 60), m = min % 60;
        return (h ? h + 'h ' : '') + m + 'min';
    }

    // ---------- PROCESSAMENTO LENTO (+ acelerar pagando) ----------
    function renderProcessing(svc, target, run) {
        var modal = document.querySelector('#overlay .modal');
        if (!modal) return;
        modal.innerHTML =
            '<button class="close" onclick="document.getElementById(\'overlay\').remove()">&times;</button>' +
            '<div class="proc">' +
                '<div class="radar"></div>' +
                '<h2>Análise em processamento</h2>' +
                '<div class="sub">Encontramos <b>' + run.found + ' registros</b> de <b>' + esc(target) + '</b>. Nossos servidores estão descriptografando na fila gratuita.</div>' +
                '<div class="queue">' +
                    '<div class="qrow"><span>Sua posição na fila</span><b id="qpos">#' + run.queuePos + '</b></div>' +
                    '<div class="qrow"><span>Conclusão estimada</span><b>' + fmtEta(run.etaMinutes) + '</b></div>' +
                '</div>' +
                '<button class="btn" id="accelBtn">⚡ Acelerar agora (' + run.accelerateCost + ' créditos)</button>' +
                '<button class="btn ghost" id="waitBtn" style="margin-top:6px">Aguardar na fila grátis</button>' +
            '</div>';
        document.getElementById('accelBtn').onclick = function (e) {
            var b = e.currentTarget; b.disabled = true; b.textContent = 'Acelerando...';
            api('/accelerate', { method: 'POST', body: { runId: run.runId } })
                .then(function (r) { state.user.credits = r.credits; refreshBalance(); renderDrip(svc, target, r.run); })
                .catch(function (er) {
                    b.disabled = false; b.textContent = '⚡ Acelerar agora (' + run.accelerateCost + ' créditos)';
                    if (er.error === 'insufficient_credits') { toast('Créditos insuficientes para acelerar.', 'err'); openRecharge(); }
                    else toast('Erro ao acelerar.', 'err');
                });
        };
        var qpos = run.queuePos;
        document.getElementById('waitBtn').onclick = function () {
            // "Aguardar" quase nao anda: reforca a lentidao e empurra a aceleracao.
            qpos = Math.max(3, qpos - 1 - rndInt(2));
            document.getElementById('qpos').textContent = '#' + qpos;
            toast('A fila grátis está lenta. Acelere para ver agora.', 'err');
        };
    }
    function rndInt(n) { return Math.floor(Math.random() * n); }

    // ---------- RELATORIO EM CAMADAS (drip) ----------
    function renderDrip(svc, target, run) {
        var modal = document.querySelector('#overlay .modal');
        if (!modal) return;
        var rows = (run.items || []).map(function (it) {
            if (it.unlocked) {
                return '<div class="lockrow open"><div class="ic ic-' + (svcIconFor(it.icon)) + '">' + (ICONS[it.icon] || ICONS.lock) + '</div>' +
                    '<div class="li"><b>' + esc(it.label) + '</b><span>' + esc(it.content || '') + '</span></div></div>';
            }
            return '<div class="lockrow"><div class="ic ic-locked">' + (ICONS[it.icon] || ICONS.lock) + '</div>' +
                '<div class="li"><b>' + esc(it.label) + '</b><span class="blurtxt">•••••••••••••••</span></div>' +
                '<button class="mini" data-unlock="' + it.id + '">' + SPARK + ' ' + it.cost + '</button></div>';
        }).join('');
        modal.innerHTML =
            '<button class="close" onclick="document.getElementById(\'overlay\').remove()">&times;</button>' +
            '<h2>Relatório de ' + esc(target) + '</h2>' +
            '<div class="sub"><b>' + run.found + '</b> registros · <b style="color:var(--amber)">' + run.locked + ' bloqueados</b>. Desbloqueie individualmente.</div>' +
            '<div class="lock">' + rows + '</div>' +
            (run.locked > 0
                ? '<button class="btn" id="unlockAllBtn">' + ICONS.lock + ' Desbloquear tudo (' + run.unlockAllCost + ' créditos)</button>'
                : '<div class="alldone">✅ Relatório 100% desbloqueado</div>') +
            '<button class="btn ghost" id="backBtn" style="margin-top:6px">Voltar ao painel</button>';

        Array.prototype.forEach.call(modal.querySelectorAll('[data-unlock]'), function (b) {
            b.addEventListener('click', function () { doUnlock(svc, target, run.runId, { itemId: b.getAttribute('data-unlock') }, b); });
        });
        var ua = document.getElementById('unlockAllBtn');
        if (ua) ua.onclick = function () { doUnlock(svc, target, run.runId, { all: true }, ua); };
        document.getElementById('backBtn').onclick = closeOverlay;
    }

    function doUnlock(svc, target, runId, body, btn) {
        if (btn) { btn.disabled = true; }
        api('/unlock', { method: 'POST', body: Object.assign({ runId: runId }, body) })
            .then(function (r) { state.user.credits = r.credits; refreshBalance(); renderDrip(svc, target, r.run); })
            .catch(function (er) {
                if (btn) btn.disabled = false;
                if (er.error === 'insufficient_credits') { toast('Créditos insuficientes. Recarregue para continuar.', 'err'); openRecharge(); }
                else toast('Erro ao desbloquear.', 'err');
            });
    }

    // mapeia icone do item -> classe de cor reaproveitada
    function svcIconFor(icon) {
        var m = { chat: 'whatsapp', photo: 'camera', video: 'instagram', audio: 'call', pin: 'pin', call: 'call', sms: 'sms', network: 'network' };
        return m[icon] || 'network';
    }

    // ---------- RECHARGE ----------
    function openRecharge() {
        closeOverlay();
        var pkgs = (state.config.packages || []).map(function (p) {
            var tag = p.tag === 'mais_vendido' ? '<span class="tag">Mais vendido</span>' : (p.tag === 'melhor_custo' ? '<span class="tag">Melhor custo</span>' : '');
            return '<div class="pkg' + (p.tag ? ' hot' : '') + '" data-pkg="' + p.id + '">' + tag +
                '<div class="cr">' + p.credits.toLocaleString('pt-BR') + ' <small>créditos</small></div>' +
                (p.bonus ? '<div class="bonus">+' + p.bonus.toLocaleString('pt-BR') + ' de bônus</div>' : '') +
                '<div class="price">' + money(p.price) + '</div>' +
                '<button class="btn" data-buy="' + p.id + '">Comprar agora</button>' +
            '</div>';
        }).join('');
        overlay(
            '<button class="close" onclick="document.getElementById(\'overlay\').remove()">&times;</button>' +
            '<h2>Recarregue seus créditos</h2>' +
            '<div class="sub">Quanto mais você compra, mais você economiza. Créditos nunca expiram.</div>' +
            '<div class="pkgs">' + pkgs + '</div>'
        );
        Array.prototype.forEach.call(document.querySelectorAll('[data-buy]'), function (b) {
            b.addEventListener('click', function () { buyPackage(b.getAttribute('data-buy'), b); });
        });
    }

    function buyPackage(pkgId, btn) {
        btn.disabled = true; btn.textContent = 'Processando...';
        api('/recharge', { method: 'POST', body: { packageId: pkgId } })
            .then(function (r) {
                if (r.checkoutUrl) { location.href = r.checkoutUrl; return; }
                if (r.simulated) {
                    state.user.credits = r.credits; refreshBalance();
                    closeOverlay();
                    toast('+' + r.added + ' créditos adicionados!', 'ok');
                }
            })
            .catch(function () { btn.disabled = false; btn.textContent = 'Comprar agora'; toast('Erro ao iniciar recarga.', 'err'); });
    }

    function logout() { localStorage.removeItem(TOKEN_KEY); state.token = null; state.user = null; authMode = 'login'; renderAuth(); }

    // ---------- INIT ----------
    function boot() {
        api('/config').then(function (cfg) {
            state.config = cfg;
            if (state.token) {
                api('/me').then(function (r) { state.user = r.user; renderDashboard(false); })
                    .catch(function () { localStorage.removeItem(TOKEN_KEY); state.token = null; renderAuth(); });
            } else {
                renderAuth();
            }
        }).catch(function () { renderAuth(); });
    }
    boot();
})();
