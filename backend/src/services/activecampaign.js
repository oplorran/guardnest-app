/**
 * ActiveCampaign Integration Service
 * 
 * Handles all communication with ActiveCampaign API v3
 * for email recovery automations (abandoned funnel, abandoned checkout,
 * cancelled sales).
 * 
 * Tags and lists are created automatically on first run via setup script.
 * 
 * Environment variables required:
 *   AC_API_URL - e.g. https://yourname.api-us1.com
 *   AC_API_KEY - API key from Settings > Developer
 */

const { AC_API_URL, AC_API_KEY } = require('../config');
const pool = require('../database');
const { AC_AUTOMATION_DELIVERY } = require('./delivery-content');

// Plan active-contact limit (for usage alerts). Override per env.
// O plano atual da conta comporta 200.000 contatos ATIVOS (ver painel do AC).
const AC_CONTACT_LIMIT = parseInt(process.env.AC_CONTACT_LIMIT || '200000', 10);

// Circuit breaker de DELETE de contato. O AC bloqueia deletes quando a cota do
// ciclo de faturamento esgota (403 "você não pode mais excluir ... neste período
// de faturamento"). Quando isso acontece, continuar tentando só queima o
// rate-limit (compartilhado) e polui o log. Ao detectar o 403, desligamos os
// deletes por um tempo — o UNSUBSCRIBE já libera a cota de contato ativo, que é
// o que importa. Reseta no restart/deploy e após a janela expirar.
let contactDeleteBlockedUntil = 0;
function isContactDeleteBlocked() { return Date.now() < contactDeleteBlockedUntil; }

// Tag mapping: event -> { en: tagName, es: tagName }
const TAG_MAP = {
    'lead_captured': {
        en: 'Whats Spy-lead-en',
        es: 'Whats Spy-lead-es'
    },
    'checkout_abandoned': {
        en: 'Whats Spy-checkout-abandon-en',
        es: 'Whats Spy-checkout-abandon-es'
    },
    'sale_cancelled': {
        en: 'Whats Spy-sale-cancelled-en',
        es: 'Whats Spy-sale-cancelled-es'
    },
    'sale_approved': {
        en: 'Whats Spy-buyer-en',
        es: 'Whats Spy-buyer-es'
    },
    'sale_refunded': {
        en: 'Whats Spy-refunded-en',
        es: 'Whats Spy-refunded-es'
    },
    'sale_chargeback': {
        en: 'Whats Spy-chargeback-en',
        es: 'Whats Spy-chargeback-es'
    }
};

// List mapping: language -> listName
const LIST_MAP = {
    'lead_captured': {
        en: 'Whats Spy - Leads EN',
        es: 'Whats Spy - Leads ES',
        pt: 'Whats Spy - Leads PT',
        fr: 'Whats Spy - Leads FR'
    },
    'checkout_abandoned': {
        en: 'Whats Spy - Checkout Abandon EN',
        es: 'Whats Spy - Checkout Abandon ES',
        pt: 'Whats Spy - Checkout Abandon PT',
        fr: 'Whats Spy - Checkout Abandon FR'
    },
    'sale_cancelled': {
        en: 'Whats Spy - Sale Cancelled EN',
        es: 'Whats Spy - Sale Cancelled ES',
        pt: 'Whats Spy - Sale Cancelled PT',
        fr: 'Whats Spy - Sale Cancelled FR'
    },
    'sale_refunded': {
        en: 'Solicitou-Reembolso-Pag-SpyIngles',
        es: 'Solicitou-Reembolso-Pag-SpyEspanhol',
        fr: 'Solicitou-Reembolso-Pag-SpyIngles',
        pt: 'Solicitou-Reembolso-Pag-SpyIngles'
    },
    'sale_approved': {
        en: 'comprou spy ingles',
        es: 'comprou spy espanhol',
        fr: 'Comprou Spy Frances',
        pt: 'comprou spy ingles'
    }
};

// Cache for tag IDs and list IDs (populated on first use)
let tagIdCache = {};
let listIdCache = {};
let cacheLoaded = false;

/**
 * Check if ActiveCampaign integration is configured
 */
function isConfigured() {
    return !!(AC_API_URL && AC_API_KEY);
}

/**
 * Make an API request to ActiveCampaign v3
 */
async function apiRequest(method, endpoint, body = null) {
    if (!isConfigured()) {
        console.log('⚠️ ActiveCampaign not configured, skipping API call');
        return null;
    }

    const url = `${AC_API_URL}/api/3/${endpoint}`;
    const options = {
        method,
        headers: {
            'Api-Token': AC_API_KEY,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        }
    };

    if (body && (method === 'POST' || method === 'PUT')) {
        options.body = JSON.stringify(body);
    }

    try {
        const response = await fetch(url, options);

        // Read the body as text first. AC returns an empty (or non-JSON) body on
        // success for DELETE and some 2xx responses — calling response.json()
        // blindly throws "Unexpected token ... in JSON" and made us think the
        // delete failed, triggering useless retries and never freeing the slot.
        const raw = await response.text();
        let data = null;
        if (raw) {
            try { data = JSON.parse(raw); } catch (_) { data = raw; }
        }

        if (!response.ok) {
            // Trip do circuit breaker: AC bloqueou deletes de contato no ciclo.
            if (method === 'DELETE' && response.status === 403 && String(endpoint).startsWith('contacts/')) {
                if (!isContactDeleteBlocked()) {
                    console.warn('🧯 AC: DELETE de contato bloqueado pelo AC (cota do ciclo esgotada). Desligando deletes por 6h — unsubscribe segue liberando cota.');
                }
                contactDeleteBlockedUntil = Date.now() + 6 * 60 * 60 * 1000;
                return null;
            }
            console.error(`❌ AC API Error [${method} ${endpoint}] (HTTP ${response.status}):`, data || '(empty body)');
            return null;
        }

        // Empty / non-JSON body on a 2xx (typical for DELETE) = success.
        if (data === null || typeof data === 'string') {
            return { ok: true, status: response.status };
        }

        return data;
    } catch (error) {
        console.error(`❌ AC API Request failed [${method} ${endpoint}]:`, error.message);
        return null;
    }
}

