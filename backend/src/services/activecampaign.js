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
        en: 'Whats Spy - Refund EN',
        es: 'Whats Spy - Refund ES',
        fr: 'Whats Spy - Refund FR',
        pt: 'Whats Spy - Refund PT'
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

        // Load all lists
        const listsData = await apiRequest('GET', 'lists?limit=100');
        if (listsData && listsData.lists) {
            for (const list of listsData.lists) {
                listIdCache[list.name] = list.id;
            }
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

    await unsubscribeFromAllLists(contact.id);

    const deleted = await deleteContact(contact.id);
    if (!deleted) {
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
async function processEvent(eventType, language, contactInfo) {
    if (!isConfigured()) {
        return { success: false, reason: 'ActiveCampaign not configured' };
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
            return { success: false, reason: 'Failed to sync contact' };
        }

        // 2. Get the tag for this event + language
        const tagMapping = TAG_MAP[eventType];
        if (!tagMapping || !tagMapping[lang]) {
            return { success: false, reason: `Unknown event type: ${eventType}` };
        }

        const tagName = tagMapping[lang];
        const tagId = await getOrCreateTag(tagName);
        if (!tagId) {
            return { success: false, reason: `Failed to get/create tag: ${tagName}` };
        }

        // 3. Add tag to contact (this triggers the automation in AC)
        await addTagToContact(contactId, tagId);

        // 4. Subscribe to corresponding list (if exists)
        const listMapping = LIST_MAP[eventType];
        if (listMapping && listMapping[lang]) {
            const listId = await getOrCreateList(listMapping[lang]);
            if (listId) {
                await subscribeToList(contactId, listId);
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
    subscribeToList,
    deleteContact,
    findContactByEmail,
    unsubscribeFromAllLists,
    unsubscribeOnlyByEmail,
    fullCleanupByEmail,
    getOrCreateTag,
    getOrCreateList,
    loadCache,
    invalidateCache,
    apiRequest,
    apiV1Request,
    TAG_MAP,
    LIST_MAP
};
