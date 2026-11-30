require('dotenv').config();
const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/authRoutes');
const productRoutes = require('./routes/productRoutes');
const unitRoutes = require('./routes/unitRoutes');
const stockCountRoutes = require('./routes/stockCountRoutes');
const quotationRoutes = require('./routes/quotations');
const userRoutes = require('./routes/users');
const supplierRoutes = require('./routes/suppliers');
const notificationRoutes = require('./routes/notifications');
const conferenciaPedidoRoutes = require('./routes/conferenciaPedido');
const conferenciaEntregaRoutes = require('./routes/conferenciaEntrega');
const { exportData } = require('./controllers/exportController');
const { authenticate, requireRole } = require('./middleware/auth');
const asyncHandler = require('./middleware/asyncHandler');

const { startCronJobs, runHealthCheck, checkPendingDeliveries } = require('./services/cronService');
const { getQuotationByToken, saveQuotationByToken } = require('./controllers/supplierTokenController');

const app = express();

const allowedOrigins = (process.env.FRONTEND_URL || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('CORS: origem não permitida'));
  },
  credentials: true,
}));
app.use(express.json({ limit: '20mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Rotas públicas para fornecedores (sem autenticação)
app.get('/api/cotacao/:token', async (req, res) => { try { await getQuotationByToken(req, res); } catch (e) { res.status(500).json({ error: e.message }); } });
app.post('/api/cotacao/:token/precos', async (req, res) => { try { await saveQuotationByToken(req, res); } catch (e) { res.status(500).json({ error: e.message }); } });

// Histórico de health checks (últimos 10)
app.get('/api/health/history', async (req, res) => {
  const pool = require('./db/pool');
  const r = await pool.query('SELECT * FROM health_checks ORDER BY checked_at DESC LIMIT 10');
  res.json(r.rows);
});

// Rodar health check manualmente (dono)
app.post('/api/health/run', async (req, res) => {
  try {
    await runHealthCheck();
    const pool = require('./db/pool');
    const r = await pool.query('SELECT * FROM health_checks ORDER BY checked_at DESC LIMIT 1');
    res.json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Disparar alerta de entregas pendentes manualmente
app.post('/api/alertas/check-pendentes', authenticate, requireRole('gerente'), async (req, res) => {
  try {
    await checkPendingDeliveries();
    res.json({ ok: true, message: 'Verificação executada.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/units', unitRoutes);
app.use('/api/stock-counts', stockCountRoutes);
app.use('/api/quotations', quotationRoutes);
app.use('/api/users', userRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/conferencia-pedido', conferenciaPedidoRoutes);

// Endpoint temporário: diagnóstico + correção de preços de Mega G e Kidelicia na cotação 28
app.get('/api/admin/fix-q28-diag', authenticate, requireRole('dono'), async (req, res) => {
  const pool = require('./db/pool');
  const diag = await pool.query(`
    SELECT qs.name AS supplier, p.name AS product,
           p.price_unit, p.purchase_unit, p.box_qty, p.box_unit_weight,
           qp.unit_price,
           CASE
             WHEN p.price_unit IS NULL OR LOWER(p.price_unit) = LOWER(COALESCE(p.purchase_unit,'')) THEN 1
             WHEN LOWER(p.price_unit)='kilo' AND LOWER(p.purchase_unit) IN ('caixa','fardo')
               THEN COALESCE(NULLIF(p.box_qty::numeric,0),1)*COALESCE(NULLIF(p.box_unit_weight::numeric,0),1)
             WHEN LOWER(p.price_unit)='kilo'
               THEN COALESCE(NULLIF(p.box_unit_weight::numeric,0),1)
             WHEN LOWER(p.purchase_unit) IN ('caixa','fardo')
               THEN COALESCE(NULLIF(p.box_qty::numeric,0),1)
             ELSE 1
           END AS mult_factor
    FROM quotation_prices qp
    JOIN quotation_suppliers qs ON qs.id = qp.supplier_id
    JOIN products p ON p.id = qp.product_id
    WHERE qs.quotation_id = 28 AND qs.name IN ('Mega G','Kidelicia') AND qp.unit_price > 0
    ORDER BY qs.name, p.name
  `);
  res.json(diag.rows);
});

app.post('/api/admin/fix-q28-prices', authenticate, requireRole('dono'), async (req, res) => {
  const pool = require('./db/pool');
  const result = await pool.query(`
    WITH mult AS (
      SELECT p.id AS product_id,
        CASE
          WHEN p.price_unit IS NULL OR LOWER(p.price_unit) = LOWER(COALESCE(p.purchase_unit, '')) THEN 1
          WHEN LOWER(p.price_unit) = 'kilo' AND LOWER(p.purchase_unit) IN ('caixa', 'fardo')
            THEN COALESCE(NULLIF(p.box_qty::numeric, 0), 1) * COALESCE(NULLIF(p.box_unit_weight::numeric, 0), 1)
          WHEN LOWER(p.price_unit) = 'kilo'
            THEN COALESCE(NULLIF(p.box_unit_weight::numeric, 0), 1)
          WHEN LOWER(p.purchase_unit) IN ('caixa', 'fardo')
            THEN COALESCE(NULLIF(p.box_qty::numeric, 0), 1)
          ELSE 1
        END AS mult_factor
      FROM products p
    )
    UPDATE quotation_prices qp
    SET unit_price = qp.unit_price * m.mult_factor
    FROM mult m
    JOIN quotation_suppliers qs ON qs.id = qp.supplier_id
    WHERE qp.product_id = m.product_id
      AND qs.quotation_id = 28
      AND qs.name IN ('Mega G', 'Kidelicia')
      AND m.mult_factor > 1
      AND qp.unit_price > 0
  `);
  res.json({ ok: true, updated: result.rowCount });
});
app.use('/api/conferencia-entrega', conferenciaEntregaRoutes);
app.get('/api/export', authenticate, requireRole('dono'), asyncHandler(exportData));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Erro interno do servidor.' });
});

async function startServer() {
  const pool = require('./db/pool');
  // Garante que as colunas de token de fornecedor existam no banco de produção
  try {
    await pool.query(`
      ALTER TABLE quotation_suppliers
        ADD COLUMN IF NOT EXISTS access_token TEXT UNIQUE,
        ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ
    `);
    await pool.query(`
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS box_qty         NUMERIC,
        ADD COLUMN IF NOT EXISTS box_unit_weight NUMERIC,
        ADD COLUMN IF NOT EXISTS price_unit      TEXT
    `);
    await pool.query(`
      ALTER TABLE suppliers
        ADD COLUMN IF NOT EXISTS delivery_cities TEXT[] DEFAULT '{}'
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS supplier_unit_contacts (
        id SERIAL PRIMARY KEY,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
        contact_name TEXT,
        phone TEXT,
        email TEXT,
        delivery_days TEXT[] DEFAULT '{}',
        UNIQUE(supplier_id, unit_id)
      )
    `);
    await pool.query(`
      ALTER TABLE quotation_prices
        ADD COLUMN IF NOT EXISTS notes     TEXT,
        ADD COLUMN IF NOT EXISTS alt_brand TEXT
    `);
    await pool.query(`
      ALTER TABLE notification_settings
        ADD COLUMN IF NOT EXISTS quotation_deadline_hour INTEGER DEFAULT 18,
        ADD COLUMN IF NOT EXISTS auto_send_quotation BOOLEAN DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS quotation_msg_template TEXT DEFAULT 'Olá, {contact_name}! 🍕\nSou da Pizzaria Buonna Massa – {unit_name}.\nSegue o link para preenchimento da cotação desta semana:\n{link}\nAguardamos o preenchimento até {deadline}.\nObrigado!',
        ADD COLUMN IF NOT EXISTS quotation_reminder_template TEXT DEFAULT '⚠️ Lembrete – Pizzaria Buonna Massa\n{contact_name}, ainda não recebemos sua cotação.\nAcesse o link para preencher: {link}\nPrazo: hoje às {deadline_hour}h.'
    `);
    await pool.query(`
      ALTER TABLE quotations
        ADD COLUMN IF NOT EXISTS all_filled_notified BOOLEAN DEFAULT FALSE
    `);
    await pool.query(`ALTER TABLE quotations ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'aberta'`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conferencia_pedido (
        id SERIAL PRIMARY KEY,
        quotation_id INTEGER REFERENCES quotations(id),
        criado_por INTEGER REFERENCES users(id),
        criado_em TIMESTAMPTZ DEFAULT NOW(),
        status TEXT DEFAULT 'aberta',
        itens JSONB DEFAULT '[]'
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conferencia_entrega (
        id SERIAL PRIMARY KEY,
        conferencia_pedido_id INTEGER REFERENCES conferencia_pedido(id),
        conferente_id INTEGER REFERENCES users(id),
        finalizado_em TIMESTAMPTZ,
        status TEXT DEFAULT 'aberta',
        itens JSONB DEFAULT '[]'
      )
    `);
    await pool.query(`ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS canais_compra JSONB DEFAULT '[]'`);
    await pool.query(`ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS mesmo_vendedor BOOLEAN DEFAULT FALSE`);
    await pool.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS min_stock_sao_pedro NUMERIC DEFAULT 0`);
    await pool.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS min_stock_piracicaba NUMERIC DEFAULT 0`);
    await pool.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS price_per_package NUMERIC`);
    await pool.query(`ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS canal_preferencial TEXT`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_unit_id INTEGER REFERENCES units(id)`);
    await pool.query(`ALTER TABLE conferencia_entrega ADD COLUMN IF NOT EXISTS quotation_id INTEGER REFERENCES quotations(id)`);
    await pool.query(`ALTER TABLE conferencia_entrega ADD COLUMN IF NOT EXISTS supplier_name TEXT`);
    await pool.query(`ALTER TABLE conferencia_entrega ADD COLUMN IF NOT EXISTS unit_id INTEGER REFERENCES units(id)`);
    await pool.query(`ALTER TABLE conferencia_entrega ADD COLUMN IF NOT EXISTS nota_fiscal_foto TEXT`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS stock_count_edits (
        id SERIAL PRIMARY KEY,
        stock_count_id INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id),
        field TEXT NOT NULL,
        old_value NUMERIC,
        new_value NUMERIC,
        edited_by INTEGER REFERENCES users(id),
        edited_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    console.log('[startup] Colunas de supplier token verificadas.');
  } catch (e) {
    console.error('[startup] Erro ao verificar colunas de supplier token:', e.message);
  }

  // One-time correction: preços de Mega G e Kidelicia na cotação 28 foram divididos
  // incorretamente pelo multiplicador de embalagem entre 23/11 e 30/11/2026.
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS applied_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())`);
    const migName = 'fix_q28_supplier_prices_multiplier_2026_11_30';
    const already = await pool.query(`SELECT 1 FROM applied_migrations WHERE name = $1`, [migName]);
    if (already.rows.length === 0) {
      const result = await pool.query(`
        WITH mult AS (
          SELECT p.id AS product_id,
            CASE
              WHEN p.price_unit IS NULL OR LOWER(p.price_unit) = LOWER(COALESCE(p.purchase_unit, '')) THEN 1
              WHEN LOWER(p.price_unit) = 'kilo' AND LOWER(p.purchase_unit) IN ('caixa', 'fardo')
                THEN COALESCE(NULLIF(p.box_qty::numeric, 0), 1) * COALESCE(NULLIF(p.box_unit_weight::numeric, 0), 1)
              WHEN LOWER(p.price_unit) = 'kilo'
                THEN COALESCE(NULLIF(p.box_unit_weight::numeric, 0), 1)
              WHEN LOWER(p.purchase_unit) IN ('caixa', 'fardo')
                THEN COALESCE(NULLIF(p.box_qty::numeric, 0), 1)
              ELSE 1
            END AS mult_factor
          FROM products p
        )
        UPDATE quotation_prices qp
        SET unit_price = qp.unit_price * m.mult_factor
        FROM mult m
        JOIN quotation_suppliers qs ON qs.id = qp.supplier_id
        WHERE qp.product_id = m.product_id
          AND qs.quotation_id = 28
          AND qs.name IN ('Mega G', 'Kidelicia')
          AND m.mult_factor > 1
          AND qp.unit_price > 0
      `);
      await pool.query(`INSERT INTO applied_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING`, [migName]);
      console.log(`[migration] ${migName}: ${result.rowCount} preços corrigidos.`);
    }
  } catch (e) {
    console.error('[migration] Erro ao corrigir preços:', e.message);
  }

  const PORT = process.env.PORT || 3001;
  app.listen(PORT, () => {
    console.log(`Buonna Massa API rodando em http://localhost:${PORT}`);
    startCronJobs();
  });
}

startServer();