/**
 * Make an API v1 request to ActiveCampaign (for message/campaign operations)
 */
async function apiV1Request(action, params = {}) {
    if (!isConfigured()) return null;

    const url = `${AC_API_URL}/admin/api.php`;
    const searchParams = new URLSearchParams({
        api_key: AC_API_KEY,
        api_action: action,
        api_output: 'json',
        ...params
    });

    try {
        const response = await fetch(`${url}?${searchParams.toString()}`, {
            method: 'GET'
        });
        return await response.json();
    } catch (error) {
        console.error(`❌ AC API v1 Request failed [${action}]:`, error.message);
        return null;
    }
}

/**
 * Load tag and list IDs from ActiveCampaign (cached)
 */
async function loadCache() {
    if (cacheLoaded || !isConfigured()) return;

    try {
        // Load all tags
        let offset = 0;
        const allTags = [];
        while (true) {
            const data = await apiRequest('GET', `tags?limit=100&offset=${offset}`);
            if (!data || !data.tags || data.tags.length === 0) break;
            allTags.push(...data.tags);
            if (data.tags.length < 100) break;
            offset += 100;
        }

        for (const tag of allTags) {
            tagIdCache[tag.tag] = tag.id;
        }

        // Load all lists. The account has DUPLICATE lists with identical
        // names (auto-created when this cache failed to load during the
        // contact-limit outage). The recovery campaigns are bound to the
        // ORIGINAL lists (lowest id), so always resolve a name to its lowest
        // id — otherwise we subscribe contacts to an empty duplicate and every
        // campaign_send fails with "unsubscribed in all lists".
        let listOffset = 0;
        while (true) {
            const listsData = await apiRequest('GET', `lists?limit=100&offset=${listOffset}`);
            const lists = listsData?.lists || [];
            if (lists.length === 0) break;
            for (const list of lists) {
                const existing = listIdCache[list.name];
                if (existing === undefined || Number(list.id) < Number(existing)) {
                    listIdCache[list.name] = list.id;
                }
            }
            if (lists.length < 100) break;
            listOffset += 100;
        }

        cacheLoaded = true;
        console.log(`📧 ActiveCampaign cache loaded: ${Object.keys(tagIdCache).length} tags, ${Object.keys(listIdCache).length} lists`);
    } catch (error) {
        console.error('❌ Failed to load AC cache:', error.message);
    }
}

/**
 * Get or create a tag by name
 */
async function getOrCreateTag(tagName) {
    await loadCache();

    if (tagIdCache[tagName]) {
        return tagIdCache[tagName];
    }

    // Create tag
    const data = await apiRequest('POST', 'tags', {
        tag: {
            tag: tagName,
            tagType: 'contact',
            description: `Whats Spy auto-created tag: ${tagName}`
        }
    });

    if (data && data.tag) {
        tagIdCache[tagName] = data.tag.id;
        return data.tag.id;
    }

    return null;
}

/**
 * Get or create a list by name
 */
async function getOrCreateList(listName) {
    await loadCache();

    if (listIdCache[listName]) {
        return listIdCache[listName];
    }

    // Before creating, verify by exact name against AC directly — the cache
    // may simply have failed to load (which is exactly how duplicate lists got
    // created in the first place). Resolve to the lowest matching id.
    try {
        const existing = await apiRequest('GET', `lists?filters[name]=${encodeURIComponent(listName)}&limit=100`);
        const matches = (existing?.lists || []).filter((l) => l.name === listName);
        if (matches.length > 0) {
            let best = null;
            for (const l of matches) {
                if (best === null || Number(l.id) < Number(best)) best = l.id;
            }
            listIdCache[listName] = best;
            return best;
        }
    } catch (_) { /* fall through to create */ }

    // Create list
    const data = await apiRequest('POST', 'lists', {
        list: {
            name: listName,
            stringid: listName.toLowerCase().replace(/[^a-z0-9]/g, '-'),
            sender_url: 'https://Whats Spy',
            sender_reminder: 'You signed up for Whats Spy monitoring service.'
        }
    });

    if (data && data.list) {
        listIdCache[listName] = data.list.id;
        return data.list.id;
    }

    return null;
}

// Idioma -> palavra usada no nome da lista de comprador no AC.
const LANG_WORD = { en: 'ingles', es: 'espanhol', fr: 'frances', it: 'italiano', de: 'alemao', pt: 'portugues' };

/**
 * Resolve o ID de uma lista casando o nome de forma CASE-INSENSITIVE.
 * As listas do comprador têm caixa inconsistente ("comprou spy ingles" x
 * "Comprou Spy Frances"); um match exato criaria duplicata vazia (sem a
 * automação de entrega). Aqui achamos a existente (menor id) ignorando caixa;
 * só cria (via getOrCreateList) se realmente não existir nenhuma.
 */
async function getListIdCI(listName) {
    await loadCache();
    if (listIdCache[listName]) return listIdCache[listName];
    const target = String(listName).trim().toLowerCase();
    let best = null;
    for (const [name, id] of Object.entries(listIdCache)) {
        if (String(name).trim().toLowerCase() === target) {
            if (best === null || Number(id) < Number(best)) best = id;
        }
    }
    if (best !== null) return best;
    // Não existe em nenhuma caixa -> cria (nome canônico minúsculo).
    return await getOrCreateList(listName);
}

