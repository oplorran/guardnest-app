/* Preview local do Spy App (Postgres em memoria). Porta 4599. */
process.env.JWT_SECRET = 'preview-secret';
process.env.APP_RECHARGE_SIMULATE = '1';
const { newDb } = require('pg-mem');
const db = newDb();
const { Pool } = db.adapters.createPg();
const pool = new Pool();
pool.queryRetry = (t, p) => pool.query(t, p);
const dbPath = require.resolve('./src/database.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: pool, children: [], paths: [] };
const express = require('express');
const path = require('path');
(async () => {
    await pool.query(`CREATE TABLE app_users (id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL UNIQUE, full_name VARCHAR(255), password_hash VARCHAR(255) NOT NULL, credits INTEGER NOT NULL DEFAULT 0, language VARCHAR(10) DEFAULT 'pt', city VARCHAR(120), phone VARCHAR(50), pp_sale_code VARCHAR(120), source VARCHAR(60), lead_id INTEGER, ip_address VARCHAR(45), last_login_at TIMESTAMP WITH TIME ZONE, created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP)`);
    await pool.query(`CREATE TABLE app_credit_ledger (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, balance_after INTEGER, reason VARCHAR(60) NOT NULL, service VARCHAR(60), ref VARCHAR(160), created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP)`);
    await pool.query(`CREATE TABLE app_service_runs (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, service VARCHAR(60) NOT NULL, target VARCHAR(255), cost INTEGER NOT NULL DEFAULT 0, status VARCHAR(30) DEFAULT 'done', details JSONB, created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP)`);
    await pool.query(`CREATE TABLE transactions (id SERIAL PRIMARY KEY, transaction_id VARCHAR(100), email VARCHAR(255), phone VARCHAR(50), name VARCHAR(255), product VARCHAR(255), value VARCHAR(50), status VARCHAR(50), created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP)`);
    const app = express(); app.use(express.json());
    app.use('/app-pt', express.static(path.join(__dirname, 'public', 'spy-app', 'pt')));
    app.use('/api/app', require('./src/routes/spy-app'));
    app.listen(4599, () => console.log('SPYAPP_PREVIEW_READY http://127.0.0.1:4599/app-pt/'));
})();
