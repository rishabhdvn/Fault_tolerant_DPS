const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const app = express();
const PORT = 8080;

// Middleware
app.use(express.json());
app.use(express.static('public')); 

// --- DATABASE SETUP ---
const db = new Database('events.db');
db.pragma('journal_mode = WAL');

// Initialize Tables
db.exec(`
    CREATE TABLE IF NOT EXISTS processed_hashes (
        hash TEXT PRIMARY KEY,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        metric TEXT,
        amount REAL,
        timestamp TEXT,
        status TEXT
    );

    CREATE TABLE IF NOT EXISTS aggregates (
        client_id TEXT,
        metric TEXT,
        total_amount REAL DEFAULT 0,
        count INTEGER DEFAULT 0,
        PRIMARY KEY (client_id, metric)
    );
`);

// --- LOGIC ---
function normalizeEvent(raw) {
    const payload = raw.payload || {};
    const client = raw.source ? String(raw.source).trim() : 'unknown_client';
    const metric = payload.metric ? String(payload.metric).trim() : 'unknown_metric';

    let amount = parseFloat(payload.amount);
    if (isNaN(amount)) amount = 0;

    let timestamp;
    try {
        const date = payload.timestamp ? new Date(payload.timestamp) : new Date();
        timestamp = isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
    } catch (e) {
        timestamp = new Date().toISOString();
    }

    return { client, metric, amount, timestamp };
}

function generateHash(data) {
    const content = `${data.client}|${data.metric}|${data.amount}|${data.timestamp}`;
    return crypto.createHash('sha256').update(content).digest('hex');
}

// --- API ROUTES ---

app.post('/ingest', (req, res) => {
    const simulateFailure = req.query.simulate_failure === 'true';

    try {
        const norm = normalizeEvent(req.body);
        const eventHash = generateHash(norm);

        const exists = db.prepare('SELECT hash FROM processed_hashes WHERE hash = ?').get(eventHash);
        if (exists) {
            return res.status(200).json({ status: 'ignored', reason: 'duplicate_event' });
        }

        const transaction = db.transaction(() => {
            db.prepare('INSERT INTO processed_hashes (hash) VALUES (?)').run(eventHash);
            
            if (simulateFailure) throw new Error('SIMULATED_DB_CRASH');

            db.prepare(`
                INSERT INTO events (client_id, metric, amount, timestamp, status)
                VALUES (@client, @metric, @amount, @timestamp, 'processed')
            `).run(norm);

            db.prepare(`
                INSERT INTO aggregates (client_id, metric, total_amount, count)
                VALUES (@client, @metric, @amount, 1)
                ON CONFLICT(client_id, metric) DO UPDATE SET
                    total_amount = total_amount + @amount,
                    count = count + 1
            `).run(norm);
        });

        transaction();
        res.status(201).json({ status: 'success', data: norm });

    } catch (error) {
        res.status(500).json({ status: 'error', message: error.message });
    }
});

app.get('/stats', (req, res) => {
    const clientFilter = req.query.client;
    let query = 'SELECT * FROM aggregates';
    let params = [];

    if (clientFilter && clientFilter !== 'all') {
        query += ' WHERE client_id = ?';
        params.push(clientFilter);
    }

    const rows = db.prepare(query).all(...params);
    res.json(rows);
});

app.get('/clients', (req, res) => {
    const rows = db.prepare('SELECT DISTINCT client_id FROM aggregates').all();
    res.json(rows.map(r => r.client_id));
});

app.get('/events', (req, res) => {
    const rows = db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 50').all();
    res.json(rows);
});

// NEW: Export to CSV Endpoint
app.get('/export', (req, res) => {
    try {
        const rows = db.prepare('SELECT * FROM events').all();
        // Create CSV Header
        let csv = 'ID,Client,Metric,Amount,Timestamp,Status\n';
        // Create CSV Rows
        csv += rows.map(r => 
            `${r.id},${r.client_id},${r.metric},${r.amount},"${r.timestamp}",${r.status}`
        ).join('\n');

        res.header('Content-Type', 'text/csv');
        res.attachment('events_dump.csv');
        res.send(csv);
    } catch (e) {
        res.status(500).send("Error generating CSV");
    }
});

app.listen(PORT, () => console.log(`System ready at http://localhost:${PORT}`));