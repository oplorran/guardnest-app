'use strict';
/**
 * Esteiras quentes em FRANCÊS e ALEMÃO — checkout_abandon, sale_cancelled,
 * funnel_abandon e price_abandon.
 *
 * POR QUE ESTE ARQUIVO EXISTE
 * O funil roda em 6 idiomas, mas as esteiras só existiam em inglês e espanhol
 * (copy exportada da ActiveCampaign em copy-esteiras.js + price_abandon em
 * copy-preco.js). Medido em 16/09/2026, uma semana: 534 leads franceses não
 * compraram e 522 deles (98%) não receberam NENHUM e-mail — de nenhuma
 * esteira. Alemão: 44 de 46. Não faltava página (todas as línguas têm
 * /recovery/, /remarketing/offer/ e /remarketing/expired/), faltava copy e
 * faltava o laço do auto-dispatch passar pelo idioma.
 *
 * COMO ENTRA NO SISTEMA
 * Igual ao price_abandon: sem campanha na AC, só Resend. `copy-esteiras.pega()`
 * consulta os módulos de OVERRIDES mesmo sem copy base, e o dispatch trata
 * chave sem campanha como `soResend`. Este módulo devolve a entrada inteira
 * (subject/fromName/fromEmail/html) pra `${categoria}_${idioma}_${numero}`.
 *
 * PREÇOS — LIDOS DAS PÁGINAS, NÃO ESCOLHIDOS AQUI
 * (copy-abandono.js conta o que aconteceu quando o e-mail prometia um preço e
 * a página cobrava outro.) Em fr e de, hoje:
 *   /remarketing/offer/  → €37 (riscado €67, "-45%", "economize €30")
 *   /recovery/           → Basique €37 (garantia 7 dias) · Complet €67 (60 dias)
 *   /remarketing/expired/→ não mostra preço; CTA "parar a exclusão"
 * Se a página mudar, mude aqui. A garantia só é citada onde a página a exibe
 * (recovery); a oferta não fala de garantia, então o e-mail dela também não.
 *
 * MARCA: as páginas fr/de se apresentam como "Whats Spy" — o remetente segue.
 *
 * CADÊNCIA: a do motor (EMAIL_SCHEDULE): 0h / +24h / +72h / +120h; price_abandon
 * tem 3 toques (ULTIMO_EMAIL).
 */

const { baseLinks } = require('../lib/link-base');
const { molde, cartaoAlvo } = require('./copy-preco');

const PASTA = { fr: 'frances', de: 'alemao' };
const REMETENTE = { fromName: 'Whats Spy', fromEmail: 'noreply@zappdetect.com' };

const ROTULOS = {
    fr: { numero: 'Numéro analysé', ocultas: 'Chats cachés', apagadas: 'Msgs supprimés', suspeita: 'Suspicion' },
    de: { numero: 'Geprüfte Nummer', ocultas: 'Versteckte Chats', apagadas: 'Gelöschte Nachr.', suspeita: 'Verdacht' },
};
const DESINSCREVER = { fr: 'Se désabonner', de: 'Abmelden' };

function link(idioma, caminho, categoria, numero) {
    const url = `${baseLinks()}/${PASTA[idioma]}/${caminho}/`;
    return `${url}?email=%EMAIL%&utm_source=resend&utm_medium=email&utm_campaign=${categoria}&utm_content=email_${numero}`;
}

// Assunto com o número mascarado só quando existe alvo; sem alvo entra o
// `senao` (ramifica() de copy-esteiras resolve %SE_ALVO%…%SENAO_ALVO%…%FIM_ALVO%).
const ALVO = (antes, depois = '', senao = '') =>
    `%SE_ALVO%${antes}%TARGET_MASK%${depois}%SENAO_ALVO%${senao}%FIM_ALVO%`;

function entrada(idioma, categoria, numero, caminho, e) {
    return {
        ...REMETENTE,
        subject: e.subject,
        html: molde({
            selo: e.selo,
            titulo: e.titulo,
            corpo: e.corpo,
            botao: e.botao,
            link: link(idioma, caminho, categoria, numero),
            rodape: e.rodape,
            cor: e.cor,
            desinscrever: DESINSCREVER[idioma],
        }),
    };
}