/**
 * Nome da lista de comprador para (funil, idioma).
 * funnelType: 'spy' (WhatsApp) | 'gram' (Instagram).
 */
function buyerListName(funnelType, language) {
    const base = funnelType === 'gram' ? 'comprou gram' : (funnelType === 'tinder' ? 'comprou tinder' : 'comprou spy');
    const word = LANG_WORD[String(language || 'en').toLowerCase()] || 'ingles';
    return `${base} ${word}`;
}

/**
 * Create or update a contact in ActiveCampaign
 */
async function syncContact(email, firstName = '', phone = '', customFields = {}) {
    if (!isConfigured() || !email) return null;

    const contactData = {
        contact: {
            email: email,
            firstName: firstName || '',
            phone: phone || ''
        }
    };

    // Try to sync (create or update)
    const data = await apiRequest('POST', 'contact/sync', contactData);

    if (data && data.contact) {
        return data.contact.id;
    }

    return null;
}

/**
 * Add a tag to a contact
 */
async function addTagToContact(contactId, tagId) {
    if (!contactId || !tagId) return false;

    const data = await apiRequest('POST', 'contactTags', {
        contactTag: {
            contact: String(contactId),
            tag: String(tagId)
        }
    });

    return !!data;
}

/**
 * Define o valor de um campo personalizado no contato (api/3 fieldValues).
 * Usado pra passar o link de acesso dinâmico que a automação de SMS do AC usa
 * (%ACCESS_LINK%). fieldId = id do campo criado no painel do AC.
 */
async function setFieldValue(contactId, fieldId, value) {
    if (!contactId || !fieldId) return false;
    const data = await apiRequest('POST', 'fieldValues', {
        fieldValue: { contact: String(contactId), field: String(fieldId), value: String(value == null ? '' : value) }
    });
    return !!data;
}

/**
 * Remove a tag from a contact
 */
async function removeTagFromContact(contactId, tagName) {
    if (!contactId || !tagName) return false;

    await loadCache();
    const tagId = tagIdCache[tagName];
    if (!tagId) return false;

    // Find the contactTag ID first
    const data = await apiRequest('GET', `contacts/${contactId}/contactTags`);
    if (!data || !data.contactTags) return false;

    const contactTag = data.contactTags.find(ct => ct.tag === String(tagId));
    if (!contactTag) return false;

    await apiRequest('DELETE', `contactTags/${contactTag.id}`);
    return true;
}

/**
 * Find a contact by email. Returns { id, ... } or null.
 */
async function findContactByEmail(email) {
    if (!email) return null;
    const data = await apiRequest('GET', `contacts?email=${encodeURIComponent(email)}`);
    if (data?.contacts?.length > 0) return data.contacts[0];
    return null;
}

/**
 * Unsubscribe a contact from a single list (status=2). We already know
 * listId + contactId from the send, so this is one POST — no lookup.
 */
async function unsubscribeFromList(contactId, listId) {
    if (!contactId || !listId) return false;
    const data = await apiRequest('POST', 'contactLists', {
        contactList: { list: String(listId), contact: String(contactId), status: 2 }
    });
    return !!data;
}

