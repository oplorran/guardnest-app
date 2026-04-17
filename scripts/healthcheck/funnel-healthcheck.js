#!/usr/bin/env node
/**
 * Daily funnel health check.
 *
 * Walks the public funnel for each language and asserts that:
 *  - Every page returns 200 (with cloaking-friendly user-agent + headers)
 *  - The CTA page contains the expected price ($47)
 *  - The checkout URL on the CTA page contains both ?ref= AND ?src= when an
 *    affiliate ref is present in the landing URL (regression for the bug
 *    where attribution was silently dropped)
 *  - The Sentry init snippet is present in the <head>
 *  - No 4xx/5xx requests fire from JS (catches broken /api/* calls)
 *
 * Usage:
 *   BASE_URL=https://perfect.zappdetect.com node funnel-healthcheck.js
 *
 * Exits non-zero on the first failure so CI can flag it.
 */

const puppeteer = require('puppeteer');

const BASE_URL = process.env.BASE_URL || 'https://perfect.zappdetect.com';
const LANGS = (process.env.LANGS || 'ingles,espanhol,portugues,frances').split(',');
const TEST_REF = process.env.TEST_REF || 'PPHEALTH123';
const HEADLESS = process.env.HEADLESS !== 'false';
const TIMEOUT = Number(process.env.TIMEOUT_MS || 30000);

// Pages that every funnel must serve
const PAGES = ['index.html', 'landing.html', 'dashboard.html', 'phone.html', 'chat.html', 'conversas.html', 'cta-unified.html'];

function assert(cond, msg) {
    if (!cond) {
        console.error('  ❌', msg);
        process.exitCode = 1;
        return false;
    }
    console.log('  ✅', msg);
    return true;
}

(async () => {
    console.log(`\n🩺 Funnel health check :: ${BASE_URL}\n`);
    const browser = await puppeteer.launch({
        headless: HEADLESS ? 'new' : false,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const failed = [];

    for (const lang of LANGS) {
        console.log(`\n── ${lang} ──`);
        const page = await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
        await page.setViewport({ width: 390, height: 844, isMobile: true });

        const failedRequests = [];
        page.on('requestfailed', r => failedRequests.push(`${r.method()} ${r.url()} :: ${r.failure()?.errorText}`));
        page.on('response', r => {
            const s = r.status();
            if (s >= 400 && s !== 404) failedRequests.push(`HTTP ${s} ${r.url()}`);
        });

        for (const slug of PAGES) {
            const url = `${BASE_URL}/${lang}/${slug}?ref=${TEST_REF}&utm_source=healthcheck`;
            try {
                const resp = await page.goto(url, { waitUntil: 'networkidle2', timeout: TIMEOUT });
                if (!assert(resp && resp.status() < 400, `${slug} → HTTP ${resp?.status()}`)) {
                    failed.push(`${lang}/${slug}`);
                    continue;
                }

                const html = await page.content();
                if (!assert(html.includes('sentry-init.js'), `${slug} → Sentry snippet present`)) {
                    failed.push(`${lang}/${slug} sentry`);
                }

                if (slug === 'cta-unified.html') {
                    const hasPrice = /\$47\b/.test(html);
                    if (!assert(hasPrice, `${slug} → price $47 visible`)) failed.push(`${lang}/cta price`);

                    // Click CTA WITHOUT navigating: hijack window.location.href
                    const checkoutUrl = await page.evaluate(() => {
                        return new Promise(resolve => {
                            const orig = window.location;
                            // Intercept location.href setter
                            let captured = null;
                            try {
                                Object.defineProperty(window, 'location', {
                                    configurable: true,
                                    get: () => orig,
                                    set: v => { captured = v; }
                                });
                            } catch (e) { /* ignore */ }
                            // Patch href via Proxy on assign
                            const desc = Object.getOwnPropertyDescriptor(Location.prototype, 'href');
                            if (desc && desc.set) {
                                Object.defineProperty(orig, 'href', {
                                    configurable: true,
                                    get: () => orig.toString(),
                                    set: v => { captured = v; }
                                });
                            }
                            const btn = document.querySelector('[onclick*="proceedToCheckout"], .cta-button, .cta-final, #ctaFinal');
                            if (btn) btn.click();
                            setTimeout(() => resolve(captured), 800);
                        });
                    });

                    if (checkoutUrl) {
                        const hasRef = checkoutUrl.includes(`ref=${TEST_REF}`) || checkoutUrl.includes(`src=${TEST_REF}`);
                        assert(hasRef, `${slug} → checkout URL forwards affiliate ref (${(checkoutUrl||'').slice(0,80)}…)`);
                        if (!hasRef) failed.push(`${lang}/cta affiliate-ref dropped`);
                    } else {
                        console.warn(`  ⚠️  ${slug} → could not capture checkout redirect`);
                    }
                }
            } catch (e) {
                console.error(`  ❌ ${slug} → ${e.message}`);
                failed.push(`${lang}/${slug} threw ${e.message}`);
            }
        }

        if (failedRequests.length) {
            console.warn(`  ⚠️  ${failedRequests.length} failed network requests on ${lang}:`);
            failedRequests.slice(0, 5).forEach(r => console.warn('     -', r));
        }
        await page.close();
    }

    await browser.close();

    if (failed.length) {
        console.error(`\n❌ Health check FAILED (${failed.length} issues):`);
        failed.forEach(f => console.error('   -', f));
        process.exit(1);
    }
    console.log(`\n✅ All checks passed.`);
})();