// ────────────────────────────── FRANCÊS ──────────────────────────────
const FR = {
    checkout_abandon: {
        1: ['recovery', {
            subject: `Votre rapport est prêt (et vous attend)`,
            selo: 'Rapport en attente', titulo: `L'analyse est terminée, l'accès n'a pas été ouvert`,
            corpo: `<p>Vous êtes allé(e) jusqu'au paiement et vous vous êtes arrêté(e) là. Voici d'abord ce que l'analyse a trouvé, sans rien vous demander.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Le rapport complet est ce qui met les noms, les horaires et les vraies conversations à côté de ces chiffres.</p>`
                + `<p style="color:#64748b;font-size:14px;">Accès basique : <strong>€37</strong>, paiement unique. Pas d'abonnement, pas de carte enregistrée.</p>`,
            botao: 'Voir mon rapport complet', rodape: 'Paiement unique · €37 · sans abonnement',
        }],
        2: ['recovery', {
            subject: `⚠️ Vos données seront supprimées dans 24h`,
            selo: 'Suppression programmée', titulo: `Le rapport sera effacé dans moins de 24 heures`, cor: '#dc2626',
            corpo: `<p>Pour des raisons de confidentialité, les données de l'analyse ne restent pas sur nos serveurs. Le rapport est encore là aujourd'hui ; demain il ne le sera plus.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Une fois supprimé, il ne peut pas être récupéré. Si vous voulez encore savoir, c'est maintenant.</p>`,
            botao: `Accéder au rapport avant la suppression`, rodape: 'Paiement unique · €37 · sans abonnement',
        }],
        3: ['recovery', {
            subject: `Deux façons de débloquer le rapport`,
            selo: 'Deux options', titulo: `Choisissez ce qui vous convient`, cor: '#0ea5e9',
            corpo: `<p>Beaucoup s'arrêtent au paiement parce qu'ils ne savent pas ce qu'ils achètent exactement. Alors, clairement :</p>`
                + `<p><strong>Basique — €37</strong> : le rapport de ce numéro, garantie 7 jours.<br><strong>Complet — €67</strong> : accès complet et illimité, garantie 60 jours, remboursement à 100% sans questions.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Dans les deux cas : paiement unique, rien ne se renouvelle.</p>`,
            botao: 'Choisir mon accès', rodape: 'Basique €37 · Complet €67 · paiement unique',
        }],
        4: ['recovery', {
            subject: `Dernier e-mail${ALVO(' concernant le ')}`,
            selo: 'Dernier e-mail', titulo: `Nous ne vous écrirons plus après celui-ci`, cor: '#dc2626',
            corpo: `<p>C'est le dernier message à propos de cette analyse. Les données quittent nos serveurs et le rapport part avec elles.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Si vous voulez encore le lire, le lien ci-dessous reste actif jusqu'à la suppression. Ensuite, il n'y aura plus rien à ouvrir.</p>`,
            botao: 'Ouvrir le rapport une dernière fois', rodape: 'Basique €37 · Complet €67 · paiement unique',
        }],
    },
    sale_cancelled: {
        1: ['recovery', {
            subject: `Votre carte a été refusée — rien n'a été débité`,
            selo: `Paiement refusé — rapport en attente`, titulo: `Votre banque a refusé le paiement`,
            corpo: `<p>Votre rapport est prêt, mais la banque a refusé le paiement et nous n'avons pas pu le débloquer. <strong>Aucun montant n'a été prélevé</strong> — votre carte n'a pas été débitée.</p>`
                + `<p>C'est presque toujours un blocage des achats à l'étranger, et ça passe au deuxième essai ou avec une autre carte.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p style="color:#64748b;font-size:14px;">Accès basique €37, paiement unique — sans abonnement.</p>`,
            botao: 'Réessayer le paiement', rodape: 'Rien n\u2019a été débité · €37 · paiement unique',
        }],
        2: ['recovery', {
            subject: `Votre rapport est toujours bloqué`,
            selo: 'Toujours en attente', titulo: `Le rapport attend un paiement qui passe`, cor: '#dc2626',
            corpo: `<p>Le premier essai a été refusé par la banque. Le rapport est toujours là, mais les données ne restent pas indéfiniment : la suppression est programmée dans 24 heures.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Une autre carte, ou la même après avoir prévenu la banque, suffit généralement.</p>`,
            botao: 'Réessayer avec une autre carte', rodape: 'Rien n\u2019a été débité · €37 · paiement unique',
        }],
        3: ['recovery', {
            subject: `Un montant plus petit passe souvent mieux`,
            selo: 'Deux options', titulo: `Si la banque bloque, commencez par le Basique`, cor: '#0ea5e9',
            corpo: `<p>Les refus viennent souvent du montant ou de la première transaction chez un marchand étranger. Le <strong>Basique à €37</strong> est le plus petit montant que nous proposons pour ce rapport (garantie 7 jours).</p>`
                + `<p>Si vous préférez tout débloquer : <strong>Complet à €67</strong>, accès illimité, garantie 60 jours, remboursement à 100%.</p>`
                + cartaoAlvo(ROTULOS.fr),
            botao: 'Choisir mon accès', rodape: 'Basique €37 · Complet €67 · paiement unique',
        }],
        4: ['recovery', {
            subject: `Dernier rappel — le rapport sera supprimé`,
            selo: 'Dernier e-mail', titulo: `Nous arrêtons ici`, cor: '#dc2626',
            corpo: `<p>C'est le dernier message à propos de ce paiement refusé. Rien n'a jamais été débité, et rien ne le sera si vous ne faites rien : le rapport est simplement supprimé.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Si vous voulez encore savoir, le lien reste actif jusqu'à la suppression.</p>`,
            botao: 'Débloquer avant la suppression', rodape: 'Basique €37 · Complet €67 · paiement unique',
        }],
    },
    funnel_abandon: {
        1: ['remarketing/offer', {
            subject: `Votre analyse${ALVO(' du ')} est terminée`,
            selo: 'Analyse terminée', titulo: `L'analyse s'est terminée après votre départ`,
            corpo: `<p>Vous avez lancé une analyse et quitté la page avant la fin. Elle a continué sans vous — voici ce qui en est sorti.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Le rapport complet met les noms, les horaires et les conversations elles-mêmes à côté de ces chiffres.</p>`,
            botao: 'Voir les résultats', rodape: 'Accès unique · €37 · sans abonnement',
        }],
        2: ['remarketing/offer', {
            subject: `Ce que l'analyse a trouvé${ALVO(' sur le ')}`,
            selo: 'Résultats disponibles', titulo: `Les chiffres ne disent pas tout — le rapport, oui`, cor: '#0ea5e9',
            corpo: `<p>Chats cachés, messages supprimés, activité inhabituelle : les compteurs ci-dessous viennent du numéro que vous avez vous-même saisi.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Ce qu'il y a derrière chaque compteur — avec qui, quand, à quelle fréquence — c'est le rapport. Paiement unique, rien ne se renouvelle.</p>`,
            botao: 'Débloquer le rapport', rodape: 'Accès unique · €37 · sans abonnement',
        }],
        3: ['remarketing/offer', {
            subject: `-45% aujourd'hui sur votre rapport`,
            selo: 'Offre exclusive', titulo: `€67 → €37, aujourd'hui seulement`, cor: '#f59e0b',
            corpo: `<p>Vous n'avez pas ouvert le rapport, et nous comprenons que le prix puisse être un frein. Alors : <strong>-45%</strong>, soit €37 au lieu de €67 — vous économisez €30.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Paiement unique. Pas d'abonnement, pas de carte enregistrée.</p>`,
            botao: `Obtenir l'offre — €37`, rodape: '€37 au lieu de €67 · -45% · paiement unique',
        }],
        4: ['remarketing/expired', {
            subject: `Vos données expirent ce soir`,
            selo: 'Suppression en cours', titulo: `Dernier e-mail : les données sont en cours de suppression`, cor: '#dc2626',
            corpo: `<p>C'est le dernier message à propos de cette analyse. Les données trouvées sont en cours de suppression de nos serveurs, et le rapport disparaît avec elles.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Vous pouvez encore arrêter la suppression et ouvrir le rapport — après, il n'y aura plus rien à récupérer.</p>`,
            botao: 'Arrêter la suppression', rodape: 'Nous ne vous écrirons plus après ce message',
        }],
    },
    price_abandon: {
        1: ['remarketing/offer', {
            subject: `L'analyse${ALVO(' du ')} est terminée — voici ce qui est sorti`,
            selo: 'Analyse terminée', titulo: `L'analyse s'est terminée après votre départ`,
            corpo: `<p>Vous êtes allé(e) jusqu'à la page des résultats et vous vous êtes arrêté(e). Très bien — voici d'abord les données, sans rien vous demander.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Le rapport complet est ce qui met les noms, les horaires et les vraies conversations à côté de ces chiffres.</p>`
                + `<p style="color:#64748b;font-size:14px;">Si le prix vous a arrêté(e) : c'est <strong>€37 une seule fois</strong>, pas un abonnement. Pas de renouvellement, pas de carte conservée.</p>`,
            botao: 'Voir le rapport complet', rodape: 'Accès unique : €37 · sans abonnement',
        }],
        2: ['recovery', {
            subject: `La partie que personne ne lit avant de payer`,
            selo: 'Garantie', titulo: `Vous ne risquez pas votre argent`, cor: '#0ea5e9',
            corpo: `<p>Ceux qui s'arrêtent au prix s'arrêtent presque tous pour la même raison : et si je paie et que ça ne me dit rien.</p>`
                + `<p>Alors, clairement : le <strong>Basique (€37)</strong> a 7 jours de garantie, et le <strong>Complet (€67)</strong> a <strong>60 jours</strong> de garantie de remboursement inconditionnelle — 100%, sans questions. Un e-mail au support et c'est remboursé. Aucune carte conservée, rien ne se renouvelle.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>La seule chose que vous décidez aujourd'hui, c'est si vous voulez savoir.</p>`,
            botao: 'Débloquer le rapport', rodape: 'Basique €37 · Complet €67 · remboursable',
        }],
        3: ['remarketing/expired', {
            subject: `Le dernier${ALVO(' à propos du ', '', ' e-mail à propos de votre analyse')}`,
            selo: 'Dernier e-mail', titulo: `Nous ne vous écrirons plus après celui-ci`, cor: '#dc2626',
            corpo: `<p>C'est le dernier message à propos de ce numéro. Les données de l'analyse quittent nos serveurs et le rapport part avec elles.</p>`
                + cartaoAlvo(ROTULOS.fr)
                + `<p>Vous pouvez encore arrêter la suppression et ouvrir le rapport. Après, il n'y aura plus rien à récupérer.</p>`,
            botao: 'Arrêter la suppression', rodape: 'Nous ne vous écrirons plus après ce message',
        }],
    },
};