// ── Desligamento nosso vs. opt-out do comprador ──────────────────────────
// O ciclo do blast é: inscreve na lista → envia → desinscreve e deleta, só pra
// caber no limite de contatos do AC. Só que o AC dispara um webhook de
// `unsubscribe` nessa hora, e o receptor tratava isso como "a pessoa pediu pra
// sair" e suprimia o endereço PARA SEMPRE. Resultado medido: 41.779 supressões
// por ac_unsubscribe em 14 dias contra 115 bounces reais — ~9 mil endereços
// destruídos por dia pela nossa própria limpeza, e a sequência 2–6 nunca podia
// sair porque 100% de quem recebia o #1 saía suprimido.
// Aqui a gente marca o desligamento que é NOSSO; o webhook consulta essa marca
// e ignora só ela. Opt-out de verdade, bounce e spam continuam suprimindo.
let selfReleaseReady = false;
async function ensureSelfReleaseTable() {
    if (selfReleaseReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS ac_self_release (
        email TEXT PRIMARY KEY,
        at    TIMESTAMPTZ NOT NULL DEFAULT now()
    )`).catch(() => {});
    selfReleaseReady = true;
}

async function noteSelfRelease(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return;
    try {
        await ensureSelfReleaseTable();
        await pool.query(
            `INSERT INTO ac_self_release (email, at) VALUES ($1, now())
             ON CONFLICT (email) DO UPDATE SET at = now()`, [e]);
    } catch (e2) {
        console.error('AC: noteSelfRelease falhou:', e2.message);
    }
}

// Janela de confiança. O robô suprime em ~60s (mediana medida); descadastro de
// gente real só aparece depois de mais de uma hora, porque exige abrir o e-mail
// e clicar. 30 min cobre atraso de webhook com folga sem engolir opt-out real.
const SELF_RELEASE_WINDOW_MIN = parseInt(process.env.AC_SELF_RELEASE_WINDOW_MIN || '30', 10);

async function wasSelfRelease(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return false;
    try {
        await ensureSelfReleaseTable();
        const r = await pool.query(
            `SELECT 1 FROM ac_self_release
              WHERE email = $1 AND at > now() - ($2 || ' minutes')::interval LIMIT 1`,
            [e, String(SELF_RELEASE_WINDOW_MIN)]);
        return r.rows.length > 0;
    } catch (_) {
        // Na dúvida, suprime: perder um endereço é menos grave que ignorar um
        // opt-out legítimo.
        return false;
    }
}

/**
 * After a blast send: take the contact OFF the list (awaited) then DELETE
 * them from the account (best-effort). Pattern: subscribe → send → remove.
 * Unsubscribe frees "active contacts"; delete frees "total contacts".
 * Never throws — a cleanup miss must not fail the send log.
 * `email` marca a limpeza como nossa pro webhook do AC (ver acima).
 */
async function releaseAfterSend(contactId, listId, email) {
    if (!contactId) return false;
    // Registra ANTES de desinscrever: o webhook do AC chega em ~1s e precisa
    // encontrar a marca aqui pra não confundir esta limpeza com um opt-out do
    // comprador. Ver noteSelfRelease.
    if (email) await noteSelfRelease(email);
    try {
        if (listId) await unsubscribeFromList(contactId, listId);
        else await unsubscribeFromAllLists(contactId);
    } catch (e) {
        console.error(`AC: unsubscribe after send failed for ${contactId}:`, e.message);
    }
    try {
        await deleteContact(contactId);
    } catch (e) {
        console.error(`AC: delete after send failed for ${contactId}:`, e.message);
    }
    return true;
}

/**
 * Unsubscribe a contact from ALL lists they're currently on.
 * This is the reliable way to ensure contacts leave lists after the funnel.
 */
async function unsubscribeFromAllLists(contactId) {
    if (!contactId) return 0;

    const data = await apiRequest('GET', `contacts/${contactId}/contactLists`);
    if (!data?.contactLists) return 0;

    let removed = 0;
    for (const cl of data.contactLists) {
        if (String(cl.status) === '1') {
            const r = await apiRequest('POST', 'contactLists', {
                contactList: { list: String(cl.list), contact: String(contactId), status: 2 }
            });
            if (r) removed++;
        }
    }
    if (removed > 0) console.log(`📧 AC: Unsubscribed contact ${contactId} from ${removed} lists`);
    return removed;
}

/**
 * Full cleanup: find contact by email → unsubscribe from all lists → delete.
 * Returns true if the contact was successfully removed.
 */
/**
 * Lightweight cleanup: only unsubscribe from all lists (status=2).
 * Useful when the AC plan delete-quota is exhausted and we just need
 * to free the lead from active lists (which is what counts for billing).
 * Returns true if at least one list was unsubscribed (or there was nothing to do).
 */
async function unsubscribeOnlyByEmail(email) {
    if (!email) return false;
    const contact = await findContactByEmail(email);
    if (!contact) return true;
    await unsubscribeFromAllLists(contact.id);
    return true;
}

async function fullCleanupByEmail(email) {
    if (!email) return false;

    const contact = await findContactByEmail(email);
    if (!contact) return true; // already gone

    // Faxina nossa, não opt-out do comprador — ver noteSelfRelease.
    await noteSelfRelease(email);
    await unsubscribeFromAllLists(contact.id);

    // Se o AC bloqueou deletes no ciclo, o unsubscribe acima já liberou a cota
    // de contato ativo (que é o que conta). Não desperdiça chamadas de DELETE.
    if (isContactDeleteBlocked()) return true;

    const deleted = await deleteContact(contact.id);
    if (!deleted) {
        // Não faz retry se o delete acabou de ser bloqueado (evita spam e gasto
        // de rate-limit); o unsubscribe já resolveu a cobrança.
        if (isContactDeleteBlocked()) return true;
        console.log(`⚠️ AC: Delete failed for ${email} (id ${contact.id}), retrying...`);
        await new Promise(r => setTimeout(r, 500));
        return await deleteContact(contact.id);
    }
    return true;
}

/**
 * Delete a contact from ActiveCampaign entirely
 * This frees up the contact slot in the plan
 */
async function deleteContact(contactId) {
    if (!contactId) return false;
    // Circuit breaker: AC bloqueou deletes neste ciclo — nem tenta (poupa
    // rate-limit e log). O unsubscribe já libera a cota de contato ativo.
    if (isContactDeleteBlocked()) return false;
    try {
        const result = await apiRequest('DELETE', `contacts/${contactId}`);
        if (result === null) {
            console.log(`⚠️ AC: Delete contact ${contactId} may have failed (null response)`);
            return false;
        }
        console.log(`🗑️ AC: Deleted contact ${contactId} from account`);
        return true;
    } catch (error) {
        console.error(`AC: Error deleting contact ${contactId}:`, error.message);
        return false;
    }
}

/**
 * Subscribe a contact to a list
 */
async function subscribeToList(contactId, listId) {
    if (!contactId || !listId) return false;

    const data = await apiRequest('POST', 'contactLists', {
        contactList: {
            list: String(listId),
            contact: String(contactId),
            status: 1 // 1 = subscribed
        }
    });

    return !!data;
}

/**
 * MAIN FUNCTION: Process a funnel event and sync with ActiveCampaign
 * 
 * @param {string} eventType - One of: lead_captured, checkout_abandoned, sale_cancelled, sale_approved, sale_refunded, sale_chargeback
 * @param {string} language - 'en' or 'es'
 * @param {object} contactInfo - { email, name, phone, targetPhone, whatsapp }
 */
async function processEvent(eventType, language, contactInfo, options = {}) {
    if (!isConfigured()) {
        return { success: false, reason: 'ActiveCampaign not configured' };
    }

    // GATE do sync de LEAD → AC. `lead_captured` só inscrevia o lead na lista
    // "Whats Spy - Leads <lang>", que NINGUÉM lê: as audiências de esteira e de
    // blast saem todas do Postgres, e a lista só crescia (7.170 em EN, o maior
    // consumidor da cota de contatos ativos do plano — estourou o teto de
    // 15.000 em 17/09). É contato ativo que nunca vira envio: puro custo. Fica
    // desligado por padrão; AC_LEAD_SYNC=1 religa se um dia uma automação nativa
    // do AC voltar a depender disso. NÃO afeta entrega (o acesso sai pelo
    // backend/automações de venda) nem recuperação (código próprio).
    if (eventType === 'lead_captured' && process.env.AC_LEAD_SYNC !== '1') {
        return { success: true, skipped: 'lead_sync_disabled' };
    }

    // GATE do sync CRM de recuperação/reembolso → AC. Mesma história do
    // lead_captured: `checkout_abandoned`, `sale_cancelled` e `sale_refunded` só
    // inscreviam o contato nas listas "Checkout Abandon / Sale Cancelled /
    // Solicitou-Reembolso <lang>", que NINGUÉM lê pra enviar — a recuperação é
    // 100% código próprio (Postgres + Resend/esteiras + blasts com lista própria
    // de asset). Essas listas só acumulavam contato ATIVO consumindo a cota do
    // plano (Sale Cancelled EN 1.664, Checkout Abandon EN 1.078 etc.). Desligado
    // por padrão; AC_CRM_SYNC=1 religa se um dia uma automação nativa do AC
    // voltar a depender. NÃO afeta recuperação (código próprio) nem entrega
    // (backend/automações de venda, ver BACKEND_DELIVERY). A limpeza dos
    // recuperados no sale_approved (passo 5) vira no-op inofensivo.
    if (['checkout_abandoned', 'sale_cancelled', 'sale_refunded'].includes(eventType)
        && process.env.AC_CRM_SYNC !== '1') {
        return { success: true, skipped: 'crm_sync_disabled' };
    }

    const lang = language === 'es' ? 'es' : 'en';
    const { email, name, phone, targetPhone, whatsapp } = contactInfo;

    if (!email) {
        return { success: false, reason: 'No email provided' };
    }

    try {
        console.log(`📧 AC Event: ${eventType} [${lang.toUpperCase()}] for ${email}`);

        // 1. Create/update contact
        const contactId = await syncContact(email, name, phone || whatsapp);
        if (!contactId) {
            // Most common cause in production: the AC plan active-contact
            // limit is exhausted, so contact/sync fails and the buyer never
            // enters the recovery automation. Persist the event so a retry
            // cron can replay it once slots free up — otherwise the recovery
            // (and its sale) is lost forever. `_fromRetry` avoids re-queueing
            // while the queue itself is being drained.
            if (!options._fromRetry) {
                await enqueueFailedSync({
                    email, eventType, language: lang,
                    name: name || '', phone: phone || whatsapp || '',
                    error: 'syncContact returned null (likely AC contact limit)',
                });
            }
            return { success: false, reason: 'Failed to sync contact', queuedForRetry: !options._fromRetry };
        }

        const funnelType = ['gram', 'tinder'].includes(options.funnelType) ? options.funnelType : 'spy';
        const fullLang = String(language || 'en').toLowerCase();
        const skipDeliveryAutomation = eventType === 'sale_approved'
            && AC_AUTOMATION_DELIVERY.has(`${funnelType}:${fullLang}`);

        // 2-3. Tag. Em spy EN/ES/FR o backend manda o acesso; tag+lista são o
        // gatilho das automações 33/44/35 e duplicariam o e-mail.
        if (!skipDeliveryAutomation) {
            const tagMapping = TAG_MAP[eventType];
            if (!tagMapping || !tagMapping[lang]) {
                return { success: false, reason: `Unknown event type: ${eventType}` };
            }
            const tagName = tagMapping[lang];
            const tagId = await getOrCreateTag(tagName);
            if (!tagId) {
                return { success: false, reason: `Failed to get/create tag: ${tagName}` };
            }
            await addTagToContact(contactId, tagId);
        } else {
            console.log(`📧 AC: skip tag/lista de automação (${funnelType}/${fullLang}) — entrega pelo backend`);
        }

        // 4. Subscribe to corresponding list (if exists)
        if (eventType === 'sale_approved') {
            if (!skipDeliveryAutomation) {
                const listName = buyerListName(funnelType, language);
                // Listas spy/gram já existem no AC; a do Tinder nasce aqui na 1ª venda.
                const listId = funnelType === 'tinder' ? await getOrCreateList(listName) : await getListIdCI(listName);
                if (listId) {
                    await subscribeToList(contactId, listId);
                    console.log(`📧 AC: comprador inscrito em "${listName}" (id ${listId}) para ${email}`);
                } else {
                    console.error(`⚠️ AC: lista de comprador não resolvida: "${listName}" (${email})`);
                }
            }
        } else {
            const listMapping = LIST_MAP[eventType];
            if (listMapping && listMapping[lang]) {
                const listId = await getOrCreateList(listMapping[lang]);
                if (listId) {
                    await subscribeToList(contactId, listId);
                }
            }
        }

        // 5. If buyer/approved, remove recovery tags AND unsubscribe from recovery lists
        if (eventType === 'sale_approved') {
            const recoveryTags = [
                TAG_MAP['lead_captured']?.[lang],
                TAG_MAP['checkout_abandoned']?.[lang],
                TAG_MAP['sale_cancelled']?.[lang]
            ].filter(Boolean);

            for (const recoveryTag of recoveryTags) {
                await removeTagFromContact(contactId, recoveryTag);
            }

            const recoveryLists = [
                LIST_MAP['checkout_abandoned']?.[lang],
                LIST_MAP['sale_cancelled']?.[lang]
            ].filter(Boolean);

            for (const listName of recoveryLists) {
                try {
                    const listId = await getOrCreateList(listName);
                    if (!listId) continue;

                    const check = await apiRequest('GET', `contactLists?filters[contact]=${contactId}&filters[listid]=${listId}&filters[status]=1`);
                    const isSubscribed = check?.contactLists?.length > 0;
                    if (!isSubscribed) continue;

                    await apiRequest('POST', 'contactLists', {
                        contactList: {
                            list: String(listId),
                            contact: String(contactId),
                            status: 2
                        }
                    });
                } catch (unsubErr) {
                    console.error(`AC: Error unsubscribing from ${listName}:`, unsubErr.message);
                }
            }

            console.log(`📧 AC: Removed recovery tags + unsubscribed from recovery lists for buyer ${email}`);
        }

        console.log(`✅ AC Event processed: ${eventType} [${lang.toUpperCase()}] → tag "${tagName}" added to ${email}`);
        return { success: true, contactId, tagName };

    } catch (error) {
        console.error(`❌ AC processEvent error:`, error.message);
        return { success: false, reason: error.message };
    }
}

// ==================== USAGE / LIMIT MONITORING ====================

/**
 * Contatos ATIVOS na conta (status=1) — este e o numero que o plano cobra e
 * que aparece no painel do AC ("Limite de contatos"). NAO usar o total de
 * registros (contacts?limit=1), porque ele inclui desinscritos/bounced/inativos
 * (centenas de milhares no historico) e daria um falso "capped". status=1 = ativo.
 */
async function getTotalContacts() {
    const data = await apiRequest('GET', 'contacts?status=1&limit=1');
    if (data && data.meta) return parseInt(data.meta.total || 0, 10);
    // Fallback: se o filtro por status nao retornar meta, usa o total bruto.
    const all = await apiRequest('GET', 'contacts?limit=1');
    return parseInt(all?.meta?.total || 0, 10);
}

/**
 * Usage snapshot for the admin panel + alert cron. Combines the contact
 * total with the count of pending sync failures (the REAL signal that the
 * account is capped: contact/sync starts failing the moment we hit it).
 */
async function getUsageSnapshot() {
    const total = await getTotalContacts();
    const pendingFailures = await countPendingSyncFailures(120);
    const limit = AC_CONTACT_LIMIT;
    const pct = limit > 0 ? Math.round((total / limit) * 1000) / 10 : 0;
    return {
        total,
        limit,
        remaining: Math.max(0, limit - total),
        pct,
        pendingFailures,
        // "capped" so quando ha um VOLUME de falhas de sync (sinal real de conta
        // no teto) ou quando os contatos ATIVOS batem o limite do plano. Uma
        // falha isolada (transiente) nao deve acender o alarme.
        capped: pendingFailures >= 25 || (limit > 0 && total >= limit),
    };
}

/**
 * Count subscribed (status=1) memberships on a list.
 */
async function countSubscribedOnList(listId) {
    // IMPORTANTE: o endpoint /contactLists IGNORA filters[listid] (retorna o
    // total GLOBAL de memberships). O jeito confiável no AC v3 é /contacts com
    // os query params diretos listid + status (status=1 = ativo NAQUELA lista).
    const data = await apiRequest(
        'GET',
        `contacts?listid=${listId}&status=1&limit=1`,
    );
    return parseInt(data?.meta?.total || 0, 10);
}

// ==================== BULK CLEANUP (FREE ACTIVE-CONTACT SLOTS) ====================

/**
 * Unsubscribe (status=2) subscribed contacts from one or more lists, freeing
 * active-contact slots WITHOUT relying on the AC delete-quota. Only touches
 * the named lists — a contact still subscribed to another list (e.g. a buyer
 * list) stays active, so buyers are not harmed.
 *
 * @param {object} opts
 * @param {string[]} opts.listNames  - exact AC list names to clean
 * @param {number}   opts.max        - max unsubscribes this run (rate-limit guard)
 * @param {number|null} opts.olderThanDays - only unsubscribe memberships older than N days
 * @param {boolean}  opts.dryRun     - when true, only count (no mutation)
 * @returns {Promise<object>} summary
 */
async function unsubscribeStaleFromLists({
    listNames,
    max = 1000,
    olderThanDays = null,
    dryRun = true,
} = {}) {
    if (!isConfigured()) return { error: 'ActiveCampaign not configured' };
    await loadCache();

    // olderThanDays não é mais aplicável: a enumeração agora é por status na
    // lista (contacts?listid=X&status=1), sem data de membership barata.
    const perList = [];
    let totalSubscribed = 0;
    let totalUnsubscribed = 0;

    for (const name of listNames) {
        // Orçamento da rodada esgotado: para de iterar (evita GETs de contagem
        // desnecessários nas listas restantes; elas entram na próxima rodada).
        if (!dryRun && totalUnsubscribed >= max) break;

        const listId = listIdCache[name] || (await getOrCreateList(name));
        if (!listId) {
            perList.push({ list: name, error: 'list not found' });
            continue;
        }

        const subscribed = await countSubscribedOnList(listId);
        totalSubscribed += subscribed;

        if (dryRun) {
            perList.push({ list: name, listId, subscribed });
            continue;
        }

        // IMPORTANTE: /contactLists IGNORA filters[listid] (retorna memberships
        // globais), então enumeramos os assinantes da lista pelo endpoint que
        // funciona: /contacts?listid=X&status=1. Ao dessubscrever (status=2), o
        // contato sai do conjunto status=1, então sempre lemos offset 0 e o
        // conjunto encolhe até drenar.
        let unsub = 0;
        while (totalUnsubscribed < max) {
            const data = await apiRequest(
                'GET',
                `contacts?listid=${listId}&status=1&limit=100`,
            );
            const rows = data?.contacts || [];
            if (rows.length === 0) break;

            let actedThisPage = 0;
            for (const c of rows) {
                if (totalUnsubscribed >= max) break;
                // Varredura de higiene: liberar cota do AC, não opt-out de
                // ninguém. Sem esta marca o webhook devolve cada um destes como
                // "descadastrou" e bloqueia o endereço pra sempre.
                if (c.email) await noteSelfRelease(c.email);
                const r = await apiRequest('POST', 'contactLists', {
                    contactList: { list: String(listId), contact: String(c.id), status: 2 },
                });
                if (r) {
                    unsub++;
                    totalUnsubscribed++;
                    actedThisPage++;
                }
                await new Promise((res) => setTimeout(res, 90)); // ~10 req/s ceiling
            }

            if (actedThisPage === 0) break; // nada restou pra agir
        }

        perList.push({ list: name, listId, subscribed, unsubscribed: unsub });
    }

    return {
        dryRun,
        totalSubscribed,
        totalUnsubscribed,
        max,
        olderThanDays,
        perList,
    };
}

/**
 * DELETE stale lead contacts from one or more lists, freeing plan slots on
 * "total contacts" AC plans (where unsubscribing does NOT free space — only
 * deletion does). Protects buyers: any email with an approved transaction in
 * our DB is skipped, never deleted.
 *
 * Safe because sending is DB-driven: the dispatch flow re-syncs each contact
 * fresh per email, so a deleted lead is simply re-created if still owed an
 * email. We only touch memberships older than `olderThanDays`.
 *
 * @param {object} opts
 * @param {string[]} opts.listNames
 * @param {number}   opts.max            - max deletes this run
 * @param {number|null} opts.olderThanDays - only delete contacts created before N days ago
 * @param {boolean}  opts.dryRun
 */
async function deleteStaleFromLists({
    listNames,
    max = 1000,
    olderThanDays = 21,
    dryRun = true,
} = {}) {
    if (!isConfigured()) return { error: 'ActiveCampaign not configured' };
    await loadCache();

    const cutoff = olderThanDays ? Date.now() - olderThanDays * 86400000 : null;
    const perList = [];
    let totalCandidates = 0;
    let totalDeleted = 0;
    let totalSkippedBuyers = 0;

    for (const name of listNames) {
        const listId = listIdCache[name] || (await getOrCreateList(name));
        if (!listId) {
            perList.push({ list: name, error: 'list not found' });
            continue;
        }

        // Phase 1 — read all contacts on the list (non-mutating, so offset
        // paging is exact).
        const contacts = [];
        let offset = 0;
        while (true) {
            const data = await apiRequest(
                'GET',
                `contacts?listid=${listId}&limit=100&offset=${offset}&orders[cdate]=ASC`,
            );
            const rows = data?.contacts || [];
            if (rows.length === 0) break;
            for (const c of rows) {
                contacts.push({ id: c.id, email: (c.email || '').toLowerCase(), cdate: c.cdate });
            }
            if (rows.length < 100) break;
            offset += 100;
            if (offset > 100000) break; // hard safety cap
        }

        // Phase 2 — age filter.
        const aged = contacts.filter((c) => {
            if (!cutoff) return true;
            const t = c.cdate ? new Date(c.cdate).getTime() : 0;
            return !t || t <= cutoff;
        });

        // Phase 3 — buyer protection: anyone with an approved transaction is
        // kept. If the DB check fails we fail safe and skip ALL deletes.
        const emails = [...new Set(aged.map((c) => c.email).filter(Boolean))];
        let buyerSet = new Set();
        if (emails.length) {
            try {
                const { rows } = await pool.queryRetry(
                    `SELECT DISTINCT lower(email) AS email
                       FROM transactions
                      WHERE status = 'approved' AND lower(email) = ANY($1)`,
                    [emails],
                );
                buyerSet = new Set(rows.map((r) => r.email));
            } catch (e) {
                console.error('❌ AC delete: buyer check failed, skipping deletes:', e.message);
                buyerSet = new Set(emails); // fail safe → delete nothing
            }
        }

        const candidates = aged.filter((c) => c.email && !buyerSet.has(c.email));
        const skippedBuyers = aged.length - candidates.length;
        totalCandidates += candidates.length;
        totalSkippedBuyers += skippedBuyers;

        if (dryRun) {
            perList.push({
                list: name, listId,
                onList: contacts.length, aged: aged.length,
                deletable: candidates.length, skippedBuyers,
            });
            continue;
        }

        let deleted = 0;
        for (const c of candidates) {
            if (totalDeleted >= max) break;
            if (c.email) await noteSelfRelease(c.email);
            const ok = await deleteContact(c.id);
            if (ok) {
                deleted++;
                totalDeleted++;
            }
            await new Promise((res) => setTimeout(res, 90));
        }
        perList.push({ list: name, listId, onList: contacts.length, aged: aged.length, deleted, skippedBuyers });
    }

    return {
        dryRun,
        method: 'delete',
        totalCandidates,
        totalDeleted,
        totalSkippedBuyers,
        max,
        olderThanDays,
        perList,
    };
}

// ==================== SYNC RETRY QUEUE ====================

let syncQueueReady = false;
async function ensureSyncQueueTable() {
    if (syncQueueReady) return;
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS ac_sync_retry_queue (
            id              SERIAL PRIMARY KEY,
            email           TEXT NOT NULL,
            event_type      TEXT NOT NULL,
            language        TEXT NOT NULL,
            name            TEXT,
            phone           TEXT,
            attempts        INT NOT NULL DEFAULT 0,
            last_error      TEXT,
            status          TEXT NOT NULL DEFAULT 'pending',
            created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (email, event_type, language)
        )
    `);
    await pool.queryRetry(
        `CREATE INDEX IF NOT EXISTS ac_sync_retry_due_idx
            ON ac_sync_retry_queue (status, next_attempt_at)`,
    );
    syncQueueReady = true;
}

