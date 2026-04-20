/**
 * Phone input mask helper.
 * Applies a visual mask to #phoneInput based on the dial code selected in #countryCode.
 * Internally we still rely on sanitizePhone() (digits only) at submit time, so the mask
 * is purely cosmetic and does not change the network payload.
 *
 * Supports the most common dial codes in our funnels (BR, US/CA, MX, AR, CO, ES, PT,
 * FR, IT, DE, UK, AU, IN, etc.). Unknown DDIs fall back to grouped digits (XXXX XXXX).
 *
 * Activation: include this script before </body> and call ZSPhoneMask.init().
 * Safe to call multiple times — guarded against double init.
 */
(function () {
    'use strict';
    if (window.ZSPhoneMask) return;

    // Mask grammar: 'D' = single digit, anything else = literal char (space, dash, parens).
    // Examples:
    //   '(DD) DDDDD-DDDD'  -> "(11) 91234-5678"
    //   '(DDD) DDD-DDDD'   -> "(415) 555-0123"
    //   'DDDD DDDD'        -> "1234 5678"
    var MASKS = {
        '+55':   '(DD) DDDDD-DDDD',     // Brazil (cell w/ 9th digit)
        '+1':    '(DDD) DDD-DDDD',      // US / CA
        '+1876': '(DDD) DDD-DDDD',      // Jamaica
        '+1868': '(DDD) DDD-DDDD',      // Trinidad & Tobago
        '+1809': '(DDD) DDD-DDDD',      // Dominican Republic
        '+1787': '(DDD) DDD-DDDD',      // Puerto Rico
        '+52':   'DD DDDD DDDD',        // Mexico
        '+54':   'DD DDDD-DDDD',        // Argentina
        '+57':   'DDD DDD DDDD',        // Colombia
        '+56':   'D DDDD DDDD',         // Chile
        '+51':   'DDD DDD DDD',         // Peru
        '+58':   'DDD DDD DDDD',        // Venezuela
        '+593':  'DD DDD DDDD',         // Ecuador
        '+591':  'DDDD DDDD',           // Bolivia
        '+595':  'DDD DDDDDD',          // Paraguay
        '+598':  'DD DDD DDD',          // Uruguay
        '+34':   'DDD DDD DDD',         // Spain
        '+351':  'DDD DDD DDD',         // Portugal
        '+33':   'D DD DD DD DD',       // France
        '+49':   'DDDD DDDDDDD',        // Germany
        '+39':   'DDD DDD DDDD',        // Italy
        '+44':   'DDDD DDDDDD',         // UK
        '+61':   'DDD DDD DDD',         // Australia
        '+91':   'DDDDD DDDDD',         // India
        '+82':   'DD DDDD DDDD',        // South Korea
        '+81':   'DD DDDD DDDD',        // Japan
        '+86':   'DDD DDDD DDDD',       // China
        '+63':   'DDD DDD DDDD',        // Philippines
        '+62':   'DDD DDD DDDD',        // Indonesia
        '+60':   'DD DDD DDDD',         // Malaysia
        '+65':   'DDDD DDDD',           // Singapore
        '+66':   'DD DDD DDDD',         // Thailand
        '+84':   'DD DDD DD DD',        // Vietnam
        '+90':   'DDD DDD DDDD',        // Turkey
        '+7':    'DDD DDD-DD-DD',       // Russia / Kazakhstan
        '+31':   'D DDDDDDDD',          // Netherlands
        '+32':   'DDD DD DD DD',        // Belgium
        '+41':   'DD DDD DD DD',        // Switzerland
        '+43':   'DDD DDD DDDD',        // Austria
        '+46':   'DD DDD DD DD',        // Sweden
        '+47':   'DDD DD DDD',          // Norway
        '+45':   'DD DD DD DD',         // Denmark
        '+358':  'DD DDD DDDD',         // Finland
        '+48':   'DDD DDD DDD',         // Poland
        '+30':   'DDD DDD DDDD',        // Greece
        '+380':  'DD DDD DDDD',         // Ukraine
        '+971':  'DD DDD DDDD',         // UAE
        '+966':  'DD DDD DDDD',         // Saudi Arabia
        '+212':  'DDD DDDDDD',          // Morocco
        '+213':  'DDD DDD DDD',         // Algeria
        '+216':  'DD DDD DDD',          // Tunisia
        '+27':   'DD DDD DDDD',         // South Africa
        '+234':  'DDD DDD DDDD',        // Nigeria
        '+254':  'DDD DDDDDD',          // Kenya
        '+233':  'DD DDD DDDD',         // Ghana
        '+20':   'DD DDDD DDDD'         // Egypt
    };

    function applyMask(digits, mask) {
        if (!mask) return digits;
        var out = '';
        var di = 0;
        for (var i = 0; i < mask.length && di < digits.length; i++) {
            var ch = mask.charAt(i);
            if (ch === 'D') {
                out += digits.charAt(di++);
            } else {
                out += ch;
            }
        }
        // overflow digits go straight through (visible but unmasked)
        if (di < digits.length) out += ' ' + digits.slice(di);
        return out;
    }

    function maxDigitsFor(mask) {
        if (!mask) return 15;
        var n = 0;
        for (var i = 0; i < mask.length; i++) if (mask.charAt(i) === 'D') n++;
        return n + 4; // small safety margin (some users include trunk prefix etc.)
    }

    function format(value, dial) {
        var digits = String(value || '').replace(/\D/g, '');
        var mask = MASKS[dial];
        if (mask) {
            var max = maxDigitsFor(mask);
            if (digits.length > max) digits = digits.slice(0, max);
            return applyMask(digits, mask);
        }
        // unknown country: keep digits only, soft-cap at 15
        if (digits.length > 15) digits = digits.slice(0, 15);
        return digits;
    }

    function init(opts) {
        opts = opts || {};
        var inp = document.getElementById(opts.inputId || 'phoneInput');
        var sel = document.getElementById(opts.selectId || 'countryCode');
        if (!inp || !sel) return;
        if (inp.dataset.zsMasked === '1') return;
        inp.dataset.zsMasked = '1';

        function reformat() {
            var caretEnd = inp.selectionEnd;
            var beforeLen = inp.value.length;
            var formatted = format(inp.value, sel.value);
            if (formatted !== inp.value) {
                inp.value = formatted;
                // try to keep caret at end when typing forward
                try {
                    var delta = formatted.length - beforeLen;
                    var newPos = (caretEnd != null) ? caretEnd + delta : formatted.length;
                    if (newPos < 0) newPos = 0;
                    if (newPos > formatted.length) newPos = formatted.length;
                    inp.setSelectionRange(newPos, newPos);
                } catch (e) {}
            }
        }

        inp.addEventListener('input', reformat);
        sel.addEventListener('change', function () {
            reformat();
        });
        // run once on init in case the field is pre-filled (e.g., resume flow)
        reformat();
    }

    window.ZSPhoneMask = { init: init, format: format, _masks: MASKS };
})();
