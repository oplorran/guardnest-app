'use strict';

/**
 * Map que limita o próprio tamanho. Para os caches em memória que vivem o
 * processo inteiro: um Map comum com TTL só na leitura nunca remove chave velha,
 * então consultas distintas (telefone/IP/usuário) acumulam pra sempre e vazam
 * memória — foi o que levou o zapspy-funnel a bater o teto de 2GB e reiniciar.
 * BoundedMap evicta a entrada mais antiga quando uma nova passa do `max`,
 * mantendo o cache limitado sem mexer em nenhum ponto de leitura/escrita.
 */
class BoundedMap extends Map {
    constructor(max = 1000) {
        super();
        this._max = Math.max(1, max | 0);
    }

    set(key, value) {
        super.set(key, value);
        if (this.size > this._max) {
            const oldest = this.keys().next().value;
            if (oldest !== undefined) this.delete(oldest);
        }
        return this;
    }
}

module.exports = { BoundedMap };
