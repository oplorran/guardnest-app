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

const PASTA = { fr: 'frances', de: 'alemao', it: 'italiano', pt: 'portugues' };
const REMETENTE = { fromName: 'Whats Spy', fromEmail: 'noreply@zappdetect.com' };

const ROTULOS = {
    fr: { numero: 'Numéro analysé', ocultas: 'Chats cachés', apagadas: 'Msgs supprimés', suspeita: 'Suspicion' },
    de: { numero: 'Geprüfte Nummer', ocultas: 'Versteckte Chats', apagadas: 'Gelöschte Nachr.', suspeita: 'Verdacht' },
    it: { numero: 'Numero analizzato', ocultas: 'Chat nascoste', apagadas: 'Msg. cancellati', suspeita: 'Sospetto' },
    pt: { numero: 'Número analisado', ocultas: 'Chats ocultos', apagadas: 'Msgs apagadas', suspeita: 'Suspeita' },
};
const DESINSCREVER = { fr: 'Se désabonner', de: 'Abmelden', it: 'Annulla iscrizione', pt: 'Cancelar inscrição' };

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

// ────────────────────────────── ITALIANO ──────────────────────────────
const IT = {
    checkout_abandon: {
        1: ['recovery', {
            subject: `Il tuo rapporto è pronto (e ti aspetta)`,
            selo: 'Rapporto in attesa', titulo: `L'analisi è terminata, l'accesso non è stato aperto`,
            corpo: `<p>Sei arrivato/a fino al pagamento e ti sei fermato/a lì. Ecco prima cosa ha trovato l'analisi, senza chiederti nulla.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Il rapporto completo mette nomi, orari e le vere conversazioni accanto a questi numeri.</p>`
                + `<p style="color:#64748b;font-size:14px;">Accesso base: <strong>€37</strong>, pagamento unico. Nessun abbonamento, nessuna carta salvata.</p>`,
            botao: 'Vedi il mio rapporto completo', rodape: 'Pagamento unico · €37 · senza abbonamento',
        }],
        2: ['recovery', {
            subject: `⚠️ I tuoi dati saranno cancellati entro 24 ore`,
            selo: 'Cancellazione programmata', titulo: `Il rapporto sarà eliminato in meno di 24 ore`, cor: '#dc2626',
            corpo: `<p>Per motivi di privacy, i dati dell'analisi non restano sui nostri server. Oggi il rapporto c'è ancora; domani non ci sarà più.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Una volta cancellato, non potrà essere recuperato. Se vuoi ancora sapere, è adesso.</p>`,
            botao: 'Accedi al rapporto prima della cancellazione', rodape: 'Pagamento unico · €37 · senza abbonamento',
        }],
        3: ['recovery', {
            subject: `Due modi per sbloccare il rapporto`,
            selo: 'Due opzioni', titulo: `Scegli quello che fa per te`, cor: '#0ea5e9',
            corpo: `<p>Molti si fermano al pagamento perché non sanno cosa stanno comprando esattamente. Allora, chiaramente:</p>`
                + `<p><strong>Base — €37</strong>: il rapporto di questo numero, garanzia 7 giorni.<br><strong>Completo — €67</strong>: accesso completo e illimitato, garanzia 60 giorni, rimborso al 100% senza domande.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>In entrambi i casi: pagamento unico, nulla si rinnova.</p>`,
            botao: 'Scegli il mio accesso', rodape: 'Base €37 · Completo €67 · pagamento unico',
        }],
        4: ['recovery', {
            subject: `Ultima e-mail${ALVO(' riguardo al ')}`,
            selo: 'Ultima e-mail', titulo: `Non ti scriveremo più dopo questa`, cor: '#dc2626',
            corpo: `<p>Questo è l'ultimo messaggio riguardo a questa analisi. I dati lasciano i nostri server e il rapporto se ne va con loro.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Se vuoi ancora leggerlo, il link qui sotto resta attivo fino alla cancellazione. Dopo, non ci sarà più nulla da aprire.</p>`,
            botao: 'Apri il rapporto un\'ultima volta', rodape: 'Base €37 · Completo €67 · pagamento unico',
        }],
    },
    sale_cancelled: {
        1: ['recovery', {
            subject: `La tua carta è stata rifiutata — nulla è stato addebitato`,
            selo: `Pagamento rifiutato — rapporto in attesa`, titulo: `La tua banca ha rifiutato il pagamento`,
            corpo: `<p>Il tuo rapporto è pronto, ma la banca ha rifiutato il pagamento e non abbiamo potuto sbloccarlo. <strong>Nessun importo è stato addebitato</strong> — la tua carta non è stata toccata.</p>`
                + `<p>Quasi sempre è un blocco degli acquisti dall'estero, e al secondo tentativo o con un'altra carta va a buon fine.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p style="color:#64748b;font-size:14px;">Accesso base €37, pagamento unico — senza abbonamento.</p>`,
            botao: 'Riprova il pagamento', rodape: 'Nulla addebitato · €37 · pagamento unico',
        }],
        2: ['recovery', {
            subject: `Il tuo rapporto è ancora bloccato`,
            selo: 'Ancora in attesa', titulo: `Il rapporto aspetta un pagamento che vada a buon fine`, cor: '#dc2626',
            corpo: `<p>Il primo tentativo è stato rifiutato dalla banca. Il rapporto c'è ancora, ma i dati non restano per sempre: la cancellazione è programmata entro 24 ore.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Un'altra carta, o la stessa dopo aver avvisato la banca, in genere è sufficiente.</p>`,
            botao: 'Riprova con un\'altra carta', rodape: 'Nulla addebitato · €37 · pagamento unico',
        }],
        3: ['recovery', {
            subject: `Un importo più piccolo spesso passa meglio`,
            selo: 'Due opzioni', titulo: `Se la banca blocca, inizia col Base`, cor: '#0ea5e9',
            corpo: `<p>I rifiuti spesso dipendono dall'importo o dalla prima transazione con un venditore estero. Il <strong>Base a €37</strong> è l'importo più piccolo che offriamo per questo rapporto (garanzia 7 giorni).</p>`
                + `<p>Se preferisci sbloccare tutto: <strong>Completo a €67</strong>, accesso illimitato, garanzia 60 giorni, rimborso al 100%.</p>`
                + cartaoAlvo(ROTULOS.it),
            botao: 'Scegli il mio accesso', rodape: 'Base €37 · Completo €67 · pagamento unico',
        }],
        4: ['recovery', {
            subject: `Ultimo promemoria — il rapporto sarà cancellato`,
            selo: 'Ultima e-mail', titulo: `Ci fermiamo qui`, cor: '#dc2626',
            corpo: `<p>Questo è l'ultimo messaggio riguardo a questo pagamento rifiutato. Non è mai stato addebitato nulla, e non lo sarà se non fai niente: il rapporto viene semplicemente cancellato.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Se vuoi ancora sapere, il link resta attivo fino alla cancellazione.</p>`,
            botao: 'Sblocca prima della cancellazione', rodape: 'Base €37 · Completo €67 · pagamento unico',
        }],
    },
    funnel_abandon: {
        1: ['remarketing/offer', {
            subject: `La tua analisi${ALVO(' del ')} è terminata`,
            selo: 'Analisi completata', titulo: `L'analisi è continuata dopo che te ne sei andato/a`,
            corpo: `<p>Hai avviato un'analisi e hai lasciato la pagina prima della fine. È continuata senza di te — ecco cosa ne è uscito.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Il rapporto completo mette nomi, orari e le conversazioni stesse accanto a questi numeri.</p>`,
            botao: 'Vedi i risultati', rodape: 'Accesso unico · €37 · senza abbonamento',
        }],
        2: ['remarketing/offer', {
            subject: `Cosa ha trovato l'analisi${ALVO(' sul ')}`,
            selo: 'Risultati disponibili', titulo: `I numeri non dicono tutto — il rapporto sì`, cor: '#0ea5e9',
            corpo: `<p>Chat nascoste, messaggi cancellati, attività insolita: i contatori qui sotto vengono dal numero che hai inserito tu.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Cosa c'è dietro ogni contatore — con chi, quando, con che frequenza — questo è il rapporto. Pagamento unico, nulla si rinnova.</p>`,
            botao: 'Sblocca il rapporto', rodape: 'Accesso unico · €37 · senza abbonamento',
        }],
        3: ['remarketing/offer', {
            subject: `-45% oggi sul tuo rapporto`,
            selo: 'Offerta esclusiva', titulo: `€67 → €37, solo oggi`, cor: '#f59e0b',
            corpo: `<p>Non hai aperto il rapporto, e capiamo che il prezzo possa essere un ostacolo. Quindi: <strong>-45%</strong>, €37 invece di €67 — risparmi €30.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Pagamento unico. Nessun abbonamento, nessuna carta salvata.</p>`,
            botao: `Ottieni l'offerta — €37`, rodape: '€37 invece di €67 · -45% · pagamento unico',
        }],
        4: ['remarketing/expired', {
            subject: `I tuoi dati scadono stasera`,
            selo: 'Cancellazione in corso', titulo: `Ultima e-mail: i dati sono in fase di cancellazione`, cor: '#dc2626',
            corpo: `<p>Questo è l'ultimo messaggio riguardo a questa analisi. I dati trovati sono in fase di cancellazione dai nostri server, e il rapporto scomparirà con loro.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Puoi ancora fermare la cancellazione e aprire il rapporto — dopo, non ci sarà più nulla da recuperare.</p>`,
            botao: 'Ferma la cancellazione', rodape: 'Non ti scriveremo più dopo questo messaggio',
        }],
    },
    price_abandon: {
        1: ['remarketing/offer', {
            subject: `L'analisi${ALVO(' del ')} è terminata — ecco cosa è emerso`,
            selo: 'Analisi completata', titulo: `L'analisi è terminata dopo che te ne sei andato/a`,
            corpo: `<p>Sei arrivato/a fino alla pagina dei risultati e ti sei fermato/a. Va bene — ecco prima i dati, senza chiederti nulla.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Il rapporto completo mette nomi, orari e le vere conversazioni accanto a questi numeri.</p>`
                + `<p style="color:#64748b;font-size:14px;">Se il prezzo ti ha fermato: sono <strong>€37 una sola volta</strong>, non un abbonamento. Nessun rinnovo, nessuna carta conservata.</p>`,
            botao: 'Vedi il rapporto completo', rodape: 'Accesso unico: €37 · senza abbonamento',
        }],
        2: ['recovery', {
            subject: `La parte che nessuno legge prima di pagare`,
            selo: 'Garanzia', titulo: `Non rischi i tuoi soldi`, cor: '#0ea5e9',
            corpo: `<p>Chi si ferma al prezzo si ferma quasi sempre per lo stesso motivo: e se pago e non mi dice nulla?</p>`
                + `<p>Allora, chiaramente: il <strong>Base (€37)</strong> ha 7 giorni di garanzia, e il <strong>Completo (€67)</strong> ha <strong>60 giorni</strong> di garanzia di rimborso incondizionata — 100%, senza domande. Un'e-mail al supporto e viene rimborsato. Nessuna carta conservata, nulla si rinnova.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>L'unica cosa che decidi oggi è se vuoi sapere.</p>`,
            botao: 'Sblocca il rapporto', rodape: 'Base €37 · Completo €67 · rimborsabile',
        }],
        3: ['remarketing/expired', {
            subject: `L'ultima${ALVO(' riguardo al ', '', ' e-mail sulla tua analisi')}`,
            selo: 'Ultima e-mail', titulo: `Non ti scriveremo più dopo questa`, cor: '#dc2626',
            corpo: `<p>Questo è l'ultimo messaggio riguardo a questo numero. I dati dell'analisi lasciano i nostri server e il rapporto se ne va con loro.</p>`
                + cartaoAlvo(ROTULOS.it)
                + `<p>Puoi ancora fermare la cancellazione e aprire il rapporto. Dopo, non ci sarà più nulla da recuperare.</p>`,
            botao: 'Ferma la cancellazione', rodape: 'Non ti scriveremo più dopo questo messaggio',
        }],
    },
};

