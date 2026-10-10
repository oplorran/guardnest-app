/**
 * Whats Spy - Email/WhatsApp Capture Modal (Spanish Version)
 * Captura contacto del usuario antes de redirigir al checkout
 */

const ZAPSPY_API_URL = window.ZAPSPY_API_URL || 'https://go.zappdetect.com';

const EmailCapture = {
    modalShown: false,
    
    // Lista completa de códigos de país (países hispanohablantes primero)
    countryCodes: `
        <!-- Países hispanohablantes primero -->
        <option value="+52" selected>🇲🇽 México +52</option>
        <option value="+34">🇪🇸 España +34</option>
        <option value="+54">🇦🇷 Argentina +54</option>
        <option value="+57">🇨🇴 Colombia +57</option>
        <option value="+51">🇵🇪 Perú +51</option>
        <option value="+58">🇻🇪 Venezuela +58</option>
        <option value="+56">🇨🇱 Chile +56</option>
        <option value="+593">🇪🇨 Ecuador +593</option>
        <option value="+502">🇬🇹 Guatemala +502</option>
        <option value="+53">🇨🇺 Cuba +53</option>
        <option value="+591">🇧🇴 Bolivia +591</option>
        <option value="+1809">🇩🇴 Rep. Dom. +1809</option>
        <option value="+504">🇭🇳 Honduras +504</option>
        <option value="+595">🇵🇾 Paraguay +595</option>
        <option value="+503">🇸🇻 El Salvador +503</option>
        <option value="+505">🇳🇮 Nicaragua +505</option>
        <option value="+506">🇨🇷 Costa Rica +506</option>
        <option value="+507">🇵🇦 Panamá +507</option>
        <option value="+598">🇺🇾 Uruguay +598</option>
        <option value="+1787">🇵🇷 Puerto Rico +1787</option>
        <option value="+240">🇬🇶 Guinea Ec. +240</option>
        <!-- Brasil -->
        <option value="+55">🇧🇷 Brasil +55</option>
        <!-- Estados Unidos y Canadá -->
        <option value="+1">🇺🇸 USA +1</option>
        <option value="+1">🇨🇦 Canadá +1</option>
        <!-- Europa -->
        <option value="+44">🇬🇧 UK +44</option>
        <option value="+49">🇩🇪 Alemania +49</option>
        <option value="+33">🇫🇷 Francia +33</option>
        <option value="+39">🇮🇹 Italia +39</option>
        <option value="+351">🇵🇹 Portugal +351</option>
        <option value="+31">🇳🇱 Países Bajos +31</option>
        <option value="+32">🇧🇪 Bélgica +32</option>
        <option value="+41">🇨🇭 Suiza +41</option>
        <option value="+43">🇦🇹 Austria +43</option>
        <option value="+46">🇸🇪 Suecia +46</option>
        <option value="+47">🇳🇴 Noruega +47</option>
        <option value="+45">🇩🇰 Dinamarca +45</option>
        <option value="+358">🇫🇮 Finlandia +358</option>
        <option value="+48">🇵🇱 Polonia +48</option>
        <option value="+30">🇬🇷 Grecia +30</option>
        <option value="+7">🇷🇺 Rusia +7</option>
        <option value="+90">🇹🇷 Turquía +90</option>
        <option value="+380">🇺🇦 Ucrania +380</option>
        <option value="+420">🇨🇿 Chequia +420</option>
        <option value="+36">🇭🇺 Hungría +36</option>
        <option value="+40">🇷🇴 Rumania +40</option>
        <option value="+359">🇧🇬 Bulgaria +359</option>
        <option value="+381">🇷🇸 Serbia +381</option>
        <option value="+385">🇭🇷 Croacia +385</option>
        <option value="+353">🇮🇪 Irlanda +353</option>
        <option value="+354">🇮🇸 Islandia +354</option>
        <!-- Asia -->
        <option value="+91">🇮🇳 India +91</option>
        <option value="+86">🇨🇳 China +86</option>
        <option value="+81">🇯🇵 Japón +81</option>
        <option value="+82">🇰🇷 Corea Sur +82</option>
        <option value="+62">🇮🇩 Indonesia +62</option>
        <option value="+60">🇲🇾 Malasia +60</option>
        <option value="+63">🇵🇭 Filipinas +63</option>
        <option value="+66">🇹🇭 Tailandia +66</option>
        <option value="+84">🇻🇳 Vietnam +84</option>
        <option value="+65">🇸🇬 Singapur +65</option>
        <option value="+852">🇭🇰 Hong Kong +852</option>
        <option value="+886">🇹🇼 Taiwán +886</option>
        <option value="+92">🇵🇰 Pakistán +92</option>
        <option value="+880">🇧🇩 Bangladesh +880</option>
        <option value="+94">🇱🇰 Sri Lanka +94</option>
        <option value="+977">🇳🇵 Nepal +977</option>
        <option value="+95">🇲🇲 Myanmar +95</option>
        <option value="+855">🇰🇭 Camboya +855</option>
        <option value="+856">🇱🇦 Laos +856</option>
        <option value="+673">🇧🇳 Brunéi +673</option>
        <option value="+976">🇲🇳 Mongolia +976</option>
        <!-- Oriente Medio -->
        <option value="+971">🇦🇪 EAU +971</option>
        <option value="+966">🇸🇦 Arabia Saudí +966</option>
        <option value="+972">🇮🇱 Israel +972</option>
        <option value="+962">🇯🇴 Jordania +962</option>
        <option value="+961">🇱🇧 Líbano +961</option>
        <option value="+965">🇰🇼 Kuwait +965</option>
        <option value="+974">🇶🇦 Qatar +974</option>
        <option value="+973">🇧🇭 Baréin +973</option>
        <option value="+968">🇴🇲 Omán +968</option>
        <option value="+98">🇮🇷 Irán +98</option>
        <option value="+964">🇮🇶 Irak +964</option>
        <!-- Asia Central -->
        <option value="+7">🇰🇿 Kazajistán +7</option>
        <option value="+998">🇺🇿 Uzbekistán +998</option>
        <option value="+994">🇦🇿 Azerbaiyán +994</option>
        <option value="+995">🇬🇪 Georgia +995</option>
        <option value="+374">🇦🇲 Armenia +374</option>
        <!-- África -->
        <option value="+20">🇪🇬 Egipto +20</option>
        <option value="+212">🇲🇦 Marruecos +212</option>
        <option value="+27">🇿🇦 Sudáfrica +27</option>
        <option value="+234">🇳🇬 Nigeria +234</option>
        <option value="+254">🇰🇪 Kenia +254</option>
        <option value="+233">🇬🇭 Ghana +233</option>
        <option value="+213">🇩🇿 Argelia +213</option>
        <option value="+216">🇹🇳 Túnez +216</option>
        <option value="+251">🇪🇹 Etiopía +251</option>
        <option value="+255">🇹🇿 Tanzania +255</option>
        <option value="+256">🇺🇬 Uganda +256</option>
        <option value="+237">🇨🇲 Camerún +237</option>
        <option value="+225">🇨🇮 Costa Marfil +225</option>
        <option value="+221">🇸🇳 Senegal +221</option>
        <option value="+244">🇦🇴 Angola +244</option>
        <option value="+258">🇲🇿 Mozambique +258</option>
        <!-- Oceanía -->
        <option value="+61">🇦🇺 Australia +61</option>
        <option value="+64">🇳🇿 Nueva Zelanda +64</option>
        <option value="+675">🇵🇬 Papúa N.G. +675</option>
        <option value="+679">🇫🇯 Fiyi +679</option>
        <!-- Caribe -->
        <option value="+1876">🇯🇲 Jamaica +1876</option>
        <option value="+1868">🇹🇹 Trinidad +1868</option>
        <option value="+1246">🇧🇧 Barbados +1246</option>
        <option value="+1242">🇧🇸 Bahamas +1242</option>
        <option value="+509">🇭🇹 Haití +509</option>
        <option value="+501">🇧🇿 Belice +501</option>
        <option value="+592">🇬🇾 Guyana +592</option>
        <option value="+597">🇸🇷 Surinam +597</option>
    `,
    
    show: function(onSuccess) {
        if (this.modalShown) return;
        this.modalShown = true;
        
        const modal = document.createElement('div');
        modal.id = 'emailCaptureModal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'captureModalTitle');
        modal.innerHTML = `
            <div style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.95); z-index: 99999; display: flex; align-items: center; justify-content: center; padding: 20px; backdrop-filter: blur(10px);">
                <div style="background: linear-gradient(135deg, #1F2C33, #111B21); border-radius: 20px; padding: 28px 24px; max-width: 380px; width: 100%; text-align: center; border: 2px solid rgba(233, 30, 99, 0.4); box-shadow: 0 20px 60px rgba(0,0,0,0.5);">
                    <div style="width: 60px; height: 60px; background: linear-gradient(135deg, #e91e63, #c2185b); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 20px;">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2">
                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72"/>
                        </svg>
                    </div>
                    
                    <h3 id="captureModalTitle" style="color: #E9EDEF; font-size: 22px; font-weight: 700; margin-bottom: 12px;">¿Dónde enviamos tu informe?</h3>
                    <p style="color: #8696A0; font-size: 14px; margin-bottom: 24px; line-height: 1.5;">
                        Después de la compra, enviaremos el <strong style="color: #e91e63;">informe completo de espionaje</strong> con todos los mensajes recuperados, fotos y ubicaciones a tu email.
                    </p>
                    
                    <form id="captureForm" style="display: flex; flex-direction: column; gap: 12px; margin-bottom: 16px;">
                        <div style="position: relative;">
                            <input 
                                type="text" 
                                id="captureName" 
                                placeholder="Tu nombre"
                                required
                                aria-label="Tu nombre"
                                style="width: 100%; padding: 16px 16px 16px 44px; background: #111B21; border: 2px solid #2a3942; border-radius: 12px; color: #E9EDEF; font-size: 16px; outline: none; transition: border-color 0.3s; box-sizing: border-box;"
                            >
                            <svg style="position: absolute; left: 14px; top: 50%; transform: translateY(-50%); width: 20px; height: 20px; color: #667781;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                                <circle cx="12" cy="7" r="4"/>
                            </svg>
                        </div>
                        
                        <div style="position: relative;">
                            <input 
                                type="email" 
                                id="captureEmail" 
                                placeholder="Tu mejor email"
                                required
                                aria-label="Tu correo electrónico"
                                style="width: 100%; padding: 16px 16px 16px 44px; background: #111B21; border: 2px solid #2a3942; border-radius: 12px; color: #E9EDEF; font-size: 16px; outline: none; transition: border-color 0.3s; box-sizing: border-box;"
                            >
                            <svg style="position: absolute; left: 14px; top: 50%; transform: translateY(-50%); width: 20px; height: 20px; color: #667781;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
                                <polyline points="22,6 12,13 2,6"/>
                            </svg>
                        </div>
                        
                        <div style="display:flex; gap:8px;">
                            <select id="captureCountry" aria-label="Country code" style="flex:0 0 104px; padding:16px 8px; background:#111B21; border:2px solid #2a3942; border-radius:12px; color:#E9EDEF; font-size:15px; outline:none; box-sizing:border-box;">
                                ${EmailCapture.countryCodes}
                            </select>
                            <div style="position:relative; flex:1;">
                                <input type="tel" id="captureWhatsApp" placeholder="Tu número de WhatsApp" required inputmode="tel" aria-label="WhatsApp" style="width:100%; padding:16px 16px 16px 44px; background:#111B21; border:2px solid #2a3942; border-radius:12px; color:#E9EDEF; font-size:16px; outline:none; transition:border-color 0.3s; box-sizing:border-box;">
                                <svg style="position:absolute; left:14px; top:50%; transform:translateY(-50%); width:20px; height:20px; color:#667781;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72"/></svg>
                            </div>
                        </div>
                        
                        <button 
                            type="submit" 
                            style="width: 100%; padding: 18px; background: linear-gradient(135deg, #e91e63, #c2185b); border: none; border-radius: 12px; color: white; font-size: 17px; font-weight: 700; cursor: pointer; transition: transform 0.2s, box-shadow 0.2s; box-shadow: 0 4px 20px rgba(233, 30, 99, 0.3);"
                        >
                            Continuar al Pago Seguro →
                        </button>
                    </form>
                    
                    <p style="font-size: 11px; color: #667781; display: flex; align-items: center; justify-content: center; gap: 6px;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e91e63" stroke-width="2">
                            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                        </svg>
                        Tus datos están encriptados y seguros
                    </p>
                </div>
            </div>
        `;
        
        document.body.appendChild(modal);
        
        setTimeout(() => {
            document.getElementById('captureName').focus();
        }, 100);
        
        document.getElementById('captureForm').addEventListener('submit', (e) => {
            e.preventDefault();
            
            const name = document.getElementById('captureName').value;
            const email = document.getElementById('captureEmail').value;
            // Captura enxuta: campo de WhatsApp removido do form. Guardas evitam
            // erro caso os elementos não existam; ficam vazios e fluem inofensivos.
            const _ccEl = document.getElementById('captureCountry');
            const _waEl = document.getElementById('captureWhatsApp');
            const country = _ccEl ? _ccEl.value : '';
            const whatsapp = _waEl ? _waEl.value : '';
            
            localStorage.setItem('userName', name);
            localStorage.setItem('userEmail', email);
            // Campo de WhatsApp saiu do form: gravar vazio apagaria o país da geo.
            if (country) localStorage.setItem('userCountryCode', country);
            if (whatsapp) {
                localStorage.setItem('userPhoneNumber', whatsapp);
                localStorage.setItem('userWhatsApp', country + whatsapp);
            }
            
            // Ensure visitorId exists (create if missing as fallback)
            let visitorId = localStorage.getItem('funnelVisitorId');
            if (!visitorId) {
                visitorId = 'v_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
                localStorage.setItem('funnelVisitorId', visitorId);
                console.log('📊 Created visitorId in email-capture (ES):', visitorId);
            }
            
            this.sendToBackend({
                name: name,
                email: email,
                whatsapp: country + whatsapp,
                targetPhone: localStorage.getItem('targetPhone') || '',
                targetGender: localStorage.getItem('targetGender') || '',
                funnelLanguage: 'es',
                funnelSource: 'main',
                timestamp: new Date().toISOString(),
                userAgent: navigator.userAgent,
                referrer: document.referrer,
                visitorId: visitorId,
                visitorIdCanon: (function(){ try { var v = localStorage.getItem('zap_visitor_id'); if (!v) { v = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2,9); localStorage.setItem('zap_visitor_id', v); } return v; } catch(e){ return null; } })(),
                fbc: (typeof FacebookCAPI !== 'undefined' ? FacebookCAPI.getFbc() : null) || localStorage.getItem('_fbc') || '',
                fbp: (typeof FacebookCAPI !== 'undefined' ? FacebookCAPI.getFbp() : null) || (document.cookie.match(/_fbp=([^;]+)/)||[])[1] || localStorage.getItem('_fbp') || '',
                // UTM parameters for attribution
                utm_source: localStorage.getItem('utm_source') || '',
                utm_medium: localStorage.getItem('utm_medium') || '',
                utm_campaign: localStorage.getItem('utm_campaign') || '',
                utm_content: localStorage.getItem('utm_content') || '',
                utm_term: localStorage.getItem('utm_term') || ''
            });
            
            // Track CAPI Lead event
            if (typeof FacebookCAPI !== 'undefined') {
                FacebookCAPI.trackLead(email, { phone: country + whatsapp, name: email.split('@')[0] });
            }
            
            if (typeof FunnelTracker !== 'undefined') {
                FunnelTracker.track(FunnelTracker.events.EMAIL_CAPTURED);
            }
            
            modal.remove();
            this.modalShown = false;
            
            if (typeof onSuccess === 'function') {
                onSuccess({ name, email, whatsapp: country + whatsapp });
            }
        });
        
        var _skipBtn = document.getElementById('skipCaptureBtn');
        if (_skipBtn) _skipBtn.addEventListener('click', () => {
            modal.remove();
            this.modalShown = false;
            
            if (typeof onSuccess === 'function') {
                onSuccess(null);
            }
        });
        
        ['captureName', 'captureEmail', 'captureWhatsApp'].forEach(id => {
            const input = document.getElementById(id);
            if (input) {
                input.addEventListener('focus', () => {
                    input.style.borderColor = '#e91e63';
                });
                input.addEventListener('blur', () => {
                    input.style.borderColor = '#2a3942';
                });
            }
        });
    },
    
    sendToBackend: function(data) {
        if (!ZAPSPY_API_URL) {
            console.log('Lead captured (backend not configured):', data);
            return;
        }
        
        fetch(`${ZAPSPY_API_URL}/api/leads`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(data)
        })
        .then(response => response.json())
        .then(result => {
            if (result.success) {
                console.log('Lead saved to database successfully');
            } else {
                console.error('Error saving lead:', result.error);
            }
        })
        .catch(error => {
            console.error('Error sending lead to backend:', error);
        });
    }
};