/**
 * Persist a funnel event whose AC sync failed, so it can be replayed later.
 * Idempotent per (email, event_type, language).
 */
async function enqueueFailedSync({ email, eventType, language, name = '', phone = '', error = '' }) {
    try {
        await ensureSyncQueueTable();
        await pool.queryRetry(
            `INSERT INTO ac_sync_retry_queue (email, event_type, language, name, phone, last_error, status, next_attempt_at)
             VALUES ($1,$2,$3,$4,$5,$6,'pending', NOW() + interval '15 minutes')
             ON CONFLICT (email, event_type, language) DO UPDATE SET
                last_error = EXCLUDED.last_error,
                name = COALESCE(NULLIF(EXCLUDED.name,''), ac_sync_retry_queue.name),
                phone = COALESCE(NULLIF(EXCLUDED.phone,''), ac_sync_retry_queue.phone),
                status = 'pending',
                updated_at = NOW()`,
            [email, eventType, language, name, phone, error.slice(0, 500)],
        );
        console.warn(`📥 AC: queued failed sync for retry → ${email} (${eventType}/${language})`);
    } catch (e) {
        console.error('❌ AC: enqueueFailedSync failed:', e.message);
    }
}

/** Count pending retries touched within the last `minutes` (alert signal). */
async function countPendingSyncFailures(minutes = 120) {
    try {
        await ensureSyncQueueTable();
        const { rows } = await pool.queryRetry(
            `SELECT COUNT(*)::int AS n FROM ac_sync_retry_queue
              WHERE status = 'pending' AND updated_at > NOW() - ($1 || ' minutes')::interval`,
            [String(minutes)],
        );
        return rows[0]?.n || 0;
    } catch (e) {
        return 0;
    }
}

