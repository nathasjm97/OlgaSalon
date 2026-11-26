import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Persistent Disk directory (e.g. DATA_DIR=/var/data on Render Disk) or local ./data fallback
const DATA_DIR =
  process.env.DATA_DIR ||
  process.env.RENDER_DISK_PATH ||
  path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'salon_database.json');

// Optional PostgreSQL connection (recommended on Render Free Web Service so deploys never erase data)
const DATABASE_URL = process.env.DATABASE_URL?.trim();
const pgPool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl:
        DATABASE_URL.includes('localhost') || DATABASE_URL.includes('127.0.0.1')
          ? false
          : { rejectUnauthorized: false },
    })
  : null;

let pgInitialized = false;

async function ensurePgTable() {
  if (!pgPool || pgInitialized) return;
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS salon_state (
      id TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  pgInitialized = true;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

interface SalonPayload {
  employees: any[];
  services: any[];
  products: any[];
  transactions: any[];
  updatedAt?: string;
  forceClear?: boolean;
}

function isValidPayload(body: any): body is SalonPayload {
  return (
    body &&
    typeof body === 'object' &&
    Array.isArray(body.employees) &&
    Array.isArray(body.services) &&
    Array.isArray(body.products) &&
    Array.isArray(body.transactions)
  );
}

function isEmptyPayload(payload: SalonPayload | null): boolean {
  if (!payload) return true;
  return (
    payload.employees.length === 0 &&
    payload.services.length === 0 &&
    payload.products.length === 0 &&
    payload.transactions.length === 0
  );
}

async function readStoredData(): Promise<SalonPayload | null> {
  if (pgPool) {
    await ensurePgTable();
    const result = await pgPool.query(
      'SELECT payload FROM salon_state WHERE id = $1 LIMIT 1',
      ['main']
    );
    if (result.rows.length > 0 && result.rows[0].payload) {
      return result.rows[0].payload as SalonPayload;
    }
    return null;
  }

  ensureDataDir();
  if (fs.existsSync(DATA_FILE)) {
    try {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      return JSON.parse(raw) as SalonPayload;
    } catch (e: any) {
      console.error('Error reading local database file:', e.message);
      return null;
    }
  }
  return null;
}

async function writeStoredData(payload: SalonPayload): Promise<void> {
  const cleanPayload: SalonPayload = {
    employees: payload.employees,
    services: payload.services,
    products: payload.products,
    transactions: payload.transactions,
    updatedAt: payload.updatedAt || new Date().toISOString(),
  };

  if (pgPool) {
    await ensurePgTable();
    await pgPool.query(
      `
      INSERT INTO salon_state (id, payload, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (id)
      DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW();
      `,
      ['main', JSON.stringify(cleanPayload)]
    );
    return;
  }

  ensureDataDir();
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(cleanPayload, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DATA_FILE);
}

app.use(express.json({ limit: '10mb' }));

// Health check endpoint
app.get('/api/health', async (_req, res) => {
  try {
    if (pgPool) {
      await ensurePgTable();
      await pgPool.query('SELECT 1');
      return res.json({ ok: true, storage: 'postgresql' });
    }
    return res.json({ ok: true, storage: 'filesystem', dataDir: DATA_DIR });
  } catch (e: any) {
    return res.status(500).json({ ok: false, error: e.message });
  }
});

// Shared database endpoints for multi-device sync
app.get('/api/data', async (_req, res) => {
  try {
    const data = await readStoredData();
    return res.json(data);
  } catch (e: any) {
    console.error('Error reading database:', e.message);
    return res.status(500).json({ error: e.message });
  }
});

app.post('/api/data', async (req, res) => {
  try {
    if (!isValidPayload(req.body)) {
      return res.status(400).json({ error: 'Invalid payload format' });
    }

    const existing = await readStoredData();

    // Prevent an empty/uninitialized client from wiping real server data unless forceClear is explicitly set
    if (isEmptyPayload(req.body) && existing && !isEmptyPayload(existing) && req.body.forceClear !== true) {
      return res.json({
        success: false,
        skippedEmptyOverwrite: true,
        existing,
      });
    }

    await writeStoredData(req.body);
    return res.json({
      success: true,
      timestamp: req.body.updatedAt || new Date().toISOString(),
    });
  } catch (e: any) {
    console.error('Error saving database:', e.message);
    return res.status(500).json({ error: e.message });
  }
});

// Unknown API routes return 404 JSON instead of HTML
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

async function startServer() {
  const distPath = path.join(__dirname, 'dist');
  const isDevMode =
    process.env.NODE_ENV !== 'production' &&
    (process.env.npm_lifecycle_event === 'dev' || !fs.existsSync(distPath));

  if (isDevMode) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const mode = pgPool ? 'PostgreSQL (Persistente)' : `Archivo (${DATA_FILE})`;
    console.log(`Olga Salon Glow running on port ${PORT} [${mode}]`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