window.EmailCapture = EmailCapture;

/* ===== Corrección de errores de tipeo + validación suave del e-mail (no bloquea) ===== */
(function () {
    var API = (window.ZAPSPY_API_URL || 'https://go.zappdetect.com');
    var DYM = '¿Quisiste decir';
    var WARN = 'Este correo podría no existir — verifícalo para recibir tu acceso.';
    var COMMON = ['gmail.com','googlemail.com','yahoo.com','yahoo.co.uk','ymail.com','hotmail.com','hotmail.co.uk','hotmail.es','outlook.com','outlook.es','live.com','msn.com','icloud.com','me.com','aol.com','protonmail.com','proton.me','gmx.com','gmx.net','mail.com','yandex.com','zoho.com','web.de','orange.fr','libero.it','uol.com.br','bol.com.br'];
    var TLDS = ['com','net','org','co','io','edu','gov','com.br','co.uk','de','fr','it','es','pt'];
    function lev(a, b) { var m = a.length, n = b.length, i, j, d = []; for (i = 0; i <= m; i++) d[i] = [i]; for (j = 0; j <= n; j++) d[0][j] = j; for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1] + (a.charAt(i-1) === b.charAt(j-1) ? 0 : 1)); return d[m][n]; }
    function closest(s, list, max) { var best = null, bd = 99, i, dist; for (i = 0; i < list.length; i++) { dist = lev(s, list[i]); if (dist < bd) { bd = dist; best = list[i]; } } return (bd > 0 && bd <= max) ? best : null; }
    function suggest(email) { var at = email.lastIndexOf('@'); if (at < 1) return null; var local = email.slice(0, at), domain = email.slice(at + 1).toLowerCase(); if (!domain) return null; var dc = closest(domain, COMMON, 2); if (dc && dc !== domain) return local + '@' + dc; var dot = domain.lastIndexOf('.'); if (dot > 0) { var base = domain.slice(0, dot), tld = domain.slice(dot + 1); var tc = closest(tld, TLDS, 1); if (tc && tc !== tld) return local + '@' + base + '.' + tc; } return null; }
    function hintFor(input) { var h = input.__emHint; if (h && h.parentNode) return h; h = document.createElement('div'); h.style.cssText = 'font-size:12px;line-height:1.4;margin-top:6px;text-align:left;display:none;color:#f5c518;'; if (input.parentNode) { if (input.nextSibling) input.parentNode.insertBefore(h, input.nextSibling); else input.parentNode.appendChild(h); } input.__emHint = h; return h; }
    function clearHint(input) { var h = input.__emHint; if (h) { h.style.display = 'none'; h.innerHTML = ''; } }
    function showSuggest(input, s) { var h = hintFor(input); h.style.display = 'block'; h.innerHTML = DYM + ' <a href="#" style="color:#e91e63;font-weight:700;text-decoration:underline;">' + s + '</a>?'; var a = h.getElementsByTagName('a')[0]; if (a) a.onclick = function (ev) { ev.preventDefault(); input.value = s; clearHint(input); check(input); }; }
    function showWarn(input) { var h = hintFor(input); h.style.display = 'block'; h.innerHTML = ''; h.textContent = WARN; }
    function check(input) { var v = (input.value || '').trim().toLowerCase(); if (v.indexOf('@') < 1 || v.indexOf('.') < 0) { clearHint(input); return; } var s = suggest(v); if (s) { showSuggest(input, s); return; } clearHint(input); try { fetch(API + '/api/validate-email?email=' + encodeURIComponent(v)).then(function (r) { return r.json(); }).then(function (d) { if (d && d.sendable === false && (input.value || '').trim().toLowerCase() === v) showWarn(input); }).catch(function () {}); } catch (e) {} }
    var timer;
    document.addEventListener('blur', function (e) { var el = e.target; if (el && el.id === 'captureEmail') { clearTimeout(timer); timer = setTimeout(function () { check(el); }, 150); } }, true);
})();
