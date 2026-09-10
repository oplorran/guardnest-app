/**
 * Polyfills para compatibilidad con IE11
 */

// Array.prototype.forEach polyfill
if (!Array.prototype.forEach) {
    Array.prototype.forEach = function(callback, thisArg) {
        if (this == null) throw new TypeError('this is null or not defined');
        var O = Object(this);
        var len = O.length >>> 0;
        if (typeof callback !== 'function') throw new TypeError(callback + ' is not a function');
        var T = arguments.length > 1 ? thisArg : undefined;
        for (var k = 0; k < len; k++) {
            if (k in O) callback.call(T, O[k], k, O);
        }
    };
}

// NodeList.prototype.forEach polyfill
if (window.NodeList && !NodeList.prototype.forEach) {
    NodeList.prototype.forEach = Array.prototype.forEach;
}

// String.prototype.padStart polyfill
if (!String.prototype.padStart) {
    String.prototype.padStart = function padStart(targetLength, padString) {
        targetLength = targetLength >> 0;
        padString = String(typeof padString !== 'undefined' ? padString : ' ');
        if (this.length >= targetLength) {
            return String(this);
        }
        targetLength = targetLength - this.length;
        if (targetLength > padString.length) {
            padString += padString.repeat(targetLength / padString.length);
        }
        return padString.slice(0, targetLength) + String(this);
    };
}

// String.prototype.repeat polyfill
if (!String.prototype.repeat) {
    String.prototype.repeat = function(count) {
        if (this == null) throw new TypeError("can't convert " + this + " to object");
        var str = '' + this;
        count = +count;
        if (count !== count) count = 0;
        if (count < 0) throw new RangeError('repeat count must be non-negative');
        if (count === Infinity) throw new RangeError('repeat count must be less than infinity');
        count = Math.floor(count);
        if (str.length === 0 || count === 0) return '';
        if (str.length * count >= 1 << 28) throw new RangeError('repeat count must not overflow maximum string size');
        var rpt = '';
        for (var i = 0; i < count; i++) {
            rpt += str;
        }
        return rpt;
    };
}

// Element.prototype.classList polyfill check
if (!("classList" in document.documentElement)) {
    Object.defineProperty(HTMLElement.prototype, 'classList', {
        get: function() {
            var self = this;
            function update(fn) {
                return function(value) {
                    var classes = self.className.split(/\s+/g);
                    var index = classes.indexOf(value);
                    fn(classes, index, value);
                    self.className = classes.join(' ');
                };
            }
            return {
                add: update(function(classes, index, value) {
                    if (!~index) classes.push(value);
                }),
                remove: update(function(classes, index) {
                    if (~index) classes.splice(index, 1);
                }),
                toggle: update(function(classes, index, value) {
                    if (~index) classes.splice(index, 1);
                    else classes.push(value);
                }),
                contains: function(value) {
                    return !!~self.className.split(/\s+/g).indexOf(value);
                }
            };
        }
    });
}

// Number.prototype.toLocaleString fallback para navegadores antiguos
(function() {
    var orig = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function() {
        try {
            return orig.apply(this, arguments);
        } catch (e) {
            // Fallback: formato simple con comas
            return this.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        }
    };
})();

// Trava de clique repetido apos o sim/nao.
// Medido em 5 dias: quem clicava uma vez seguia pra frente em 60% dos casos;
// quem clicava duas vezes voltava pra oferta que ACABOU de comprar em 83%.
// O segundo toque abria uma segunda navegacao e o navegador devolvia a pagina.
(function () {
    var TITULO = "Preparando tu acceso";
    var LINHA = "Por favor, no cierres esta página.";
    var LIBERA_MS = 8000;   // se a navegacao nao sair, devolve a pagina em vez de prender
    var travado = false;

    function ehBotao(el) {
        while (el && el !== document && el.nodeType === 1) {
            var c = el.className;
            if (c && typeof c === 'string' &&
                (c.indexOf('btn-mega') > -1 || c.indexOf('decline-link') > -1)) return true;
            el = el.parentNode;
        }
        return false;
    }

    function tira() {
        var d = document.getElementById('zs-hold');
        if (d && d.parentNode) d.parentNode.removeChild(d);
    }

    function poe() {
        if (document.getElementById('zs-hold')) return;
        var d = document.createElement('div');
        d.id = 'zs-hold';
        d.setAttribute('style',
            'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;' +
            'background:rgba(8,12,20,.95);display:flex;flex-direction:column;' +
            'align-items:center;justify-content:center;text-align:center;padding:24px;' +
            'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#fff');
        d.innerHTML =
            '<div style="width:46px;height:46px;border:3px solid rgba(255,255,255,.18);' +
            'border-top-color:#22c55e;border-radius:50%;animation:zshold .9s linear infinite"></div>' +
            '<div style="margin-top:22px;font-size:19px;font-weight:700;line-height:1.3">' + TITULO + '</div>' +
            '<div style="margin-top:8px;font-size:15px;opacity:.75;line-height:1.4">' + LINHA + '</div>' +
            '<style>@keyframes zshold{to{transform:rotate(360deg)}}</style>';
        (document.body || document.documentElement).appendChild(d);
    }

    document.addEventListener('click', function (ev) {
        if (!ehBotao(ev.target)) return;
        if (travado) {                      // segundo toque: morre aqui, sem nova navegacao
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
            return;
        }
        travado = true;
        setTimeout(poe, 60);                // o clique original segue primeiro
        setTimeout(function () { travado = false; tira(); }, LIBERA_MS);
    }, true);

    // Voltou pelo cache do navegador: a pagina volta congelada e nenhum script
    // roda de novo. Sem isso, a cortina ficaria presa na tela.
    window.addEventListener('pageshow', function (ev) {
        if (ev && ev.persisted) { travado = false; tira(); }
    });
})();
