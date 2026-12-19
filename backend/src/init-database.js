const pool = require('./database');
const bcrypt = require('bcryptjs');

async function initDatabase(retries = 3) {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            return await _initDatabaseCore();
        } catch (error) {
            console.error(`❌ Database init error (attempt ${attempt}/${retries}):`, error.message);
            if (attempt < retries) {
                const delay = attempt * 3000;
                console.log(`⏳ Retrying in ${delay / 1000}s...`);
                await new Promise(r => setTimeout(r, delay));
            }
        }
    }
    console.error('❌ Database init failed after all retries. Server will continue but some features may not work.');
}

async function _initDatabaseCore() {
    try {
        console.log('🔄 Checking database...');
        
        // Create leads table if not exists
        await pool.query(`
            CREATE TABLE IF NOT EXISTS leads (
                id SERIAL PRIMARY KEY,
                name VARCHAR(255),
                email VARCHAR(255) NOT NULL,
                whatsapp VARCHAR(50) NOT NULL,
                target_phone VARCHAR(50),
                target_gender VARCHAR(20),
                status VARCHAR(50) DEFAULT 'new',
                notes TEXT,
                ip_address VARCHAR(45),
                referrer TEXT,
                user_agent TEXT,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        
        // Add name column if it doesn't exist (for existing databases)
        await pool.query(`
            ALTER TABLE leads ADD COLUMN IF NOT EXISTS name VARCHAR(255);
        `);
        
        // Add funnel_language column
        await pool.query(`
            ALTER TABLE leads ADD COLUMN IF NOT EXISTS funnel_language VARCHAR(10) DEFAULT 'en';
        `);
        
        // Add visit tracking columns
        await pool.query(`
            ALTER TABLE leads ADD COLUMN IF NOT EXISTS visit_count INTEGER DEFAULT 1;
        `);
        await pool.query(`
            ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_visit_at TIMESTAMP WITH TIME ZONE;
        `);
        
        // Add geolocation columns
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS country VARCHAR(100);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS country_code VARCHAR(10);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS city VARCHAR(100);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS state VARCHAR(100);`);
        // ZIP / postal code (CAPI match quality boost; populated from /api/geo when available)
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS zip VARCHAR(20);`);
        
        // Add customer journey tracking columns
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(100);`);

        // Duas identidades convivem no funil e o lead so guardava uma delas:
        // `visitor_id` recebe o `funnelVisitorId` (rastreador antigo, formato
        // `v_<epoch ms>_`), enquanto os eventos canonicos (`phone_view`, `email_submit`,
        // `cta_view`, `checkout_click`) sao gravados sob `zap_visitor_id` (formato
        // `v_<base36>_`). Medido em 7 dias: 96% dos leads na identidade antiga e ZERO na
        // nova, ou seja, nao havia como ligar um e-mail a jornada que o painel mede.
        // Esta coluna guarda a identidade canonica junto do lead. Nada e removido: o
        // `visitor_id` antigo continua sendo gravado, entao desligar o rastreador antigo
        // deixa de quebrar a ligacao lead<->jornada.
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS visitor_id_canon VARCHAR(100);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_visitor_canon ON leads(visitor_id_canon) WHERE visitor_id_canon IS NOT NULL;`);
        // O enriquecimento do CAPI busca leads por visitor_id a cada evento; sem
        // índice era seq scan de ~350 ms. CONCURRENTLY não trava gravação; sem await
        // pra não segurar o boot.
        pool.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_leads_visitor_id ON leads(visitor_id) WHERE visitor_id IS NOT NULL;`)
            .catch((e) => console.error('idx_leads_visitor_id:', e.message));
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS products_purchased TEXT[];`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS total_spent DECIMAL(10,2) DEFAULT 0;`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS first_purchase_at TIMESTAMP WITH TIME ZONE;`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_purchase_at TIMESTAMP WITH TIME ZONE;`);
        
        // Add funnel_source column to leads (main or affiliate)
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS funnel_source VARCHAR(20) DEFAULT 'main';`);
        
        // Add UTM tracking columns to leads
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_source VARCHAR(255);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_medium VARCHAR(255);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_campaign VARCHAR(500);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_content VARCHAR(500);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_term VARCHAR(255);`);
        
        // WhatsApp verification columns
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_verified BOOLEAN DEFAULT NULL;`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_verified_at TIMESTAMP WITH TIME ZONE;`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_profile_pic TEXT;`);
        
        // Facebook Pixel tracking columns (for CAPI enrichment on purchase)
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS fbc VARCHAR(255);`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS fbp VARCHAR(255);`);
        
        // Google Ads gclid column (for conversion attribution)
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS gclid VARCHAR(255);`);

        // Dedicated ad token (UPSELL_AD_TOKEN) captured from the `atk` URL param.
        // Kept OUTSIDE the utm_* fields so it never pollutes UTMify attribution.
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS ad_token VARCHAR(120);`);

        // Pixel por BM (contingência): id do pixel que o anúncio escolheu (?px=).
        // Capturado do cookie cloak_px na captura do lead; o webhook da compra lê
        // de volta pra disparar o Purchase no pixel daquela BM. Null p/ quem não usa.
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS ad_pixel VARCHAR(30);`);

        // Look-alike do e-mail enviado ao checkout do processador (typo determinístico).
        // O e-mail REAL fica em `email`; `email_checkout` é o que o processador recebe.
        // Usado no postback p/ resolver look-alike -> real (lib/email-lookalike.js).
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS email_checkout VARCHAR(255);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_email_checkout ON leads(LOWER(email_checkout)) WHERE email_checkout IS NOT NULL;`);

        // URL completa de entrada no funil (primeira página com UTMs, fbclid, etc.)
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS landing_url TEXT;`);
        // Índice composto: /landing-urls filtra por created_at + funnel_source
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_created_funnel ON leads(created_at DESC, funnel_source);`);

        // Durable log of upsell price-cloaking decisions so the admin panel stats
        // survive deploys/restarts (the in-memory counters reset on every build).
        // email is stored already masked (no PII).
        await pool.query(`
            CREATE TABLE IF NOT EXISTS upsell_decisions (
                id BIGSERIAL PRIMARY KEY,
                mode VARCHAR(16) NOT NULL,
                reason VARCHAR(32),
                email VARCHAR(120),
                ppay_id VARCHAR(20),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_upsell_decisions_created_at ON upsell_decisions(created_at DESC);`);
        
        // Create funnel_events table for tracking
        await pool.query(`
            CREATE TABLE IF NOT EXISTS funnel_events (
                id SERIAL PRIMARY KEY,
                visitor_id VARCHAR(100) NOT NULL,
                event VARCHAR(100) NOT NULL,
                page VARCHAR(100),
                target_phone VARCHAR(50),
                target_gender VARCHAR(20),
                ip_address VARCHAR(45),
                user_agent TEXT,
                metadata JSONB DEFAULT '{}',
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        
        // Add new columns for enhanced funnel tracking
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS event_type VARCHAR(50);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS funnel VARCHAR(50);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS step VARCHAR(100);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS session_id VARCHAR(100);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS page_url TEXT;`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS referrer TEXT;`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS utm_source VARCHAR(100);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS utm_medium VARCHAR(100);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS utm_campaign VARCHAR(255);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS utm_content VARCHAR(255);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS utm_term VARCHAR(255);`);
        
        // Índices do funil. Este bloco tinha três gêmeos do bloco mais abaixo
        // (idx_funnel_visitor / idx_funnel_event / idx_funnel_created), o que
        // custava ~39 MB e três escritas de índice em CADA evento gravado. Medido
        // em pg_stat_user_indexes: os gêmeos daqui tiveram ZERO scan, contra
        // 606.708 e 16.266 dos que ficaram. O de created_at ASC também saiu —
        // btree é lido nas duas direções, então o DESC de baixo já atende.
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_events_funnel ON funnel_events(funnel);`);
        
        // Create postback_logs table for debugging
        await pool.query(`
            CREATE TABLE IF NOT EXISTS postback_logs (
                id SERIAL PRIMARY KEY,
                content_type VARCHAR(255),
                body JSONB,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        // Upsell Rescue consulta webhooks recentes por vid — índice por data.
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_postback_logs_created ON postback_logs(created_at DESC);`);
        
        // Create capi_purchase_logs table for tracking Purchase event attribution
        await pool.query(`
            CREATE TABLE IF NOT EXISTS capi_purchase_logs (
                id SERIAL PRIMARY KEY,
                transaction_id VARCHAR(255),
                email VARCHAR(255),
                product VARCHAR(500),
                value DECIMAL(10,2),
                currency VARCHAR(10) DEFAULT 'USD',
                funnel_language VARCHAR(10),
                funnel_source VARCHAR(20),
                event_source_url TEXT,
                event_id VARCHAR(255),
                pixel_id VARCHAR(50),
                pixel_name VARCHAR(255),
                has_email BOOLEAN DEFAULT FALSE,
                has_fbc BOOLEAN DEFAULT FALSE,
                has_fbp BOOLEAN DEFAULT FALSE,
                has_ip BOOLEAN DEFAULT FALSE,
                has_user_agent BOOLEAN DEFAULT FALSE,
                has_external_id BOOLEAN DEFAULT FALSE,
                has_country BOOLEAN DEFAULT FALSE,
                has_phone BOOLEAN DEFAULT FALSE,
                lead_found BOOLEAN DEFAULT FALSE,
                capi_success BOOLEAN DEFAULT FALSE,
                capi_response JSONB,
                fb_events_received INTEGER DEFAULT 0,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        // Add unique constraint on transaction_id (prevents duplicate CAPI sends)
        // IMPORTANT: Must be a NON-PARTIAL index (no WHERE clause) for ON CONFLICT (transaction_id) to work
        try {
            // First drop the old partial index if it exists (partial indexes don't work with ON CONFLICT)
            await pool.query(`DROP INDEX IF EXISTS idx_capi_purchase_logs_tx_unique;`);
            // Remove any NULL transaction_ids before creating non-partial unique index
            await pool.query(`DELETE FROM capi_purchase_logs WHERE transaction_id IS NULL;`);
            // Remove duplicates keeping the latest entry
            const delResult = await pool.query(`
                DELETE FROM capi_purchase_logs a
                USING capi_purchase_logs b
                WHERE a.id < b.id AND a.transaction_id = b.transaction_id
            `);
            if (delResult.rowCount > 0) {
                console.log(`🧹 Removed ${delResult.rowCount} duplicate capi_purchase_logs entries`);
            }
            // Create NON-PARTIAL unique index (works with ON CONFLICT)
            await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_capi_purchase_logs_tx_nonpartial ON capi_purchase_logs(transaction_id);`);
            console.log('✅ capi_purchase_logs unique index ready (non-partial)');
        } catch (indexErr) {
            console.error('⚠️ capi_purchase_logs index error:', indexErr.message);
        }
        
        // Create transactions table for Monetizze postbacks
        await pool.query(`
            CREATE TABLE IF NOT EXISTS transactions (
                id SERIAL PRIMARY KEY,
                transaction_id VARCHAR(100) UNIQUE NOT NULL,
                email VARCHAR(255),
                phone VARCHAR(50),
                name VARCHAR(255),
                product VARCHAR(255),
                value VARCHAR(50),
                monetizze_status VARCHAR(10),
                status VARCHAR(50),
                raw_data JSONB,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        
        // Add fbc/fbp columns to funnel_events for CAPI attribution matching
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS fbc VARCHAR(255);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS fbp VARCHAR(255);`);
        
        // Add fbc/fbp columns to transactions for CAPI attribution (from postback params)
        await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fbc VARCHAR(500);`);
        await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fbp VARCHAR(255);`);
        await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(255);`);
        await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gclid VARCHAR(255);`);
        
        // Add match_method column to capi_purchase_logs for attribution monitoring
        await pool.query(`ALTER TABLE capi_purchase_logs ADD COLUMN IF NOT EXISTS match_method VARCHAR(50);`);
        
        // Create indexes for funnel_events
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_visitor ON funnel_events(visitor_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_event ON funnel_events(event);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_created ON funnel_events(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_ip ON funnel_events(ip_address);`);
        
        // Create indexes for leads
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);`);
        
        // Add funnel_language to transactions if not exists
        await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS funnel_language VARCHAR(10);`);
        
        // Add funnel_source to transactions (main vs affiliate)
        await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS funnel_source VARCHAR(20) DEFAULT 'main';`);
        // 20 era curto: o postback da PerfectPay grava o utm_source de campanha
        // própria ("email_blast_cross_gram…") e o INSERT da venda falhava inteiro.
        // Aumentar varchar no Postgres não reescreve a tabela nem o índice.
        for (const t of ['transactions', 'leads', 'capi_purchase_logs']) {
            await pool.query(`ALTER TABLE ${t} ALTER COLUMN funnel_source TYPE VARCHAR(100)`).catch((e) => {
                console.warn(`funnel_source(100) em ${t}: ${e.message}`);
            });
        }
        
        // Create indexes for transactions
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_email ON transactions(email);`);
        // saleMatchJoin casa por LOWER(email) dentro de janela de tempo — índice composto acelera o LATERAL
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_lower_email_created ON transactions(LOWER(email), created_at);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_funnel_source ON transactions(funnel_source);`);

        // Cloaking persistence: daily aggregated counters for historic chart
        await pool.query(`
            CREATE TABLE IF NOT EXISTS cloaking_daily_stats (
                date DATE PRIMARY KEY,
                allowed BIGINT NOT NULL DEFAULT 0,
                blocked BIGINT NOT NULL DEFAULT 0,
                bot_count BIGINT NOT NULL DEFAULT 0,
                desktop_count BIGINT NOT NULL DEFAULT 0,
                country_count BIGINT NOT NULL DEFAULT 0,
                by_reason JSONB NOT NULL DEFAULT '{}'::jsonb,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);
        // As três colunas de motivo cobriam só bot/desktop/country — em 3/set isso
        // explicava 1.497 de 20.979 bloqueios do dia, e os outros ~19,5 mil ficavam
        // sem motivo em lugar nenhum (o byReason do middleware vive em memória e
        // morre no deploy). by_reason guarda o mapa inteiro.
        await pool.query(`ALTER TABLE cloaking_daily_stats ADD COLUMN IF NOT EXISTS by_reason JSONB NOT NULL DEFAULT '{}'::jsonb;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_cloaking_daily_date ON cloaking_daily_stats(date DESC);`);

        // Coorte de compradores que passaram pelos upsells cu1–cu7, usada duas vezes
        // pela página "Métricas Diárias". Sem este índice o Postgres varria os 727 MB
        // da funnel_events pra achar ~4.900 linhas: 9,2 s por query. Com ele, 0,7 s.
        // Parcial no mesmo LIKE que a query usa (é o que permite o índice ser
        // escolhido) e minúsculo — 128 kB.
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_events_upsell_cu
            ON funnel_events (created_at DESC) WHERE page LIKE '%/upsell/cu%';`);

        // Generic key-value store for runtime-editable settings (white-page pool,
        // strategy/mode, front domains, etc.) managed from the admin panel.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);

        // Blocklist global de visitantes/usuários (compartilhada com o console).
        // Bloqueia por e-mail, IP e/ou telefone (linhas independentes).
        await pool.query(`
            CREATE TABLE IF NOT EXISTS global_blocks (
                id BIGSERIAL PRIMARY KEY,
                email TEXT,
                ip TEXT,
                phone TEXT,
                reason TEXT,
                active BOOLEAN NOT NULL DEFAULT true,
                created_by TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_global_blocks_email ON global_blocks (lower(email)) WHERE active`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_global_blocks_ip ON global_blocks (ip) WHERE active`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_global_blocks_phone ON global_blocks (phone) WHERE active`);

        // Insta Stalker leads table
        await pool.query(`
            CREATE TABLE IF NOT EXISTS insta_stalker_leads (
                id SERIAL PRIMARY KEY,
                username_searched VARCHAR(255) NOT NULL,
                visitor_id VARCHAR(100),
                fbc VARCHAR(255),
                fbp VARCHAR(255),
                user_agent TEXT,
                ip_address VARCHAR(45),
                country VARCHAR(100),
                country_code VARCHAR(10),
                utm_source VARCHAR(255),
                utm_medium VARCHAR(255),
                utm_campaign VARCHAR(500),
                utm_content VARCHAR(500),
                utm_term VARCHAR(255),
                language VARCHAR(10) DEFAULT 'es',
                converted BOOLEAN DEFAULT FALSE,
                converted_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_insta_leads_created ON insta_stalker_leads(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_insta_leads_username ON insta_stalker_leads(username_searched);`);

        // Migration: PII de contato do lead (nome/email/telefone) capturado no
        // step de lead-capture ANTES do CTA. Usado p/ remarketing/recovery e p/
        // enriquecer o CAPI (InitiateCheckout com match de email/phone/geo).
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS name VARCHAR(255)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS email VARCHAR(255)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS phone VARCHAR(50)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS city VARCHAR(255)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS state VARCHAR(255)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS target_gender VARCHAR(20)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS ad_pixel VARCHAR(30)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS contact_captured_at TIMESTAMPTZ`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_insta_leads_email ON insta_stalker_leads(email) WHERE email IS NOT NULL;`);
        // Look-alike do e-mail enviado ao checkout (ver lib/email-lookalike.js).
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS email_checkout VARCHAR(255)`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_insta_leads_email_checkout ON insta_stalker_leads(LOWER(email_checkout)) WHERE email_checkout IS NOT NULL;`);

        // Migration: tracking de progressao por etapa do funil de Instagram.
        // Permite medir drop-off (analyzing->feed->direct->cta->lead-capture->checkout),
        // % de perfis privados vs publicos e taxa de fetch bem-sucedido.
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS is_private BOOLEAN`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS profile_found BOOLEAN`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS furthest_step VARCHAR(24)`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS furthest_step_rank INT DEFAULT 1`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS reached_analyzing_at TIMESTAMPTZ`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS reached_feed_at TIMESTAMPTZ`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS reached_direct_at TIMESTAMPTZ`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS reached_cta_at TIMESTAMPTZ`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS reached_lead_capture_at TIMESTAMPTZ`);
        await pool.query(`ALTER TABLE insta_stalker_leads ADD COLUMN IF NOT EXISTS reached_checkout_at TIMESTAMPTZ`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_insta_leads_visitor ON insta_stalker_leads(visitor_id) WHERE visitor_id IS NOT NULL;`);
        // Reaproveitamento de linha no /lead (dedup de pings de busca): lookup por
        // (visitor_id, username_searched) ordenado por created_at. Composto = O(1).
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_insta_leads_visitor_user ON insta_stalker_leads(visitor_id, username_searched, created_at DESC) WHERE visitor_id IS NOT NULL;`);

        // Snap Stalker leads (funil Snapchat / "Snap Detect"). Mesma anatomia da
        // tabela do Instagram, mas com as etapas próprias do funil Snapchat
        // (analyzing -> map -> chats -> lead_capture -> cta -> checkout) e
        // target_tier no lugar de is_private: o Snapchat não expõe "privado",
        // e sim quanto de superfície pública a conta tem
        // (locked | personal | public_creator).
        await pool.query(`
            CREATE TABLE IF NOT EXISTS snap_stalker_leads (
                id SERIAL PRIMARY KEY,
                username_searched VARCHAR(255) NOT NULL,
                visitor_id VARCHAR(100),
                fbc VARCHAR(255),
                fbp VARCHAR(255),
                user_agent TEXT,
                ip_address VARCHAR(45),
                country VARCHAR(100),
                country_code VARCHAR(10),
                city VARCHAR(255),
                state VARCHAR(255),
                utm_source VARCHAR(255),
                utm_medium VARCHAR(255),
                utm_campaign VARCHAR(500),
                utm_content VARCHAR(500),
                utm_term VARCHAR(255),
                language VARCHAR(10) DEFAULT 'en',
                name VARCHAR(255),
                email VARCHAR(255),
                phone VARCHAR(50),
                target_gender VARCHAR(20),
                target_tier VARCHAR(20),
                profile_found BOOLEAN,
                furthest_step VARCHAR(24),
                furthest_step_rank INT DEFAULT 1,
                reached_analyzing_at TIMESTAMPTZ,
                reached_map_at TIMESTAMPTZ,
                reached_chats_at TIMESTAMPTZ,
                reached_lead_capture_at TIMESTAMPTZ,
                reached_cta_at TIMESTAMPTZ,
                reached_checkout_at TIMESTAMPTZ,
                contact_captured_at TIMESTAMPTZ,
                converted BOOLEAN DEFAULT FALSE,
                converted_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_snap_leads_created ON snap_stalker_leads(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_snap_leads_username ON snap_stalker_leads(username_searched);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_snap_leads_email ON snap_stalker_leads(email) WHERE email IS NOT NULL;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_snap_leads_visitor_user ON snap_stalker_leads(visitor_id, username_searched, created_at DESC) WHERE visitor_id IS NOT NULL;`);

        // ── Tinder Spy funnel (funil "Tinder Detect") ──
        // Espelha snap_stalker_leads, mas o alvo é identificado por DOIS dados:
        // @ do Instagram (ig_handle, identificador primário) + número de WhatsApp
        // (phone_number). As etapas do funil são analyzing/activity/matches.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS tinder_spy_leads (
                id SERIAL PRIMARY KEY,
                ig_handle VARCHAR(255) NOT NULL,
                phone_number VARCHAR(50),
                username_searched VARCHAR(255),
                visitor_id VARCHAR(100),
                fbc VARCHAR(255),
                fbp VARCHAR(255),
                user_agent TEXT,
                ip_address VARCHAR(45),
                country VARCHAR(100),
                country_code VARCHAR(10),
                city VARCHAR(255),
                state VARCHAR(255),
                utm_source VARCHAR(255),
                utm_medium VARCHAR(255),
                utm_campaign VARCHAR(500),
                utm_content VARCHAR(500),
                utm_term VARCHAR(255),
                language VARCHAR(10) DEFAULT 'en',
                name VARCHAR(255),
                email VARCHAR(255),
                phone VARCHAR(50),
                target_gender VARCHAR(20),
                target_tier VARCHAR(20),
                profile_found BOOLEAN,
                furthest_step VARCHAR(24),
                furthest_step_rank INT DEFAULT 1,
                reached_analyzing_at TIMESTAMPTZ,
                reached_activity_at TIMESTAMPTZ,
                reached_matches_at TIMESTAMPTZ,
                reached_lead_capture_at TIMESTAMPTZ,
                reached_cta_at TIMESTAMPTZ,
                reached_checkout_at TIMESTAMPTZ,
                contact_captured_at TIMESTAMPTZ,
                converted BOOLEAN DEFAULT FALSE,
                converted_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_tinder_leads_created ON tinder_spy_leads(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_tinder_leads_handle ON tinder_spy_leads(ig_handle);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_tinder_leads_email ON tinder_spy_leads(email) WHERE email IS NOT NULL;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_tinder_leads_visitor_user ON tinder_spy_leads(visitor_id, ig_handle, created_at DESC) WHERE visitor_id IS NOT NULL;`);
        await pool.query(`ALTER TABLE tinder_spy_leads ADD COLUMN IF NOT EXISTS target_name VARCHAR(255)`);
        await pool.query(`ALTER TABLE tinder_spy_leads ADD COLUMN IF NOT EXISTS target_age INT`);
        await pool.query(`ALTER TABLE tinder_spy_leads ADD COLUMN IF NOT EXISTS gclid VARCHAR(255)`);
        await pool.query(`ALTER TABLE tinder_spy_leads ADD COLUMN IF NOT EXISTS referrer TEXT`);
        await pool.query(`ALTER TABLE tinder_spy_leads ADD COLUMN IF NOT EXISTS email_checkout VARCHAR(255)`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_tinder_leads_email_checkout ON tinder_spy_leads(LOWER(email_checkout)) WHERE email_checkout IS NOT NULL;`);

        // Log de entrega por WhatsApp (idempotência: 1 mensagem por transação).
        await pool.query(`
            CREATE TABLE IF NOT EXISTS insta_whatsapp_log (
                transaction_id TEXT PRIMARY KEY,
                phone TEXT,
                status TEXT,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                sent_at TIMESTAMPTZ
            );
        `);

        // Auto-migrate: fix funnel_language values that were set as 'en-aff' or 'es-aff'
        await pool.query(`UPDATE transactions SET funnel_language = 'en', funnel_source = 'affiliate' WHERE funnel_language = 'en-aff'`);
        await pool.query(`UPDATE transactions SET funnel_language = 'es', funnel_source = 'affiliate' WHERE funnel_language = 'es-aff'`);
        // Set null funnel_source to 'main'
        await pool.query(`UPDATE transactions SET funnel_source = 'main' WHERE funnel_source IS NULL`);
        
        await pool.query(`
            CREATE TABLE IF NOT EXISTS checkout_email_pairs (
                id SERIAL PRIMARY KEY,
                email_original VARCHAR(255) NOT NULL,
                email_checkout VARCHAR(255) NOT NULL UNIQUE,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_email_pairs_original ON checkout_email_pairs (LOWER(email_original));`);
        // email_checkout é o lado usado no dedup (grpKeySql) e no saleMatchJoin do dashboard de checkout
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_email_pairs_checkout ON checkout_email_pairs (LOWER(email_checkout));`);
        // funnel_email: email capturado no FUNIL (pode ser != do checkout se o lead
        // trocou). Permite entregar o acesso TAMBÉM no email do funil.
        await pool.query(`ALTER TABLE checkout_email_pairs ADD COLUMN IF NOT EXISTS funnel_email VARCHAR(255);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_email_pairs_funnel ON checkout_email_pairs (LOWER(funnel_email));`);

        // Checkout analytics — eventos detalhados de comportamento no checkout
        await pool.query(`
            CREATE TABLE IF NOT EXISTS checkout_analytics (
                id BIGSERIAL PRIMARY KEY,
                session_id VARCHAR(50) NOT NULL,
                email VARCHAR(255),
                script_version INTEGER DEFAULT 1,
                page_url VARCHAR(500),
                page_type VARCHAR(20),
                platform VARCHAR(20),
                is_mobile BOOLEAN DEFAULT FALSE,
                event_type VARCHAR(50) NOT NULL,
                event_data JSONB DEFAULT '{}',
                time_on_page_ms INTEGER DEFAULT 0,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_analytics_session ON checkout_analytics(session_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_analytics_email ON checkout_analytics(LOWER(email)) WHERE email IS NOT NULL;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_analytics_created ON checkout_analytics(created_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_analytics_event ON checkout_analytics(event_type);`);

        // Checkout sessions — resumo agregado por sessão
        await pool.query(`
            CREATE TABLE IF NOT EXISTS checkout_sessions (
                id SERIAL PRIMARY KEY,
                session_id VARCHAR(50) NOT NULL UNIQUE,
                email VARCHAR(255),
                page_url VARCHAR(500),
                page_type VARCHAR(20),
                platform VARCHAR(20),
                is_mobile BOOLEAN DEFAULT FALSE,
                max_scroll_depth INTEGER DEFAULT 0,
                tab_hidden_ms INTEGER DEFAULT 0,
                payment_attempts INTEGER DEFAULT 0,
                payment_method VARCHAR(20),
                has_exit_intent BOOLEAN DEFAULT FALSE,
                script_version INTEGER DEFAULT 1,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_email ON checkout_sessions(LOWER(email)) WHERE email IS NOT NULL;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_created ON checkout_sessions(created_at DESC);`);

        // Colunas ricas (v2): bandeira, parcelas, valor, cupom, país e snapshot do form
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS card_brand VARCHAR(20);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS card_bin VARCHAR(8);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS card_last4 VARCHAR(4);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS installments INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS order_value NUMERIC(10,2);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS coupon VARCHAR(40);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS country VARCHAR(50);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS phone VARCHAR(30);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS browser VARCHAR(20);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS os VARCHAR(20);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS form_data JSONB;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS currency VARCHAR(8);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS gateway_code VARCHAR(40);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS gateway_message VARCHAR(200);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS has_3ds BOOLEAN DEFAULT FALSE;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS three_ds_status VARCHAR(20);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS utm_source VARCHAR(80);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS utm_medium VARCHAR(80);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS utm_campaign VARCHAR(120);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS language VARCHAR(16);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS timezone VARCHAR(64);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS utm_content VARCHAR(120);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS gclid VARCHAR(255);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS fbclid VARCHAR(255);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS card_pasted BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS method_switches INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS retry_new_card BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS ttfi_ms INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS autofilled BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS autofill_card BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS connection_type VARCHAR(10);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS rage_clicks INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS ip_country VARCHAR(2);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS three_ds_trans_status VARCHAR(8);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS three_ds_source VARCHAR(32);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS three_ds_dwell_ms INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS buy_trusted BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS charge_latency_ms INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS card_entry VARCHAR(24);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS in_app_browser VARCHAR(24);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS signals JSONB;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS decline_class VARCHAR(24);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS duplicate_charge BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS js_errors INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS long_tasks INTEGER;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS price_mismatch BOOLEAN;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_updated ON checkout_sessions(updated_at DESC);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_currency ON checkout_sessions(currency) WHERE currency IS NOT NULL;`);

        // Precompute do match de venda + chave de dedup (resolvido em background).
        // O dashboard lê estas colunas em vez de fazer o LATERAL join caro em transactions.
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS grp_key TEXT;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS sale_is_approved BOOLEAN;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS sale_tx_status VARCHAR(30);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS sale_tx_value TEXT;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS sale_tx_id VARCHAR(100);`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS sale_tx_product TEXT;`);
        await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS sale_resolved_at TIMESTAMP WITH TIME ZONE;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_grp_key ON checkout_sessions(grp_key) WHERE grp_key IS NOT NULL;`);

        // Create refund_requests table
        await pool.query(`
            CREATE TABLE IF NOT EXISTS refund_requests (
                id SERIAL PRIMARY KEY,
                protocol VARCHAR(50) UNIQUE NOT NULL,
                full_name VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                phone VARCHAR(50),
                country_code VARCHAR(10),
                purchase_date DATE,
                product VARCHAR(255),
                reason VARCHAR(100),
                details TEXT,
                status VARCHAR(50) DEFAULT 'pending',
                admin_notes TEXT,
                ip_address VARCHAR(45),
                user_agent TEXT,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        
        // Create indexes for refund_requests
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_refunds_email ON refund_requests(email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_refunds_status ON refund_requests(status);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_refunds_protocol ON refund_requests(protocol);`);
        
        // Add source column to refund_requests if not exists
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'form';`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_type VARCHAR(50) DEFAULT 'refund';`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS transaction_id VARCHAR(100);`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS value DECIMAL(10,2);`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS funnel_language VARCHAR(10);`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS notes JSONB DEFAULT '[]';`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS admin_notes TEXT;`);
        await pool.query(`ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(100);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_refunds_visitor_id ON refund_requests(visitor_id);`);
        
        // Create recovery_contacts table for tracking contact attempts
        await pool.query(`
            CREATE TABLE IF NOT EXISTS recovery_contacts (
                id SERIAL PRIMARY KEY,
                lead_email VARCHAR(255) NOT NULL,
                segment VARCHAR(50) NOT NULL,
                template_used VARCHAR(100),
                channel VARCHAR(20) DEFAULT 'whatsapp',
                message TEXT,
                status VARCHAR(20) DEFAULT 'sent',
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_contacts_email ON recovery_contacts(lead_email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_contacts_segment ON recovery_contacts(segment);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_contacts_status ON recovery_contacts(status);`);
        
        // Recovery funnel system tables
        await pool.query(`
            CREATE TABLE IF NOT EXISTS recovery_funnels (
                id SERIAL PRIMARY KEY,
                segment VARCHAR(50) NOT NULL,
                name VARCHAR(100) NOT NULL,
                is_active BOOLEAN DEFAULT true,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        
        await pool.query(`
            CREATE TABLE IF NOT EXISTS recovery_funnel_steps (
                id SERIAL PRIMARY KEY,
                funnel_id INTEGER REFERENCES recovery_funnels(id) ON DELETE CASCADE,
                step_number INTEGER NOT NULL,
                delay_hours INTEGER DEFAULT 24,
                template_en TEXT NOT NULL,
                template_es TEXT NOT NULL,
                channel VARCHAR(20) DEFAULT 'whatsapp',
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        
        await pool.query(`
            CREATE TABLE IF NOT EXISTS recovery_lead_progress (
                id SERIAL PRIMARY KEY,
                lead_email VARCHAR(255) NOT NULL,
                funnel_id INTEGER REFERENCES recovery_funnels(id) ON DELETE CASCADE,
                current_step INTEGER DEFAULT 0,
                status VARCHAR(20) DEFAULT 'active',
                next_contact_at TIMESTAMP WITH TIME ZONE,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(lead_email, funnel_id)
            );
        `);
        
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_funnels_segment ON recovery_funnels(segment);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_funnel_steps_funnel ON recovery_funnel_steps(funnel_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_lead_progress_email ON recovery_lead_progress(lead_email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_lead_progress_funnel ON recovery_lead_progress(funnel_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_recovery_lead_progress_status ON recovery_lead_progress(status);`);
        
        // Create admin_users table for multi-user access
        await pool.query(`
            CREATE TABLE IF NOT EXISTS admin_users (
                id SERIAL PRIMARY KEY,
                username VARCHAR(100) UNIQUE NOT NULL,
                email VARCHAR(255) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                name VARCHAR(255),
                role VARCHAR(50) DEFAULT 'support',
                is_active BOOLEAN DEFAULT true,
                last_login TIMESTAMP WITH TIME ZONE,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                created_by INTEGER
            );
        `);
        
        // Create index for admin_users
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_users_username ON admin_users(username);`);
        
        // Create A/B tests table
        await pool.query(`
            CREATE TABLE IF NOT EXISTS ab_tests (
                id SERIAL PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                description TEXT,
                funnel VARCHAR(50) NOT NULL,
                variant_a_name VARCHAR(100) DEFAULT 'Control',
                variant_a_param VARCHAR(100) DEFAULT 'control',
                variant_b_name VARCHAR(100) DEFAULT 'Test',
                variant_b_param VARCHAR(100) DEFAULT 'test',
                traffic_split INTEGER DEFAULT 50,
                status VARCHAR(20) DEFAULT 'draft',
                winner VARCHAR(10),
                started_at TIMESTAMP WITH TIME ZONE,
                ended_at TIMESTAMP WITH TIME ZONE,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                created_by INTEGER
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ab_tests_funnel ON ab_tests(funnel);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ab_tests_status ON ab_tests(status);`);
        
        // Add new columns for A/B test types and configs (if not exist)
        await pool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ab_tests' AND column_name='test_type') THEN
                    ALTER TABLE ab_tests ADD COLUMN test_type VARCHAR(20) DEFAULT 'page';
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ab_tests' AND column_name='config_a') THEN
                    ALTER TABLE ab_tests ADD COLUMN config_a JSONB DEFAULT '{}';
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ab_tests' AND column_name='config_b') THEN
                    ALTER TABLE ab_tests ADD COLUMN config_b JSONB DEFAULT '{}';
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ab_tests' AND column_name='url_a') THEN
                    ALTER TABLE ab_tests ADD COLUMN url_a TEXT;
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ab_tests' AND column_name='url_b') THEN
                    ALTER TABLE ab_tests ADD COLUMN url_b TEXT;
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='ab_tests' AND column_name='slug') THEN
                    ALTER TABLE ab_tests ADD COLUMN slug VARCHAR(100) UNIQUE;
                END IF;
            END $$;
        `);
        
        // Add AB test columns to leads and funnel_events
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS ab_test_id INTEGER;`);
        await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS ab_variant VARCHAR(10);`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS ab_test_id INTEGER;`);
        await pool.query(`ALTER TABLE funnel_events ADD COLUMN IF NOT EXISTS ab_variant VARCHAR(10);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_ab_test ON leads(ab_test_id) WHERE ab_test_id IS NOT NULL;`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_events_ab_test ON funnel_events(ab_test_id) WHERE ab_test_id IS NOT NULL;`);
        
        // Create A/B test visitors table
        await pool.query(`
            CREATE TABLE IF NOT EXISTS ab_test_visitors (
                id SERIAL PRIMARY KEY,
                test_id INTEGER REFERENCES ab_tests(id) ON DELETE CASCADE,
                visitor_id VARCHAR(100) NOT NULL,
                variant VARCHAR(10) NOT NULL,
                ip_address VARCHAR(45),
                user_agent TEXT,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(test_id, visitor_id)
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ab_visitors_test ON ab_test_visitors(test_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ab_visitors_variant ON ab_test_visitors(variant);`);
        
        // Create A/B test conversions table
        await pool.query(`
            CREATE TABLE IF NOT EXISTS ab_test_conversions (
                id SERIAL PRIMARY KEY,
                test_id INTEGER REFERENCES ab_tests(id) ON DELETE CASCADE,
                visitor_id VARCHAR(100) NOT NULL,
                variant VARCHAR(10) NOT NULL,
                event_type VARCHAR(50) NOT NULL,
                value DECIMAL(10,2) DEFAULT 0,
                metadata JSONB DEFAULT '{}',
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ab_conversions_test ON ab_test_conversions(test_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_ab_conversions_event ON ab_test_conversions(event_type);`);
        
        // Create financial_costs table for expense tracking
        await pool.query(`
            CREATE TABLE IF NOT EXISTS financial_costs (
                id SERIAL PRIMARY KEY,
                cost_date DATE NOT NULL,
                category VARCHAR(50) NOT NULL DEFAULT 'other',
                description TEXT NOT NULL,
                amount DECIMAL(12,2) NOT NULL,
                currency VARCHAR(3) NOT NULL DEFAULT 'BRL',
                amount_usd DECIMAL(12,2),
                exchange_rate DECIMAL(10,4),
                notes TEXT,
                created_by INTEGER,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_financial_costs_date ON financial_costs(cost_date);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_financial_costs_category ON financial_costs(category);`);

        // Memória de mudanças de funil (Inteligência de Funis): registro manual de
        // cada alteração relevante (preço, oferta, copy…) por funil, pra o painel
        // calcular automaticamente o antes×depois e dizer se melhorou ou piorou.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS funnel_changes (
                id SERIAL PRIMARY KEY,
                funnel VARCHAR(40) NOT NULL,
                change_date DATE NOT NULL,
                title VARCHAR(200) NOT NULL,
                description TEXT,
                created_by VARCHAR(120),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_changes_funnel ON funnel_changes(funnel);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_funnel_changes_date ON funnel_changes(change_date);`);

        // Semente idempotente: documenta o corte de preço de 10/ago (remoção do
        // plano Basic + Complete mais barato) nos funis EN, pra o painel já nascer
        // com o caso atual pronto pra medir o antes×depois. Guardado por título+data.
        for (const seedFunnel of ['whatsapp-en', 'insta-en']) {
            await pool.query(`
                INSERT INTO funnel_changes (funnel, change_date, title, description, created_by)
                SELECT $1::text, DATE '2026-08-10', 'Removeu Basic + baixou Complete',
                    'Retirou o plano Basic e reduziu o preço do Complete (de $67 para $47 no front).', 'seed'
                WHERE NOT EXISTS (
                    SELECT 1 FROM funnel_changes WHERE funnel = $1::text AND change_date = DATE '2026-08-10' AND title = 'Removeu Basic + baixou Complete'
                );
            `, [seedFunnel]);
        }
        
        // Create Google Ads conversion config table (multiple accounts per language)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS gads_config (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) DEFAULT '',
                language VARCHAR(10) NOT NULL,
                conversion_id VARCHAR(50) NOT NULL,
                conversion_label VARCHAR(100) NOT NULL,
                is_active BOOLEAN DEFAULT true,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        // Migration: drop old UNIQUE constraint on language (allows multiple accounts per language)
        await pool.query(`ALTER TABLE gads_config ADD COLUMN IF NOT EXISTS name VARCHAR(100) DEFAULT '';`);
        try {
            await pool.query(`ALTER TABLE gads_config DROP CONSTRAINT IF EXISTS gads_config_language_key;`);
        } catch (e) { /* constraint may not exist */ }
        
        // Create Google Ads purchase logs table
        await pool.query(`
            CREATE TABLE IF NOT EXISTS gads_purchase_logs (
                id SERIAL PRIMARY KEY,
                transaction_id VARCHAR(255),
                conversion_id VARCHAR(50),
                conversion_label VARCHAR(100),
                email VARCHAR(255),
                value DECIMAL(10,2),
                currency VARCHAR(10) DEFAULT 'USD',
                funnel_language VARCHAR(10),
                success BOOLEAN DEFAULT false,
                error_message TEXT,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        // Unique per transaction+conversion_id pair (multiple conversions per transaction allowed)
        try {
            await pool.query(`DROP INDEX IF EXISTS idx_gads_purchase_logs_tx;`);
        } catch (e) { /* index may not exist */ }
        await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_gads_purchase_logs_tx_conv ON gads_purchase_logs(transaction_id, conversion_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_gads_purchase_logs_created ON gads_purchase_logs(created_at DESC);`);
        
        // Add missing columns to admin_users if they don't exist (for existing tables)
        // Support both 'name' and 'full_name' columns for compatibility
        await pool.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS name VARCHAR(255);`);
        await pool.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS full_name VARCHAR(255);`);
        await pool.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS role VARCHAR(50) DEFAULT 'support';`);
        await pool.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;`);
        await pool.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE;`);
        await pool.query(`ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS created_by INTEGER;`);
        
        // Remove NOT NULL constraint from full_name if it exists
        try {
            await pool.query(`ALTER TABLE admin_users ALTER COLUMN full_name DROP NOT NULL;`);
        } catch (e) { /* Column might not exist or already nullable */ }
        
        // Insert default admin user if not exists (using env vars)
        const adminEmail = process.env.ADMIN_EMAIL || 'admin@whatspy';
        if (!process.env.ADMIN_PASSWORD && process.env.NODE_ENV === 'production') {
            console.error('🚨 ADMIN_PASSWORD environment variable is required in production! Set it in Railway.');
        }
        const adminPassword = process.env.ADMIN_PASSWORD || (process.env.NODE_ENV === 'production' ? undefined : 'WhatSpy2024');
        const existingAdmin = await pool.query('SELECT id FROM admin_users WHERE role = $1', ['admin']);
        
        if (existingAdmin.rows.length === 0 && adminPassword) {
            const hashedPassword = await bcrypt.hash(adminPassword, 10);
            await pool.query(`
                INSERT INTO admin_users (username, email, password_hash, name, role, is_active)
                VALUES ($1, $2, $3, $4, $5, true)
                ON CONFLICT (email) DO NOTHING
            `, ['admin', adminEmail, hashedPassword, 'Administrador', 'admin']);
            console.log('✅ Default admin user created');
        }
        
        // Create profile picture cache table (resilient to Z-API intermittent failures)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS profile_picture_cache (
                phone VARCHAR(50) PRIMARY KEY,
                picture_url TEXT NOT NULL,
                fetched_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`ALTER TABLE profile_picture_cache ADD COLUMN IF NOT EXISTS picture_data TEXT;`);
        await pool.query(`ALTER TABLE profile_picture_cache ADD COLUMN IF NOT EXISTS content_type VARCHAR(50) DEFAULT 'image/jpeg';`);
        // Nome do perfil junto da foto: em cache-hit (12h) o Rapid/Scraper são
        // pulados, então sem isto o nome (ex.: leakCheckPro) sumia em re-visitas.
        // Guardar o nome faz o funil mostrar nome+foto sempre — realismo p/ reduzir chargeback.
        await pool.query(`ALTER TABLE profile_picture_cache ADD COLUMN IF NOT EXISTS cached_name TEXT;`);
        
        // CAPI event logs for monitoring dashboard
        await pool.query(`
            CREATE TABLE IF NOT EXISTS capi_event_logs (
                id SERIAL PRIMARY KEY,
                event_name VARCHAR(50) NOT NULL,
                event_id VARCHAR(200),
                content_name VARCHAR(200),
                funnel_language VARCHAR(10),
                ip_address VARCHAR(45),
                user_agent TEXT,
                fb_success BOOLEAN DEFAULT FALSE,
                fb_events_received INTEGER DEFAULT 0,
                blocked_reason VARCHAR(50),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        // Add columns if table already exists without them
        try { await pool.query(`ALTER TABLE capi_event_logs ADD COLUMN IF NOT EXISTS content_name VARCHAR(200);`); } catch(e) {}
        try { await pool.query(`ALTER TABLE capi_event_logs ADD COLUMN IF NOT EXISTS fbc VARCHAR(255);`); } catch(e) {}
        try { await pool.query(`ALTER TABLE capi_event_logs ADD COLUMN IF NOT EXISTS fbp VARCHAR(255);`); } catch(e) {}
        try { await pool.query(`ALTER TABLE capi_event_logs ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(255);`); } catch(e) {}
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_capi_event_logs_created ON capi_event_logs (created_at);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_capi_event_logs_name ON capi_event_logs (event_name);`);

        // WhatsApp photo check logs for monitoring dashboard
        await pool.query(`
            CREATE TABLE IF NOT EXISTS whatsapp_check_logs (
                id SERIAL PRIMARY KEY,
                phone VARCHAR(50) NOT NULL,
                has_picture BOOLEAN DEFAULT FALSE,
                picture_url TEXT,
                ip_address VARCHAR(45),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_wa_check_logs_created ON whatsapp_check_logs (created_at);`);

        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS picture_source VARCHAR(10) DEFAULT NULL`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS zapi_found BOOLEAN DEFAULT FALSE`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS rapid_attempted BOOLEAN DEFAULT FALSE`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS rapid_found BOOLEAN DEFAULT FALSE`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS rapid_error VARCHAR(100) DEFAULT NULL`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS rapid_duration_ms INTEGER DEFAULT NULL`);

        // Scraper (3rd provider) columns
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS scraper_attempted BOOLEAN DEFAULT FALSE`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS scraper_found BOOLEAN DEFAULT FALSE`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS scraper_error VARCHAR(100) DEFAULT NULL`);
        await pool.query(`ALTER TABLE whatsapp_check_logs ADD COLUMN IF NOT EXISTS scraper_duration_ms INTEGER DEFAULT NULL`);

        // Generic external-API call logs — powers the consolidated "APIs" dashboard
        // for providers that don't have a dedicated log table (OpenAI, fal.ai, geo).
        // WhatsApp providers keep using whatsapp_check_logs and CAPI uses
        // capi_event_logs / capi_purchase_logs; the dashboard aggregates all three.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS external_api_logs (
                id SERIAL PRIMARY KEY,
                provider VARCHAR(40) NOT NULL,
                operation VARCHAR(60),
                success BOOLEAN DEFAULT FALSE,
                status_code INTEGER,
                duration_ms INTEGER,
                error VARCHAR(200),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_external_api_logs_created ON external_api_logs (created_at);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_external_api_logs_provider ON external_api_logs (provider, created_at);`);

        console.log('✅ Database ready');
        
        // ==================== CLEANUP: Remove duplicate refund_requests ====================
        try {
            // Fix source values: normalize 'monetizze_deep_sync' and 'monetizze_postback_reprocess' to 'monetizze'
            const sourceFixResult = await pool.query(`
                UPDATE refund_requests 
                SET source = 'monetizze' 
                WHERE source IN ('monetizze_deep_sync', 'monetizze_postback_reprocess')
            `);
            if (sourceFixResult.rowCount > 0) {
                console.log(`🔧 Fixed ${sourceFixResult.rowCount} refund_requests with non-standard monetizze source`);
            }
            
            // Remove duplicate refund_requests: keep only the most recent per email + source combo
            const dupsResult = await pool.query(`
                DELETE FROM refund_requests 
                WHERE id NOT IN (
                    SELECT DISTINCT ON (LOWER(email), COALESCE(source, 'form')) id
                    FROM refund_requests
                    ORDER BY LOWER(email), COALESCE(source, 'form'), created_at DESC
                )
            `);
            if (dupsResult.rowCount > 0) {
                console.log(`🧹 Removed ${dupsResult.rowCount} duplicate refund_requests entries`);
            }
            
            // Also remove duplicates by transaction_id (keep most recent)
            const txDupsResult = await pool.query(`
                DELETE FROM refund_requests 
                WHERE transaction_id IS NOT NULL 
                  AND id NOT IN (
                    SELECT DISTINCT ON (transaction_id) id
                    FROM refund_requests
                    WHERE transaction_id IS NOT NULL
                    ORDER BY transaction_id, created_at DESC
                )
            `);
            if (txDupsResult.rowCount > 0) {
                console.log(`🧹 Removed ${txDupsResult.rowCount} duplicate refund_requests by transaction_id`);
            }
        } catch (cleanupError) {
            console.error('⚠️ Refund cleanup error (non-blocking):', cleanupError.message);
        }
        
        // ==================== BACKFILL: Cross-reference refunds with leads/transactions ====================
        try {
            // Find refunds without funnel_language and try to fill from transactions
            const unfilled = await pool.query(`
                SELECT r.id, r.email 
                FROM refund_requests r 
                WHERE r.funnel_language IS NULL AND r.email IS NOT NULL
            `);
            
            if (unfilled.rows.length > 0) {
                console.log(`🔄 Backfill: ${unfilled.rows.length} refunds without language, cross-referencing...`);
                let updated = 0;
                
                for (const refund of unfilled.rows) {
                    // Try transactions first
                    let lang = null;
                    let val = null;
                    let txId = null;
                    
                    const txResult = await pool.query(`
                        SELECT transaction_id, value, funnel_language 
                        FROM transactions 
                        WHERE LOWER(email) = LOWER($1) AND status = 'approved'
                        ORDER BY created_at DESC LIMIT 1
                    `, [refund.email]);
                    
                    if (txResult.rows.length > 0) {
                        lang = txResult.rows[0].funnel_language;
                        val = txResult.rows[0].value;
                        txId = txResult.rows[0].transaction_id;
                    }
                    
                    // If no language from tx, try leads table (direct column)
                    if (!lang) {
                        const leadResult = await pool.query(`
                            SELECT funnel_language
                            FROM leads 
                            WHERE LOWER(email) = LOWER($1) AND funnel_language IS NOT NULL
                            ORDER BY created_at DESC LIMIT 1
                        `, [refund.email]);
                        
                        if (leadResult.rows.length > 0) {
                            lang = leadResult.rows[0].funnel_language;
                        }
                    }
                    
                    // If no language from leads, try funnel_events
                    if (!lang) {
                        const eventResult = await pool.query(`
                            SELECT metadata->>'funnelLanguage' as funnel_language
                            FROM funnel_events 
                            WHERE LOWER(metadata->>'email') = LOWER($1) AND metadata->>'funnelLanguage' IS NOT NULL
                            ORDER BY created_at DESC LIMIT 1
                        `, [refund.email]);
                        
                        if (eventResult.rows.length > 0) {
                            lang = eventResult.rows[0].funnel_language;
                        }
                    }
                    
                    // Update if we found any data
                    if (lang || val || txId) {
                        await pool.query(`
                            UPDATE refund_requests 
                            SET funnel_language = COALESCE(funnel_language, $1),
                                value = COALESCE(value, $2),
                                transaction_id = COALESCE(transaction_id, $3)
                            WHERE id = $4
                        `, [lang, val, txId, refund.id]);
                        updated++;
                    }
                }
                
                console.log(`✅ Backfill complete: ${updated}/${unfilled.rows.length} refunds enriched with cross-referenced data`);
            }
        } catch (backfillError) {
            console.error('⚠️ Backfill error (non-blocking):', backfillError.message);
        }
        
        // ==================== BACKFILL: Create leads for transactions without matching leads ====================
        try {
            const orphanTx = await pool.query(`
                SELECT 
                    LOWER(t.email) as email,
                    MAX(t.name) as name,
                    MAX(t.phone) as phone,
                    array_agg(DISTINCT t.product) as products,
                    SUM(CAST(t.value AS DECIMAL)) as total_spent,
                    MIN(t.created_at) as first_purchase,
                    MAX(t.created_at) as last_purchase,
                    MAX(t.funnel_language) as funnel_language,
                    MAX(t.funnel_source) as funnel_source,
                    COUNT(*) as tx_count
                FROM transactions t
                WHERE t.status = 'approved' 
                  AND t.email IS NOT NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM leads l WHERE LOWER(l.email) = LOWER(t.email)
                  )
                GROUP BY LOWER(t.email)
            `);
            
            if (orphanTx.rows.length > 0) {
                console.log(`🔄 Found ${orphanTx.rows.length} buyers without matching leads, creating...`);
                let created = 0;
                
                for (const tx of orphanTx.rows) {
                    try {
                        await pool.query(`
                            INSERT INTO leads (email, name, whatsapp, status, funnel_language, funnel_source,
                                products_purchased, total_spent, first_purchase_at, last_purchase_at,
                                created_at, updated_at)
                            VALUES (LOWER($1), $2, $3, 'converted', $4, $5, $6, $7, $8, $9, $8, NOW())
                        `, [
                            tx.email,
                            tx.name || '',
                            tx.phone || '',
                            tx.funnel_language || 'en',
                            tx.funnel_source || 'main',
                            tx.products,
                            tx.total_spent || 0,
                            tx.first_purchase,
                            tx.last_purchase
                        ]);
                        created++;
                    } catch (insertErr) {
                        // Skip duplicates or other errors silently
                    }
                }
                
                console.log(`✅ Created ${created} new leads from orphan transactions`);
            }
        } catch (orphanError) {
            console.error('⚠️ Orphan transaction backfill error (non-blocking):', orphanError.message);
        }

        // ==================== SPY APP (creditos pos-compra) ====================
        // App de creditos plugado no funil (estilo Stalkeia): conta do cliente
        // final, saldo de creditos, servicos que consomem credito e recarga.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_users (
                id SERIAL PRIMARY KEY,
                email VARCHAR(255) NOT NULL UNIQUE,
                full_name VARCHAR(255),
                password_hash VARCHAR(255) NOT NULL,
                credits INTEGER NOT NULL DEFAULT 0,
                language VARCHAR(10) DEFAULT 'pt',
                city VARCHAR(120),
                source VARCHAR(60) DEFAULT 'insta-pt',
                lead_id INTEGER,
                ip_address VARCHAR(45),
                last_login_at TIMESTAMP WITH TIME ZONE,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_app_users_email ON app_users(LOWER(email));`);
        // Dados para checkout PerfectPay 1-clique/pre-preenchido na recarga:
        // pp_sale_code = codigo da transacao original (thread do "ppayId"); phone p/ pre-fill.
        await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS pp_sale_code VARCHAR(120);`);
        await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS phone VARCHAR(50);`);

        // Razao (ledger) de todo movimento de credito: bonus, gasto, recarga.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_credit_ledger (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
                delta INTEGER NOT NULL,
                balance_after INTEGER,
                reason VARCHAR(60) NOT NULL,
                service VARCHAR(60),
                ref VARCHAR(160),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_app_ledger_user ON app_credit_ledger(user_id, created_at DESC);`);
        // Idempotencia de recarga: nao credita a mesma transacao 2x (webhook duplicado).
        await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_app_ledger_recharge_ref ON app_credit_ledger(ref) WHERE reason = 'recharge' AND ref IS NOT NULL;`);

        // Execucoes de servico (investigacoes simuladas) — historico do app.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_service_runs (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
                service VARCHAR(60) NOT NULL,
                target VARCHAR(255),
                cost INTEGER NOT NULL DEFAULT 0,
                status VARCHAR(30) DEFAULT 'done',
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_app_runs_user ON app_service_runs(user_id, created_at DESC);`);
        // details: estado da analise (fila, eta, itens do relatorio em camadas e o que ja foi desbloqueado).
        await pool.query(`ALTER TABLE app_service_runs ADD COLUMN IF NOT EXISTS details JSONB;`);
        console.log('✅ Spy App tables ready (app_users, app_credit_ledger, app_service_runs)');

        // =====================================================================
        // ASSINATURAS — Cobrança recorrente manual (gateway sem recorrência automática)
        // =====================================================================
        // Registro de cada assinatura ativa (cliente que fez plano mensal)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS subscriptions (
                id SERIAL PRIMARY KEY,
                customer_email VARCHAR(255) NOT NULL,
                customer_name VARCHAR(255),
                customer_phone VARCHAR(50),
                plan_name VARCHAR(100),
                plan_value DECIMAL(10,2),
                currency VARCHAR(10) DEFAULT 'USD',
                status VARCHAR(20) DEFAULT 'active',
                started_at TIMESTAMP WITH TIME ZONE,
                last_charge_at TIMESTAMP WITH TIME ZONE,
                next_charge_at TIMESTAMP WITH TIME ZONE,
                card_brand VARCHAR(30),
                card_last4 VARCHAR(4),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                metadata JSONB DEFAULT '{}'::jsonb
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_subs_email ON subscriptions(customer_email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_subs_status ON subscriptions(status);`);

        // Cobranças enviadas por período (tentativas de renovação)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS subscription_charges (
                id SERIAL PRIMARY KEY,
                subscription_id INTEGER REFERENCES subscriptions(id) ON DELETE SET NULL,
                customer_email VARCHAR(255) NOT NULL,
                customer_name VARCHAR(255),
                customer_phone VARCHAR(50),
                billing_period VARCHAR(20) NOT NULL,
                checkout_url TEXT,
                personalized_url TEXT,
                status VARCHAR(20) DEFAULT 'pending',
                amount DECIMAL(10,2),
                currency VARCHAR(10) DEFAULT 'USD',
                card_brand VARCHAR(30),
                card_last4 VARCHAR(4),
                sent_at TIMESTAMP WITH TIME ZONE,
                clicked_at TIMESTAMP WITH TIME ZONE,
                completed_at TIMESTAMP WITH TIME ZONE,
                transaction_id VARCHAR(100),
                decline_reason VARCHAR(100),
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                metadata JSONB DEFAULT '{}'::jsonb
            );
        `);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_schg_email ON subscription_charges(customer_email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_schg_period ON subscription_charges(billing_period);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_schg_status ON subscription_charges(status);`);
        console.log('✅ Subscription tables ready (subscriptions, subscription_charges)');

        // ── Tokens de upsell capturados (1-click recharge) ──
        // Cookie upsell_{ppayId} capturado do checkout da PerfectPay.
        // Permite recobrança via Playwright setando o cookie no browser.
        await pool.query(`
            CREATE TABLE IF NOT EXISTS saved_upsell_tokens (
                id SERIAL PRIMARY KEY,
                ppay_id VARCHAR(60) NOT NULL,
                email VARCHAR(255),
                cookie_name VARCHAR(80) NOT NULL,
                cookie_value TEXT NOT NULL,
                product_url VARCHAR(500),
                charge_count INTEGER DEFAULT 0,
                last_charged_at TIMESTAMPTZ,
                last_charge_status VARCHAR(30),
                last_charge_ppay_id VARCHAR(60),
                status VARCHAR(20) DEFAULT 'active',
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);
        await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_upsell_ppay ON saved_upsell_tokens(ppay_id);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_saved_upsell_email ON saved_upsell_tokens(email);`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_saved_upsell_status ON saved_upsell_tokens(status);`);
        console.log('✅ Saved upsell tokens table ready');

    } catch (error) {
        console.error('❌ Database init error:', error.message);
        throw error;
    }
}

module.exports = { initDatabase };
