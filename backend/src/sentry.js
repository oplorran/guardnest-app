/**
 * Sentry instrumentation
 *
 * MUST be required at the very top of server.js (before any other require()
 * that imports Express, http, etc.) so the auto-instrumentation can patch them.
 *
 * Set SENTRY_DSN env var to enable. If absent, Sentry is a no-op.
 */

const Sentry = require('@sentry/node');

const dsn = process.env.SENTRY_DSN;
const enabled = !!dsn;

if (enabled) {
    Sentry.init({
        dsn,
        environment: process.env.NODE_ENV || 'production',
        release: process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_SHA || undefined,
        tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0.05),
        profilesSampleRate: 0,
        sendDefaultPii: false,
        beforeSend(event) {
            // Drop noisy expected errors
            if (event?.exception?.values?.[0]?.value?.includes('CORS not allowed')) return null;
            return event;
        }
    });
    console.log('🛡️  Sentry initialized');
} else {
    console.log('⚠️  Sentry disabled (no SENTRY_DSN env var)');
}

module.exports = { Sentry, enabled };
