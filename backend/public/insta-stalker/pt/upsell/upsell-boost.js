/**
 * Upsell BOOST (PT/BR) — replica a mecânica de alta conversão do concorrente:
 *  1) Banner de conclusão ("Pagamento aprovado! Falta 1 passo") -> pressão de
 *     finalização / continuidade do fluxo.
 *  2) FAQ quebra-objeção (cobrança discreta, pagamento único, urgência, suporte)
 *     -> derruba o medo que trava o PIX em produto sensível.
 *  3) Decline suavizado (menos destaque) -> menos gente clica em "não".
 *
 * Injetado via JS p/ manter as 7 páginas consistentes sem mexer na estrutura
 * nem nas animações existentes. Idempotente (não duplica ao rodar 2x).
 */
(function () {
    'use strict';

    var FAQ = [
        {
            q: '🔒 O nome do app aparece na fatura?',
            a: 'Não. A cobrança aparece com um nome <b>discreto e genérico</b> — ninguém que ver sua fatura vai saber o que você comprou. Sua privacidade é total.'
        },
        {
            q: '💳 É cobrança única ou vem todo mês?',
            a: '<b>Pagamento único.</b> Você paga uma só vez e o recurso fica ativo na sua conta para sempre. Nada de mensalidade ou cobrança recorrente.'
        },
        {
            q: '⏳ Por que preciso decidir agora?',
            a: 'Esta condição só é liberada <b>agora</b>, durante a configuração da sua conta. Se você sair desta página, o recurso volta ao valor cheio e essa oferta não reaparece.'
        },
        {
            q: '🛡️ E se eu não gostar depois?',
            a: 'Você está protegido. Qualquer problema, é só falar com o nosso <b>suporte por e-mail</b> que a gente resolve rápido, sem burocracia.'
        }
    ];

    function makeBanner() {
        var b = document.createElement('div');
        b.id = 'zs-boost-banner';
        b.className = 'zs-boost-banner';
        b.innerHTML =
            '<span class="zs-boost-dot">✓</span>' +
            '<span class="zs-boost-txt"><b>Pagamento aprovado!</b> Seu acesso está quase pronto — falta ativar <b>1 recurso</b> abaixo para liberar tudo. 👇</span>';
        return b;
    }

    function makeFaq() {
        var wrap = document.createElement('section');
        wrap.id = 'zs-boost-faq';
        wrap.className = 'zs-boost-faq';
        var html = '<div class="zs-faq-title">Perguntas frequentes</div>';
        for (var i = 0; i < FAQ.length; i++) {
            html +=
                '<div class="zs-faq-item">' +
                    '<button type="button" class="zs-faq-q">' +
                        '<span>' + FAQ[i].q + '</span>' +
                        '<span class="zs-faq-plus">+</span>' +
                    '</button>' +
                    '<div class="zs-faq-a">' + FAQ[i].a + '</div>' +
                '</div>';
        }
        wrap.innerHTML = html;
        return wrap;
    }

    function wireFaq(wrap) {
        var qs = wrap.querySelectorAll('.zs-faq-q');
        for (var i = 0; i < qs.length; i++) {
            qs[i].addEventListener('click', function () {
                var item = this.parentNode;
                if (item) item.classList.toggle('open');
            });
        }
    }

    function run() {
        var content = document.querySelector('#mainPage .content')
            || document.querySelector('#mainPage main')
            || document.getElementById('mainPage');
        if (!content) return;

        // 1) Banner de conclusão (primeiro filho do conteúdo)
        if (!document.getElementById('zs-boost-banner')) {
            content.insertBefore(makeBanner(), content.firstChild);
        }

        // 2) FAQ — antes do footer; senão no fim do conteúdo
        if (!document.getElementById('zs-boost-faq')) {
            var faq = makeFaq();
            var footer = document.querySelector('#mainPage footer') || document.querySelector('.footer');
            if (footer && footer.parentNode) {
                footer.parentNode.insertBefore(faq, footer);
            } else {
                content.appendChild(faq);
            }
            wireFaq(faq);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
})();