/**
 * Drain the retry queue: replay due, pending events through processEvent.
 * Uses exponential backoff and gives up after 8 attempts.
 */
async function processSyncRetryQueue({ max = 50 } = {}) {
    if (!isConfigured()) return { processed: 0, recovered: 0 };
    try {
        await ensureSyncQueueTable();
    } catch (e) {
        return { processed: 0, recovered: 0, error: e.message };
    }

    const { rows } = await pool.queryRetry(
        `SELECT id, email, event_type, language, name, phone, attempts
           FROM ac_sync_retry_queue
          WHERE status = 'pending' AND next_attempt_at <= NOW() AND attempts < 8
          ORDER BY next_attempt_at ASC
          LIMIT $1`,
        [max],
    );

    let recovered = 0;
    for (const row of rows) {
        const result = await processEvent(
            row.event_type,
            row.language,
            { email: row.email, name: row.name || '', phone: row.phone || '' },
            { _fromRetry: true },
        );

        if (result && result.success) {
            await pool.queryRetry(
                `UPDATE ac_sync_retry_queue SET status='done', updated_at=NOW() WHERE id=$1`,
                [row.id],
            );
            recovered++;
        } else {
            const attempts = (row.attempts || 0) + 1;
            // Backoff: 15min, 30, 60, 120 ... capped at 12h.
            const backoffMin = Math.min(720, 15 * Math.pow(2, attempts - 1));
            await pool.queryRetry(
                `UPDATE ac_sync_retry_queue
                    SET attempts=$2,
                        status = CASE WHEN $2 >= 8 THEN 'failed' ELSE 'pending' END,
                        last_error=$3,
                        next_attempt_at = NOW() + ($4 || ' minutes')::interval,
                        updated_at=NOW()
                  WHERE id=$1`,
                [row.id, attempts, (result?.reason || 'unknown').slice(0, 500), String(backoffMin)],
            );
        }
    }

    if (recovered > 0) console.log(`📤 AC: retry queue recovered ${recovered}/${rows.length} events`);
    return { processed: rows.length, recovered };
}

function invalidateCache() {
    listIdCache = {};
    tagIdCache = {};
    cacheLoaded = false;
    console.log('📧 ActiveCampaign cache invalidated');
}

module.exports = {
    isConfigured,
    processEvent,
    syncContact,
    addTagToContact,
    removeTagFromContact,
    setFieldValue,
    subscribeToList,
    unsubscribeFromList,
    releaseAfterSend,
    wasSelfRelease,
    deleteContact,
    findContactByEmail,
    unsubscribeFromAllLists,
    unsubscribeOnlyByEmail,
    fullCleanupByEmail,
    getOrCreateTag,
    getOrCreateList,
    getListIdCI,
    buyerListName,
    loadCache,
    invalidateCache,
    apiRequest,
    apiV1Request,
    // usage / limit monitoring
    getTotalContacts,
    getUsageSnapshot,
    countSubscribedOnList,
    // bulk cleanup
    unsubscribeStaleFromLists,
    deleteStaleFromLists,
    // sync retry queue
    enqueueFailedSync,
    countPendingSyncFailures,
    processSyncRetryQueue,
    AC_CONTACT_LIMIT,
    TAG_MAP,
    LIST_MAP
};
