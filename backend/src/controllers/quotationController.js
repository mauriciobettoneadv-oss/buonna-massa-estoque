const pool = require('../db/pool');

async function listQuotations(req, res) {
  const result = await pool.query(
    `SELECT q.id, q.status, q.created_at,
            array_agg(DISTINCT u.name) AS units
     FROM quotations q
     LEFT JOIN quotation_counts qc ON qc.quotation_id = q.id
     LEFT JOIN stock_counts sc ON sc.id = qc.stock_count_id
     LEFT JOIN units u ON u.id = sc.unit_id
     GROUP BY q.id ORDER BY q.id DESC`
  );
  res.json(result.rows);
}

async function createQuotation(req, res) {
  const { count_ids } = req.body;
  if (!count_ids || !count_ids.length) {
    return res.status(400).json({ error: 'count_ids é obrigatório.' });
  }

  const q = await pool.query(
    `INSERT INTO quotations (created_by) VALUES ($1) RETURNING *`,
    [req.user.id]
  );
  const quotationId = q.rows[0].id;

  for (const countId of count_ids) {
    await pool.query(
      `INSERT INTO quotation_counts (quotation_id, stock_count_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [quotationId, countId]
    );
  }

  res.status(201).json(q.rows[0]);
}

async function getQuotation(req, res) {
  const { id } = req.params;

  const quotation = await pool.query(`SELECT * FROM quotations WHERE id = $1`, [id]);
  if (!quotation.rows.length) return res.status(404).json({ error: 'Cotação não encontrada.' });

  // Counts linked with unit info
  const counts = await pool.query(
    `SELECT sc.id, sc.status, sc.finalized_at, u.id AS unit_id, u.name AS unit_name
     FROM quotation_counts qc
     JOIN stock_counts sc ON sc.id = qc.stock_count_id
     JOIN units u ON u.id = sc.unit_id
     WHERE qc.quotation_id = $1`,
    [id]
  );

  // All products that need to be bought across all linked counts
  const products = await pool.query(
    `SELECT p.id AS product_id, p.name, p.category, p.unit_measure, p.purchase_unit, p.min_stock,
            p.box_qty, p.box_unit_weight, p.price_unit
     FROM products p
     WHERE p.id IN (
       SELECT DISTINCT sci.product_id
       FROM quotation_counts qc
       JOIN stock_count_items sci ON sci.stock_count_id = qc.stock_count_id
       WHERE qc.quotation_id = $1 AND sci.qty_to_buy > 0
     )
     ORDER BY p.ordem ASC NULLS LAST, p.id ASC`,
    [id]
  );

  // qty_to_buy per product per unit
  const qtys = await pool.query(
    `SELECT p.id AS product_id, u.id AS unit_id, u.name AS unit_name, sci.qty_to_buy
     FROM quotation_counts qc
     JOIN stock_count_items sci ON sci.stock_count_id = qc.stock_count_id
     JOIN products p ON p.id = sci.product_id
     JOIN stock_counts sc ON sc.id = qc.stock_count_id
     JOIN units u ON u.id = sc.unit_id
     WHERE qc.quotation_id = $1 AND sci.qty_to_buy > 0`,
    [id]
  );

  // Suppliers (with delivery_cities from global registry)
  const suppliers = await pool.query(
    `SELECT qs.*, s.delivery_cities,
            (SELECT suc.contact_name FROM supplier_unit_contacts suc
             WHERE suc.supplier_id = s.id AND suc.contact_name IS NOT NULL
             LIMIT 1) AS contact_name,
            (SELECT suc.phone FROM supplier_unit_contacts suc
             WHERE suc.supplier_id = s.id AND suc.phone IS NOT NULL AND suc.phone <> ''
             LIMIT 1) AS contact_phone,
            s.phone AS supplier_phone
     FROM quotation_suppliers qs
     LEFT JOIN suppliers s ON s.id = qs.supplier_id
     WHERE qs.quotation_id = $1 ORDER BY qs.id`,
    [id]
  );

  // Prices
  const prices = await pool.query(
    `SELECT qp.supplier_id, qp.product_id, qp.unit_price, qp.notes, qp.alt_brand
     FROM quotation_prices qp
     JOIN quotation_suppliers qs ON qs.id = qp.supplier_id
     WHERE qs.quotation_id = $1`,
    [id]
  );

  // Build qty map: product_id -> { unit_id: qty }
  const qtyMap = {};
  for (const row of qtys.rows) {
    if (!qtyMap[row.product_id]) qtyMap[row.product_id] = {};
    qtyMap[row.product_id][row.unit_id] = Number(row.qty_to_buy);
  }

  // Attach qtys to products
  const productsWithQty = products.rows
    .map((p) => ({ ...p, qtys: qtyMap[p.product_id] || {} }))
    .sort((a, b) => (Number(a.product_id) || 0) - (Number(b.product_id) || 0));

  res.json({
    quotation: quotation.rows[0],
    counts: counts.rows,
    products: productsWithQty,
    suppliers: suppliers.rows,
    prices: prices.rows,
  });
}

async function addSupplier(req, res) {
  const { id } = req.params;
  const { name, supplier_id } = req.body;
  if (!name) return res.status(400).json({ error: 'name é obrigatório.' });

  let finalSupplierId = supplier_id || null;

  // If no existing supplier linked, create one in the global registry
  if (!finalSupplierId) {
    const existing = await pool.query(`SELECT id FROM suppliers WHERE LOWER(name) = LOWER($1) LIMIT 1`, [name]);
    if (existing.rows.length > 0) {
      finalSupplierId = existing.rows[0].id;
    } else {
      const created = await pool.query(
        `INSERT INTO suppliers (name, categories, delivery_days) VALUES ($1, $2, $3) RETURNING id`,
        [name, [], []]
      );
      finalSupplierId = created.rows[0].id;
    }
  }

  const result = await pool.query(
    `INSERT INTO quotation_suppliers (quotation_id, name, supplier_id) VALUES ($1, $2, $3) RETURNING *`,
    [id, name, finalSupplierId]
  );
  res.status(201).json(result.rows[0]);
}

async function deleteSupplier(req, res) {
  const { supplierId } = req.params;
  await pool.query(`DELETE FROM quotation_suppliers WHERE id = $1`, [supplierId]);
  res.json({ ok: true });
}

async function savePrices(req, res) {
  const { supplierId } = req.params;
  const { prices } = req.body; // [{ product_id, unit_price, notes, alt_brand }]

  for (const { product_id, unit_price, notes, alt_brand } of prices) {
    await pool.query(
      `INSERT INTO quotation_prices (supplier_id, product_id, unit_price, notes, alt_brand)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (supplier_id, product_id) DO UPDATE SET unit_price = $3, notes = $4, alt_brand = $5`,
      [supplierId, product_id, unit_price || 0, notes || null, alt_brand || null]
    );
  }

  // Sync to global supplier_product_prices if linked to a registered supplier
  const qs = await pool.query(`SELECT supplier_id FROM quotation_suppliers WHERE id = $1`, [supplierId]);
  const globalSupplierId = qs.rows[0]?.supplier_id;
  if (globalSupplierId) {
    for (const { product_id, unit_price } of prices) {
      if (Number(unit_price) > 0) {
        await pool.query(
          `INSERT INTO supplier_product_prices (supplier_id, product_id, unit_price, updated_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (supplier_id, product_id) DO UPDATE SET unit_price = $3, updated_at = NOW()`,
          [globalSupplierId, product_id, unit_price]
        );
      }
    }
  }

  res.json({ ok: true });
}

async function getOrders(req, res) {
  const { id } = req.params;

  const quotation = await pool.query(`SELECT * FROM quotations WHERE id = $1`, [id]);
  if (!quotation.rows.length) return res.status(404).json({ error: 'Cotação não encontrada.' });

  const counts = await pool.query(
    `SELECT sc.id AS count_id, u.id AS unit_id, u.name AS unit_name
     FROM quotation_counts qc
     JOIN stock_counts sc ON sc.id = qc.stock_count_id
     JOIN units u ON u.id = sc.unit_id
     WHERE qc.quotation_id = $1`,
    [id]
  );

  // Build orders per unit — best price filtered by supplier delivery_cities
  const orders = [];
  for (const count of counts.rows) {
    // Best price per product considering only suppliers who deliver to this unit's city
    // Suppliers with empty delivery_cities deliver everywhere (no restriction)
    const bestPrices = await pool.query(
      `SELECT qp.product_id,
              MIN(qp.unit_price) AS best_price,
              (SELECT qs2.name FROM quotation_prices qp2
               JOIN quotation_suppliers qs2 ON qs2.id = qp2.supplier_id
               LEFT JOIN suppliers s2 ON s2.id = qs2.supplier_id
               WHERE qp2.product_id = qp.product_id
                 AND qs2.quotation_id = $1
                 AND qp2.unit_price > 0
                 AND (
                   s2.delivery_cities IS NULL
                   OR array_length(s2.delivery_cities, 1) IS NULL
                   OR s2.delivery_cities = '{}'
                   OR $2 = ANY(s2.delivery_cities)
                 )
               ORDER BY qp2.unit_price ASC LIMIT 1) AS supplier_name,
              (SELECT qp2.alt_brand FROM quotation_prices qp2
               JOIN quotation_suppliers qs2 ON qs2.id = qp2.supplier_id
               LEFT JOIN suppliers s2 ON s2.id = qs2.supplier_id
               WHERE qp2.product_id = qp.product_id
                 AND qs2.quotation_id = $1
                 AND qp2.unit_price > 0
                 AND (
                   s2.delivery_cities IS NULL
                   OR array_length(s2.delivery_cities, 1) IS NULL
                   OR s2.delivery_cities = '{}'
                   OR $2 = ANY(s2.delivery_cities)
                 )
               ORDER BY qp2.unit_price ASC LIMIT 1) AS alt_brand
       FROM quotation_prices qp
       JOIN quotation_suppliers qs ON qs.id = qp.supplier_id
       LEFT JOIN suppliers s ON s.id = qs.supplier_id
       WHERE qs.quotation_id = $1
         AND qp.unit_price > 0
         AND (
           s.delivery_cities IS NULL
           OR array_length(s.delivery_cities, 1) IS NULL
           OR s.delivery_cities = '{}'
           OR $2 = ANY(s.delivery_cities)
         )
       GROUP BY qp.product_id`,
      [id, count.unit_name]
    );

    const bestMap = {};
    for (const row of bestPrices.rows) {
      bestMap[row.product_id] = { best_price: Number(row.best_price), supplier_name: row.supplier_name, alt_brand: row.alt_brand || null };
    }

    const items = await pool.query(
      `SELECT p.id AS product_id, p.name, p.category, p.purchase_unit,
              p.box_qty, p.box_unit_weight, p.price_unit, sci.qty_to_buy
       FROM stock_count_items sci
       JOIN products p ON p.id = sci.product_id
       WHERE sci.stock_count_id = $1 AND sci.qty_to_buy > 0
       ORDER BY p.ordem ASC NULLS LAST`,
      [count.count_id]
    );

    const orderItems = items.rows.map((item) => {
      const best = bestMap[item.product_id];
      const qty = Number(item.qty_to_buy);
      const unit_price = best?.best_price || 0;
      // Multiplier: converts price_unit → price per purchase_unit
      // box_qty only applies when purchase_unit is a container (caixa/fardo) that holds N individual items
      const pu = (item.price_unit || '').toLowerCase().trim();
      const buyUnit = (item.purchase_unit || '').toLowerCase().trim();
      let multiplier = 1;
      if (pu && pu !== buyUnit) {
        const BOX_UNITS = ['caixa', 'fardo'];
        const isBoxPurchase = BOX_UNITS.includes(buyUnit);
        const boxQty = isBoxPurchase ? (Number(item.box_qty) || 1) : 1;
        const boxWeight = Number(item.box_unit_weight) || 1;
        multiplier = pu === 'kilo' ? boxQty * boxWeight : (isBoxPurchase ? boxQty : 1);
      }
      return {
        ...item,
        qty_to_buy: qty,
        unit_price,
        multiplier,
        total_price: qty * unit_price * multiplier,
        supplier_name: best?.supplier_name || '—',
        alt_brand: best?.alt_brand || null,
      };
    });

    // Group by supplier
    const bySupplier = {};
    for (const item of orderItems) {
      const s = item.supplier_name;
      if (!bySupplier[s]) bySupplier[s] = [];
      bySupplier[s].push(item);
    }

    orders.push({
      unit_id: count.unit_id,
      unit_name: count.unit_name,
      items: orderItems,
      by_supplier: bySupplier,
    });
  }

  // All supplier options per product (for frontend override picker)
  const allOptions = await pool.query(
    `SELECT qp.product_id, qs.id AS supplier_id, qs.name AS supplier_name,
            qp.unit_price, qp.alt_brand, s.delivery_cities
     FROM quotation_prices qp
     JOIN quotation_suppliers qs ON qs.id = qp.supplier_id
     LEFT JOIN suppliers s ON s.id = qs.supplier_id
     WHERE qs.quotation_id = $1 AND qp.unit_price > 0
     ORDER BY qp.unit_price ASC`,
    [id]
  );

  const supplierOptions = {};
  for (const row of allOptions.rows) {
    if (!supplierOptions[row.product_id]) supplierOptions[row.product_id] = [];
    const cities = Array.isArray(row.delivery_cities) ? row.delivery_cities : [];
    supplierOptions[row.product_id].push({
      supplier_id: row.supplier_id,
      supplier_name: row.supplier_name,
      unit_price: Number(row.unit_price),
      alt_brand: row.alt_brand || null,
      is_restricted: cities.length > 0,
      delivery_cities: cities,
    });
  }

  res.json({ quotation: quotation.rows[0], orders, supplier_options: supplierOptions });
}

async function mergeQuotations(req, res) {
  const { target_id, source_id } = req.body;
  if (!target_id || !source_id || target_id === source_id) {
    return res.status(400).json({ error: 'target_id e source_id distintos são obrigatórios.' });
  }

  const [tq, sq] = await Promise.all([
    pool.query(`SELECT status FROM quotations WHERE id = $1`, [target_id]),
    pool.query(`SELECT status FROM quotations WHERE id = $1`, [source_id]),
  ]);
  if (!tq.rows.length || !sq.rows.length) return res.status(404).json({ error: 'Cotação não encontrada.' });
  if (tq.rows[0].status === 'fechada' || sq.rows[0].status === 'fechada') {
    return res.status(400).json({ error: 'Não é possível mesclar cotações fechadas.' });
  }

  // Move stock counts (skip duplicates already in target)
  await pool.query(
    `DELETE FROM quotation_counts WHERE quotation_id = $1
     AND stock_count_id IN (SELECT stock_count_id FROM quotation_counts WHERE quotation_id = $2)`,
    [source_id, target_id]
  );
  await pool.query(`UPDATE quotation_counts SET quotation_id = $1 WHERE quotation_id = $2`, [target_id, source_id]);

  // Merge suppliers + prices
  const [srcSuppliers, tgtSuppliers] = await Promise.all([
    pool.query(`SELECT * FROM quotation_suppliers WHERE quotation_id = $1`, [source_id]),
    pool.query(`SELECT * FROM quotation_suppliers WHERE quotation_id = $1`, [target_id]),
  ]);

  for (const ss of srcSuppliers.rows) {
    const match = tgtSuppliers.rows.find(ts => ts.name.toLowerCase() === ss.name.toLowerCase());
    if (match) {
      // Merge prices: source prices → target supplier (don't overwrite existing)
      await pool.query(`
        INSERT INTO quotation_prices (supplier_id, product_id, unit_price, notes, alt_brand)
        SELECT $1, product_id, unit_price, notes, alt_brand FROM quotation_prices WHERE supplier_id = $2
        ON CONFLICT (supplier_id, product_id) DO NOTHING
      `, [match.id, ss.id]);
      await pool.query(`DELETE FROM quotation_prices WHERE supplier_id = $1`, [ss.id]);
      await pool.query(`DELETE FROM quotation_suppliers WHERE id = $1`, [ss.id]);
    } else {
      // Move supplier to target quotation
      await pool.query(`UPDATE quotation_suppliers SET quotation_id = $1 WHERE id = $2`, [target_id, ss.id]);
    }
  }

  // Delete source quotation
  await pool.query(`DELETE FROM quotations WHERE id = $1`, [source_id]);

  res.json({ ok: true, merged_into: target_id });
}

async function closeQuotation(req, res) {
  const { id } = req.params;
  const result = await pool.query(
    `UPDATE quotations SET status = 'fechada' WHERE id = $1 RETURNING *`,
    [id]
  );
  if (!result.rows.length) return res.status(404).json({ error: 'Cotação não encontrada.' });
  res.json(result.rows[0]);
}

module.exports = { listQuotations, createQuotation, mergeQuotations, getQuotation, addSupplier, deleteSupplier, savePrices, getOrders, closeQuotation };