// ────────────────────────────── PORTUGUÊS ──────────────────────────────
const PT = {
    checkout_abandon: {
        1: ['recovery', {
            subject: `Seu relatório está pronto (e esperando)`,
            selo: 'Relatório pendente', titulo: `A análise terminou, o acesso não foi aberto`,
            corpo: `<p>Você chegou até o pagamento e parou ali. Aqui primeiro o que a análise encontrou, sem pedir nada em troca.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>O relatório completo coloca nomes, horários e as conversas reais ao lado desses números.</p>`
                + `<p style="color:#64748b;font-size:14px;">Acesso básico: <strong>R$97</strong>, pagamento único. Sem assinatura, sem cartão salvo.</p>`,
            botao: 'Ver meu relatório completo', rodape: 'Pagamento único · R$97 · sem assinatura',
        }],
        2: ['recovery', {
            subject: `⚠️ Seus dados serão apagados em 24h`,
            selo: 'Exclusão programada', titulo: `O relatório será apagado em menos de 24 horas`, cor: '#dc2626',
            corpo: `<p>Por questões de privacidade, os dados da análise não ficam nos nossos servidores. Hoje o relatório ainda está aqui; amanhã não estará mais.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Uma vez apagado, não pode ser recuperado. Se você ainda quer saber, é agora.</p>`,
            botao: 'Acessar antes da exclusão', rodape: 'Pagamento único · R$97 · sem assinatura',
        }],
        3: ['recovery', {
            subject: `Duas formas de desbloquear o relatório`,
            selo: 'Duas opções', titulo: `Escolha o que faz sentido pra você`, cor: '#0ea5e9',
            corpo: `<p>Muita gente para no pagamento porque não sabe exatamente o que está comprando. Então, direto ao ponto:</p>`
                + `<p><strong>Básico — R$97</strong>: o relatório desse número, garantia de 7 dias.<br><strong>Completo — R$197</strong>: acesso completo e ilimitado, garantia de 60 dias, reembolso 100% sem perguntas.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Nos dois casos: pagamento único, nada se renova.</p>`,
            botao: 'Escolher meu acesso', rodape: 'Básico R$97 · Completo R$197 · pagamento único',
        }],
        4: ['recovery', {
            subject: `Último e-mail${ALVO(' sobre o ')}`,
            selo: 'Último e-mail', titulo: `Não vamos mais escrever depois deste`, cor: '#dc2626',
            corpo: `<p>Esta é a última mensagem sobre esta análise. Os dados deixam nossos servidores e o relatório vai junto.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Se você ainda quer ler, o link abaixo fica ativo até a exclusão. Depois, não haverá mais nada pra abrir.</p>`,
            botao: 'Abrir o relatório pela última vez', rodape: 'Básico R$97 · Completo R$197 · pagamento único',
        }],
    },
    sale_cancelled: {
        1: ['recovery', {
            subject: `Seu cartão foi recusado — nada foi cobrado`,
            selo: `Pagamento recusado — relatório pendente`, titulo: `Seu banco recusou o pagamento`,
            corpo: `<p>Seu relatório está pronto, mas o banco recusou o pagamento e não conseguimos desbloqueá-lo. <strong>Nenhum valor foi cobrado</strong> — seu cartão não foi tocado.</p>`
                + `<p>Quase sempre é um bloqueio de compras internacionais, e na segunda tentativa ou com outro cartão passa.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p style="color:#64748b;font-size:14px;">Acesso básico R$97, pagamento único — sem assinatura. PIX também aceito.</p>`,
            botao: 'Tentar o pagamento de novo', rodape: 'Nada cobrado · R$97 · pagamento único',
        }],
        2: ['recovery', {
            subject: `Seu relatório ainda está bloqueado`,
            selo: 'Ainda pendente', titulo: `O relatório espera um pagamento que passe`, cor: '#dc2626',
            corpo: `<p>A primeira tentativa foi recusada pelo banco. O relatório ainda está aqui, mas os dados não ficam pra sempre: a exclusão está programada em 24 horas.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Outro cartão, ou PIX (aprovação instantânea), geralmente resolve.</p>`,
            botao: 'Tentar com outro cartão ou PIX', rodape: 'Nada cobrado · R$97 · pagamento único',
        }],
        3: ['recovery', {
            subject: `Um valor menor costuma passar melhor`,
            selo: 'Duas opções', titulo: `Se o banco bloqueou, comece pelo Básico`, cor: '#0ea5e9',
            corpo: `<p>Recusas geralmente vêm do valor ou da primeira compra em um vendedor estrangeiro. O <strong>Básico por R$97</strong> é o menor valor que oferecemos para este relatório (garantia 7 dias).</p>`
                + `<p>Se prefere desbloquear tudo: <strong>Completo por R$197</strong>, acesso ilimitado, garantia 60 dias, reembolso 100%. PIX também aceito nos dois.</p>`
                + cartaoAlvo(ROTULOS.pt),
            botao: 'Escolher meu acesso', rodape: 'Básico R$97 · Completo R$197 · pagamento único',
        }],
        4: ['recovery', {
            subject: `Último lembrete — o relatório será apagado`,
            selo: 'Último e-mail', titulo: `Paramos por aqui`, cor: '#dc2626',
            corpo: `<p>Esta é a última mensagem sobre este pagamento recusado. Nunca foi cobrado nada, e não será se você não fizer nada: o relatório simplesmente é apagado.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Se você ainda quer saber, o link fica ativo até a exclusão.</p>`,
            botao: 'Desbloquear antes da exclusão', rodape: 'Básico R$97 · Completo R$197 · pagamento único',
        }],
    },
    funnel_abandon: {
        1: ['remarketing/offer', {
            subject: `Sua análise${ALVO(' do ')} terminou`,
            selo: 'Análise concluída', titulo: `A análise continuou depois que você saiu`,
            corpo: `<p>Você iniciou uma análise e saiu da página antes de terminar. Ela continuou sem você — eis o que saiu.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>O relatório completo coloca nomes, horários e as conversas reais ao lado desses números.</p>`,
            botao: 'Ver os resultados', rodape: 'Acesso único · R$97 · sem assinatura',
        }],
        2: ['remarketing/offer', {
            subject: `O que a análise${ALVO(' do ')} encontrou`,
            selo: 'Resultados disponíveis', titulo: `Os números não dizem tudo — o relatório diz`, cor: '#0ea5e9',
            corpo: `<p>Chats ocultos, mensagens apagadas, atividade incomum: os contadores abaixo vêm do número que você mesmo digitou.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>O que está por trás de cada contador — com quem, quando, com que frequência — é o relatório. Pagamento único, nada se renova.</p>`,
            botao: 'Desbloquear o relatório', rodape: 'Acesso único · R$97 · sem assinatura',
        }],
        3: ['remarketing/offer', {
            subject: `-45% hoje no seu relatório`,
            selo: 'Oferta exclusiva', titulo: `R$197 → R$97, só hoje`, cor: '#f59e0b',
            corpo: `<p>Você não abriu o relatório, e entendemos que o preço pode ser um obstáculo. Então: <strong>-45%</strong>, R$97 em vez de R$197 — você economiza R$100.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Pagamento único. Sem assinatura, sem cartão salvo. PIX também aceito.</p>`,
            botao: 'Garantir a oferta — R$97', rodape: 'R$97 em vez de R$197 · -45% · pagamento único',
        }],
        4: ['remarketing/expired', {
            subject: `Seus dados expiram hoje à noite`,
            selo: 'Exclusão em andamento', titulo: `Último e-mail: os dados estão sendo apagados`, cor: '#dc2626',
            corpo: `<p>Esta é a última mensagem sobre esta análise. Os dados encontrados estão sendo apagados dos nossos servidores, e o relatório desaparece junto.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Você ainda pode parar a exclusão e abrir o relatório — depois, não haverá mais nada pra recuperar.</p>`,
            botao: 'Parar a exclusão', rodape: 'Não vamos mais escrever depois desta mensagem',
        }],
    },
    price_abandon: {
        1: ['remarketing/offer', {
            subject: `A análise${ALVO(' do ')} terminou — eis o que apareceu`,
            selo: 'Análise concluída', titulo: `A análise terminou depois que você saiu`,
            corpo: `<p>Você chegou até a página de resultados e parou ali. Tudo bem — aqui primeiro os dados, sem pedir nada em troca.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>O relatório completo coloca nomes, horários e as conversas reais ao lado desses números.</p>`
                + `<p style="color:#64748b;font-size:14px;">Se o preço te parou: são <strong>R$97 uma vez só</strong>, não é assinatura. Sem renovação, sem cartão salvo. PIX aceito.</p>`,
            botao: 'Ver o relatório completo', rodape: 'Acesso único: R$97 · sem assinatura',
        }],
        2: ['recovery', {
            subject: `A parte que ninguém lê antes de pagar`,
            selo: 'Garantia', titulo: `Você não está arriscando seu dinheiro`, cor: '#0ea5e9',
            corpo: `<p>Quem para no preço quase sempre para pelo mesmo motivo: e se eu pagar e não me disser nada?</p>`
                + `<p>Então, direto: o <strong>Básico (R$97)</strong> tem 7 dias de garantia, e o <strong>Completo (R$197)</strong> tem <strong>60 dias</strong> de garantia de reembolso incondicional — 100%, sem perguntas. Um e-mail pro suporte e é devolvido. Nenhum cartão guardado, nada se renova. PIX também aceito.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>A única coisa que você decide hoje é se quer saber.</p>`,
            botao: 'Desbloquear o relatório', rodape: 'Básico R$97 · Completo R$197 · reembolsável',
        }],
        3: ['remarketing/expired', {
            subject: `O último${ALVO(' sobre o ', '', ' e-mail sobre sua análise')}`,
            selo: 'Último e-mail', titulo: `Não vamos mais escrever depois deste`, cor: '#dc2626',
            corpo: `<p>Esta é a última mensagem sobre este número. Os dados da análise deixam nossos servidores e o relatório vai junto.</p>`
                + cartaoAlvo(ROTULOS.pt)
                + `<p>Você ainda pode parar a exclusão e abrir o relatório. Depois, não haverá mais nada pra recuperar.</p>`,
            botao: 'Parar a exclusão', rodape: 'Não vamos mais escrever depois desta mensagem',
        }],
    },
};

const IDIOMAS = { fr: FR, de: DE, it: IT, pt: PT };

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
