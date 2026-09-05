/**
 * Evidência por pessoa — lado navegador.
 *
 * Gêmeo de backend/src/services/dados-alvo.js. Os dois TÊM que chegar ao mesmo
 * número: o e-mail diz "147 mensagens apagadas" e a pessoa clica e cai numa
 * página que também dizia 147 porque estava fixo no HTML. Fixo, todo mundo via
 * o mesmo — quem recebia dois e-mails percebia que a "descoberta" era enfeite.
 *
 * Variar só no e-mail seria pior: o e-mail prometeria um número e a página
 * mostraria outro, exatamente no clique em que a pessoa ia pagar. Então os dois
 * lados derivam da MESMA semente, o e-mail da pessoa, com o mesmo algoritmo.
 * Nada viaja pela URL: o e-mail já vai com ?email= e a página já guarda
 * userEmail no localStorage.
 *
 * Se mexer nas faixas aqui, mexa igual no dados-alvo.js — divergência entre os
 * dois é invisível em teste e só aparece como contradição no e-mail do cliente.
 */
(function (global) {
    'use strict';

    // FNV-1a 32 bits. A multiplicação vai decomposta em deslocamentos porque
    // `h * 16777619` estoura o inteiro de 32 bits e o resultado passaria a
    // depender do arredondamento de ponto flutuante — aí navegador e servidor
    // divergiriam.
    function semente(chave) {
        var h = 0x811c9dc5;
        var s = String(chave || '').toLowerCase().trim();
        for (var i = 0; i < s.length; i += 1) {
            h ^= s.charCodeAt(i);
            h = (h + ((h << 1) >>> 0) + ((h << 4) >>> 0) + ((h << 7) >>> 0)
                + ((h << 8) >>> 0) + ((h << 24) >>> 0)) >>> 0;
        }
        return h >>> 0;
    }

    function faixa(sem, posicao, min, max) {
        return min + (semente(sem + ':' + posicao) % (max - min + 1));
    }

    function evidencia(email) {
        var sem = semente(email);
        return {
            ocultas: faixa(sem, 'ocultas', 11, 34),
            apagadas: faixa(sem, 'apagadas', 96, 214),
            midias: faixa(sem, 'midias', 19, 61),
            madrugada: faixa(sem, 'madrugada', 6, 23),
            suspeita: faixa(sem, 'suspeita', 74, 94)
        };
    }

    function emailDaPessoa() {
        try {
            var qs = new URLSearchParams(global.location.search);
            var p = (qs.get('email') || '').trim().toLowerCase();
            if (p && p.indexOf('@') > 0) return p;
        } catch (e) { /* URL sem query */ }
        try {
            var g = (global.localStorage.getItem('userEmail') || '').trim().toLowerCase();
            if (g && g.indexOf('@') > 0) return g;
        } catch (e) { /* localStorage bloqueado */ }
        return '';
    }

    /**
     * Preenche os elementos marcados com data-evidencia="ocultas|apagadas|...".
     *
     * Sem e-mail conhecido não toca em nada: o número que já está no HTML
     * continua valendo. É o caso de quem chega pela página sem passar por
     * e-mail, e trocar por outro valor ali não ganharia nada.
     */
    function aplica() {
        var email = emailDaPessoa();
        if (!email) return null;
        var ev = evidencia(email);
        var nos = global.document.querySelectorAll('[data-evidencia]');
        for (var i = 0; i < nos.length; i += 1) {
            var campo = nos[i].getAttribute('data-evidencia');
            if (Object.prototype.hasOwnProperty.call(ev, campo)) {
                var sufixo = nos[i].getAttribute('data-evidencia-sufixo') || '';
                nos[i].textContent = String(ev[campo]) + sufixo;
            }
        }
        return ev;
    }

    global.Evidencia = { semente: semente, evidencia: evidencia, aplica: aplica, emailDaPessoa: emailDaPessoa };

    if (global.document.readyState === 'loading') {
        global.document.addEventListener('DOMContentLoaded', aplica);
    } else {
        aplica();
    }
}(window));
