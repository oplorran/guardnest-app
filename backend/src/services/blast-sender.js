'use strict';

/**
 * Remetente dos disparos FRIOS (recovery v3/v4, insta, insta-recovery, openers,
 * clickers, cross). Separado do transacional: o e-mail de ACESSO do comprador
 * sai pelo Resend no xaimonitor.com. Mantendo o frio num domínio próprio
 * (xaistalkers.com, autenticado no AC) a gente para de queimar a reputação do
 * domínio que entrega o acesso — que era a causa raiz da baixa entrega.
 *
 * Via env pra permitir rollback instantâneo ou rotação de domínio no futuro:
 *   BLAST_FROM_EMAIL   default noreply@xaistalkers.com
 *   BLAST_FROM_NAME    default ZapSpy.ai
 */
module.exports = {
    BLAST_FROM_EMAIL: (process.env.BLAST_FROM_EMAIL || 'noreply@xaistalkers.com').trim(),
    BLAST_FROM_NAME: (process.env.BLAST_FROM_NAME || 'ZapSpy.ai').trim(),
};
