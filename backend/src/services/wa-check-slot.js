/**
 * Limita concorrência de /api/whatsapp-check (Rapid + scraper + Z-API em paralelo por pedido).
 * Evita rajadas que disparam timeout/429 no RapidAPI.
 */

const MAX = Math.max(2, Math.min(50, parseInt(process.env.WHATSAPP_CHECK_MAX_CONCURRENT || '14', 10)));

let _active = 0;
const _queue = [];

function _release() {
    _active--;
    const next = _queue.shift();
    if (next) next();
}

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function withWaCheckSlot(fn) {
    return new Promise((resolve, reject) => {
        function run() {
            _active++;
            Promise.resolve()
                .then(fn)
                .then(
                    (v) => {
                        _release();
                        resolve(v);
                    },
                    (e) => {
                        _release();
                        reject(e);
                    }
                );
        }
        if (_active < MAX) {
            run();
        } else {
            _queue.push(run);
        }
    });
}

function getWaCheckSlotState() {
    return { maxConcurrent: MAX, active: _active, queued: _queue.length };
}

module.exports = { withWaCheckSlot, getWaCheckSlotState };