// ────────────────────────────── ALEMÃO ──────────────────────────────
const DE = {
    checkout_abandon: {
        1: ['recovery', {
            subject: `Dein Bericht ist fertig (und wartet)`,
            selo: 'Bericht wartet', titulo: `Die Analyse ist fertig, der Zugang wurde nicht geöffnet`,
            corpo: `<p>Du bist bis zur Zahlung gekommen und hast dort aufgehört. Hier zuerst, was die Analyse gefunden hat — ohne Gegenleistung.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Der vollständige Bericht legt Namen, Uhrzeiten und die echten Gespräche neben diese Zahlen.</p>`
                + `<p style="color:#64748b;font-size:14px;">Basis-Zugang: <strong>€37</strong>, Einmalzahlung. Kein Abo, keine gespeicherte Karte.</p>`,
            botao: 'Meinen vollständigen Bericht ansehen', rodape: 'Einmalzahlung · €37 · kein Abo',
        }],
        2: ['recovery', {
            subject: `⚠️ Deine Daten werden in 24h gelöscht`,
            selo: 'Löschung geplant', titulo: `Der Bericht wird in weniger als 24 Stunden gelöscht`, cor: '#dc2626',
            corpo: `<p>Aus Datenschutzgründen bleiben die Analysedaten nicht auf unseren Servern. Heute ist der Bericht noch da; morgen nicht mehr.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Einmal gelöscht, lässt er sich nicht wiederherstellen. Wenn du es noch wissen willst: jetzt.</p>`,
            botao: 'Bericht vor der Löschung öffnen', rodape: 'Einmalzahlung · €37 · kein Abo',
        }],
        3: ['recovery', {
            subject: `Zwei Wege, den Bericht freizuschalten`,
            selo: 'Zwei Optionen', titulo: `Wähle, was zu dir passt`, cor: '#0ea5e9',
            corpo: `<p>Viele hören bei der Zahlung auf, weil unklar ist, was genau sie kaufen. Deshalb klar:</p>`
                + `<p><strong>Basis — €37</strong>: der Bericht zu dieser Nummer, 7 Tage Garantie.<br><strong>Komplett — €67</strong>: vollständiger, unbegrenzter Zugang, 60 Tage Garantie, 100% Geld zurück ohne Fragen.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>In beiden Fällen: Einmalzahlung, nichts verlängert sich.</p>`,
            botao: 'Meinen Zugang wählen', rodape: 'Basis €37 · Komplett €67 · Einmalzahlung',
        }],
        4: ['recovery', {
            subject: `Letzte E-Mail${ALVO(' zu ')}`,
            selo: 'Letzte E-Mail', titulo: `Danach schreiben wir dir nicht mehr`, cor: '#dc2626',
            corpo: `<p>Das ist die letzte Nachricht zu dieser Analyse. Die Daten verlassen unsere Server, und der Bericht geht mit ihnen.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Wenn du ihn noch lesen willst, bleibt der Link unten bis zur Löschung aktiv. Danach gibt es nichts mehr zu öffnen.</p>`,
            botao: 'Bericht ein letztes Mal öffnen', rodape: 'Basis €37 · Komplett €67 · Einmalzahlung',
        }],
    },
    sale_cancelled: {
        1: ['recovery', {
            subject: `Deine Karte wurde abgelehnt — nichts wurde abgebucht`,
            selo: `Zahlung abgelehnt — Bericht wartet`, titulo: `Deine Bank hat die Zahlung abgelehnt`,
            corpo: `<p>Dein Bericht ist fertig, aber die Bank hat die Zahlung abgelehnt, und wir konnten ihn nicht freischalten. <strong>Es wurde nichts abgebucht</strong> — deine Karte wurde nicht belastet.</p>`
                + `<p>Fast immer ist das eine Sperre für Auslandskäufe, und beim zweiten Versuch oder mit einer anderen Karte geht es durch.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p style="color:#64748b;font-size:14px;">Basis-Zugang €37, Einmalzahlung — kein Abo.</p>`,
            botao: 'Zahlung erneut versuchen', rodape: 'Nichts abgebucht · €37 · Einmalzahlung',
        }],
        2: ['recovery', {
            subject: `Dein Bericht ist noch gesperrt`,
            selo: 'Noch offen', titulo: `Der Bericht wartet auf eine Zahlung, die durchgeht`, cor: '#dc2626',
            corpo: `<p>Der erste Versuch wurde von der Bank abgelehnt. Der Bericht ist noch da, aber die Daten bleiben nicht unbegrenzt: die Löschung ist in 24 Stunden geplant.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Eine andere Karte — oder dieselbe, nachdem du die Bank informiert hast — reicht in der Regel.</p>`,
            botao: 'Mit anderer Karte versuchen', rodape: 'Nichts abgebucht · €37 · Einmalzahlung',
        }],
        3: ['recovery', {
            subject: `Ein kleinerer Betrag geht oft leichter durch`,
            selo: 'Zwei Optionen', titulo: `Wenn die Bank blockt, fang mit Basis an`, cor: '#0ea5e9',
            corpo: `<p>Ablehnungen kommen oft vom Betrag oder von der ersten Transaktion bei einem ausländischen Händler. <strong>Basis für €37</strong> ist der kleinste Betrag, den wir für diesen Bericht anbieten (7 Tage Garantie).</p>`
                + `<p>Wenn du lieber alles freischalten willst: <strong>Komplett für €67</strong>, unbegrenzter Zugang, 60 Tage Garantie, 100% Geld zurück.</p>`
                + cartaoAlvo(ROTULOS.de),
            botao: 'Meinen Zugang wählen', rodape: 'Basis €37 · Komplett €67 · Einmalzahlung',
        }],
        4: ['recovery', {
            subject: `Letzte Erinnerung — der Bericht wird gelöscht`,
            selo: 'Letzte E-Mail', titulo: `Hier hören wir auf`, cor: '#dc2626',
            corpo: `<p>Das ist die letzte Nachricht zu dieser abgelehnten Zahlung. Es wurde nie etwas abgebucht, und das bleibt so, wenn du nichts tust: der Bericht wird einfach gelöscht.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Wenn du es noch wissen willst, bleibt der Link bis zur Löschung aktiv.</p>`,
            botao: 'Vor der Löschung freischalten', rodape: 'Basis €37 · Komplett €67 · Einmalzahlung',
        }],
    },
    funnel_abandon: {
        1: ['remarketing/offer', {
            subject: `Deine Analyse${ALVO(' zu ')} ist fertig`,
            selo: 'Analyse abgeschlossen', titulo: `Die Analyse lief weiter, nachdem du weg warst`,
            corpo: `<p>Du hast eine Analyse gestartet und die Seite vor dem Ende verlassen. Sie lief ohne dich weiter — das ist dabei herausgekommen.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Der vollständige Bericht legt Namen, Uhrzeiten und die Gespräche selbst neben diese Zahlen.</p>`,
            botao: 'Ergebnisse ansehen', rodape: 'Einmaliger Zugang · €37 · kein Abo',
        }],
        2: ['remarketing/offer', {
            subject: `Was die Analyse${ALVO(' zu ')} gefunden hat`,
            selo: 'Ergebnisse verfügbar', titulo: `Die Zahlen sagen nicht alles — der Bericht schon`, cor: '#0ea5e9',
            corpo: `<p>Versteckte Chats, gelöschte Nachrichten, ungewöhnliche Aktivität: die Zähler unten stammen von der Nummer, die du selbst eingegeben hast.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Was hinter jedem Zähler steckt — mit wem, wann, wie oft — das ist der Bericht. Einmalzahlung, nichts verlängert sich.</p>`,
            botao: 'Bericht freischalten', rodape: 'Einmaliger Zugang · €37 · kein Abo',
        }],
        3: ['remarketing/offer', {
            subject: `Heute -45% auf deinen Bericht`,
            selo: 'Exklusives Angebot', titulo: `€67 → €37, nur heute`, cor: '#f59e0b',
            corpo: `<p>Du hast den Bericht nicht geöffnet, und wir verstehen, dass der Preis eine Hürde sein kann. Also: <strong>-45%</strong>, €37 statt €67 — du sparst €30.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Einmalzahlung. Kein Abo, keine gespeicherte Karte.</p>`,
            botao: 'Angebot sichern — €37', rodape: '€37 statt €67 · -45% · Einmalzahlung',
        }],
        4: ['remarketing/expired', {
            subject: `Deine Daten verfallen heute Abend`,
            selo: 'Löschung läuft', titulo: `Letzte E-Mail: die Daten werden gerade gelöscht`, cor: '#dc2626',
            corpo: `<p>Das ist die letzte Nachricht zu dieser Analyse. Die gefundenen Daten werden gerade von unseren Servern gelöscht, und der Bericht verschwindet mit ihnen.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Du kannst die Löschung noch stoppen und den Bericht öffnen — danach gibt es nichts mehr wiederherzustellen.</p>`,
            botao: 'Löschung stoppen', rodape: 'Nach dieser Nachricht schreiben wir dir nicht mehr',
        }],
    },
    price_abandon: {
        1: ['remarketing/offer', {
            subject: `Die Analyse${ALVO(' zu ')} ist fertig — das kam dabei heraus`,
            selo: 'Analyse abgeschlossen', titulo: `Die Analyse endete, nachdem du weg warst`,
            corpo: `<p>Du bist bis zur Ergebnisseite gekommen und hast dort aufgehört. Verständlich — hier also zuerst die Daten, ohne Gegenleistung.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Der vollständige Bericht legt Namen, Uhrzeiten und die echten Gespräche neben diese Zahlen.</p>`
                + `<p style="color:#64748b;font-size:14px;">Falls der Preis der Grund war: es sind <strong>€37 einmalig</strong>, kein Abo. Keine Verlängerung, keine gespeicherte Karte.</p>`,
            botao: 'Vollständigen Bericht ansehen', rodape: 'Einmaliger Zugang: €37 · kein Abo',
        }],
        2: ['recovery', {
            subject: `Der Teil, den niemand vor dem Bezahlen liest`,
            selo: 'Garantie', titulo: `Du riskierst dein Geld nicht`, cor: '#0ea5e9',
            corpo: `<p>Wer beim Preis aufhört, hört fast immer aus demselben Grund auf: Was, wenn ich zahle und es sagt mir nichts.</p>`
                + `<p>Deshalb klar: <strong>Basis (€37)</strong> hat 7 Tage Garantie, <strong>Komplett (€67)</strong> hat <strong>60 Tage</strong> bedingungslose Geld-zurück-Garantie — 100%, ohne Fragen. Eine E-Mail an den Support, und es wird erstattet. Keine gespeicherte Karte, nichts verlängert sich.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Das Einzige, was du heute entscheidest, ist, ob du es wissen willst.</p>`,
            botao: 'Bericht freischalten', rodape: 'Basis €37 · Komplett €67 · erstattbar',
        }],
        3: ['remarketing/expired', {
            subject: `Die letzte${ALVO(' zu ', '', ' E-Mail zu deiner Analyse')}`,
            selo: 'Letzte E-Mail', titulo: `Danach schreiben wir dir nicht mehr`, cor: '#dc2626',
            corpo: `<p>Das ist die letzte Nachricht zu dieser Nummer. Die Analysedaten verlassen unsere Server, und der Bericht geht mit ihnen.</p>`
                + cartaoAlvo(ROTULOS.de)
                + `<p>Du kannst die Löschung noch stoppen und den Bericht öffnen. Danach gibt es nichts mehr wiederherzustellen.</p>`,
            botao: 'Löschung stoppen', rodape: 'Nach dieser Nachricht schreiben wir dir nicht mehr',
        }],
    },
};

const IDIOMAS = { fr: FR, de: DE };

// Monta o COPY final no formato que copy-esteiras espera.
const COPY = {};
for (const [idioma, cats] of Object.entries(IDIOMAS)) {
    for (const [categoria, toques] of Object.entries(cats)) {
        for (const [numero, [caminho, e]] of Object.entries(toques)) {
            COPY[`${categoria}_${idioma}_${numero}`] = entrada(idioma, categoria, Number(numero), caminho, e);
        }
    }
}

/**
 * Gancho de override (ver copy-esteiras.pega). Devolve a entrada inteira —
 * não existe copy base na AC pra estes idiomas, então não há o que mesclar.
 */
function aplica(categoria, idioma, numero) {
    return COPY[`${categoria}_${idioma}_${Number(numero)}`] || null;
}

module.exports = { aplica, COPY, IDIOMAS: Object.keys(IDIOMAS) };
