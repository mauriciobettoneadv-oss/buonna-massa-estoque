import { useEffect, useState, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import request from '../api/client';

const API = import.meta.env.VITE_API_URL;

function fmt(n) {
  return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function bestForProduct(prices, suppliers, productId) {
  let best = null;
  for (const s of suppliers) {
    const p = prices.find((px) => px.supplier_id === s.id && px.product_id === productId);
    const price = Number(p?.unit_price || 0);
    if (price > 0 && (best === null || price < best.price)) {
      best = { price, supplier: s.name, supplierId: s.id };
    }
  }
  return best;
}

// ─── New Quotation Modal ──────────────────────────────────────────────────────

function NewQuotationModal({ onClose, onCreated, token }) {
  const [counts, setCounts] = useState([]);
  const [selectedGroups, setSelectedGroups] = useState({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    request('/stock-counts/finalized', { token }).then(setCounts).catch(() => {});
  }, [token]);

  // Group counts by finalization date (São Paulo timezone)
  const groups = {};
  for (const c of counts) {
    const date = new Date(c.finalized_at || c.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    if (!groups[date]) groups[date] = [];
    groups[date].push(c);
  }
  const groupDates = Object.keys(groups);

  function toggleGroup(date) {
    setSelectedGroups((prev) => ({ ...prev, [date]: !prev[date] }));
  }

  const selectedCountIds = groupDates
    .filter((d) => selectedGroups[d])
    .flatMap((d) => groups[d].map((c) => c.id));

  async function create() {
    if (!selectedCountIds.length) return;
    setLoading(true);
    try {
      const q = await request('/quotations', { method: 'POST', token, body: { count_ids: selectedCountIds } });
      onCreated(q.id);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-md">
        <h2 className="text-lg font-bold text-brand-red mb-2">Nova Cotação</h2>
        <p className="text-sm text-gray-600 mb-3">Selecione o período de contagem para cotar. Todas as lojas da mesma data são agrupadas numa única cotação.</p>
        <div className="divide-y border rounded-lg mb-4 max-h-64 overflow-y-auto">
          {groupDates.length === 0 && <p className="p-3 text-sm text-gray-400">Nenhuma contagem finalizada disponível.</p>}
          {groupDates.map((date) => {
            const group = groups[date];
            const units = group.map((c) => c.unit_name).join(' + ');
            const totalItems = group.reduce((s, c) => s + Number(c.items_to_buy || 0), 0);
            const isSelected = !!selectedGroups[date];
            return (
              <label key={date} className={`flex items-center gap-3 p-3 cursor-pointer hover:bg-gray-50 ${isSelected ? 'bg-brand-red/5' : ''}`}>
                <input type="checkbox" checked={isSelected} onChange={() => toggleGroup(date)} className="accent-brand-red" />
                <span className="text-sm flex-1">
                  <strong>{units}</strong>
                  <span className="ml-2 text-gray-500">{date}</span>
                  <span className="ml-2 text-gray-400 text-xs">({totalItems} itens a comprar)</span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="border border-gray-300 rounded px-4 py-2 text-sm">Cancelar</button>
          <button onClick={create} disabled={!selectedCountIds.length || loading} className="bg-brand-red text-white rounded px-4 py-2 text-sm disabled:opacity-50">
            {loading ? 'Criando...' : 'Criar Cotação'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Extract Result Modal ─────────────────────────────────────────────────────

function ExtractResultModal({ result, onClose }) {
  const brandWarnings = result.matches.filter((m) => m.brand_warning);
  const unitWarnings = result.matches.filter((m) => m.unit_warning);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-lg max-h-[80vh] flex flex-col">
        <h2 className="text-lg font-bold text-brand-red mb-2">Preços extraídos</h2>
        <p className="text-sm text-gray-500 mb-2">
          {result.total_matched} de {result.total_extracted} itens identificados e salvos automaticamente.
        </p>

        {brandWarnings.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 mb-2">
            <p className="text-xs font-semibold text-amber-700 mb-1">⚠ Divergência de marca:</p>
            {brandWarnings.map((m, i) => (
              <p key={i} className="text-xs text-amber-700">{m.product_name}: {m.brand_warning}</p>
            ))}
          </div>
        )}

        {unitWarnings.length > 0 && (
          <div className="bg-orange-50 border border-orange-300 rounded-lg p-3 mb-2">
            <p className="text-xs font-semibold text-orange-700 mb-1">📦 Divergência de unidade — verifique os preços abaixo:</p>
            {unitWarnings.map((m, i) => (
              <p key={i} className="text-xs text-orange-700">{m.product_name}: {m.unit_warning}</p>
            ))}
          </div>
        )}

        <div className="overflow-y-auto flex-1 divide-y border rounded-lg mb-4">
          {result.matches.map((m, i) => (
            <div key={i} className={`flex items-start gap-3 p-2 text-sm ${m.unit_warning ? 'bg-orange-50' : m.brand_warning ? 'bg-amber-50' : ''}`}>
              <span className={`mt-0.5 w-10 text-center text-xs font-bold rounded-full px-1 py-0.5 flex-shrink-0 ${m.confidence >= 80 ? 'bg-green-100 text-green-700' : m.confidence >= 50 ? 'bg-yellow-100 text-yellow-700' : 'bg-gray-100 text-gray-500'}`}>
                {m.confidence}%
              </span>
              <div className="flex-1 min-w-0">
                <p className="font-medium">{m.product_name}</p>
                <p className="text-xs text-gray-400">
                  Extraído: "{m.extracted_name}"
                  {m.extracted_unit && (
                    <span className={`ml-2 font-medium ${m.unit_warning ? 'text-orange-600' : 'text-gray-500'}`}>
                      por {m.extracted_unit}
                      {m.expected_unit && m.unit_warning && ` (esperado: por ${m.expected_unit})`}
                    </span>
                  )}
                </p>
                {m.brand_warning && <p className="text-xs text-amber-600">⚠ {m.brand_warning}</p>}
                {m.unit_warning && <p className="text-xs text-orange-600">📦 {m.unit_warning}</p>}
              </div>
              <span className={`font-semibold flex-shrink-0 ${m.unit_warning ? 'text-orange-700' : 'text-green-700'}`}>
                {fmt(m.unit_price)}
              </span>
            </div>
          ))}
          {result.matches.length === 0 && <p className="p-4 text-gray-400 text-sm text-center">Nenhum produto reconhecido.</p>}
        </div>
        <button onClick={onClose} className="bg-brand-red text-white rounded px-4 py-2 text-sm w-full">
          Fechar e ver preços
        </button>
      </div>
    </div>
  );
}

// ─── Orders View ──────────────────────────────────────────────────────────────

function OrdersView({ quotationId, token, onBack }) {
  const storageKey = `pedidos_q${quotationId}`;

  function loadSaved(field, fallback) {
    try { return JSON.parse(localStorage.getItem(storageKey) || '{}')[field] ?? fallback; } catch { return fallback; }
  }

  const [data, setData] = useState(null);
  const [copied, setCopied] = useState({});
  const [qtyOverrides, setQtyOverrides] = useState(() => loadSaved('qtyOverrides', {}));
  const [supplierOverrides, setSupplierOverrides] = useState(() => loadSaved('supplierOverrides', {}));
  const [openPicker, setOpenPicker] = useState(null);
  const [useAltBrand, setUseAltBrand] = useState(() => loadSaved('useAltBrand', {}));
  const [consolidatedIn, setConsolidatedIn] = useState(() => loadSaved('consolidatedIn', {}));
  // crossCityItems: { [productId]: { qty, fromUnit, toUnit, supplierName, unitPrice, hadToItem } }
  // Note: no 'item' object stored — looked up from orders at render time
  const [crossCityItems, setCrossCity] = useState(() => loadSaved('crossCityItems', {}));
  // extraItems: { [key]: { supplierName, unitName, productId, name, purchaseUnit, priceUnit, unitPrice, multiplier, qty } }
  const [extraItems, setExtraItems] = useState(() => loadSaved('extraItems', {}));
  const [addingItem, setAddingItem] = useState(null); // { supplierName, unitName }
  const [addForm, setAddForm] = useState({ productId: '', qty: '' });

  useEffect(() => {
    request(`/quotations/${quotationId}/orders`, { token }).then(setData);
  }, [quotationId, token]);

  // Persist overrides and cross-city state to localStorage
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
      localStorage.setItem(storageKey, JSON.stringify({ ...saved, qtyOverrides, supplierOverrides, crossCityItems, useAltBrand, consolidatedIn, extraItems }));
    } catch {}
  }, [qtyOverrides, supplierOverrides, crossCityItems, useAltBrand, consolidatedIn, extraItems]);

  if (!data) return <p className="text-gray-500 p-4">Carregando pedidos...</p>;

  const { orders, supplier_options: supplierOptions = {} } = data;

  const unitIdByName = {};
  for (const o of orders) unitIdByName[o.unit_name] = o.unit_id;

  function ovrKey(unitName, productId) {
    return `${unitIdByName[unitName]}_${productId}`;
  }

  function effQty(unitName, item) {
    const k = ovrKey(unitName, item.product_id);
    return qtyOverrides[k] !== undefined ? qtyOverrides[k] : item.qty_to_buy;
  }

  function effUnitPrice(unitName, item) {
    const k = ovrKey(unitName, item.product_id);
    return supplierOverrides[k] !== undefined ? supplierOverrides[k].unit_price : (item.unit_price || 0);
  }

  function effSupplierName(unitName, item) {
    const k = ovrKey(unitName, item.product_id);
    return supplierOverrides[k] ? supplierOverrides[k].supplier_name : (item.supplier_name || '—');
  }

  function effTotal(unitName, item) {
    return effQty(unitName, item) * effUnitPrice(unitName, item) * (item.multiplier || 1);
  }

  function setQtyOverride(unitName, productId, val) {
    const k = ovrKey(unitName, productId);
    setQtyOverrides((prev) => ({ ...prev, [k]: val === '' ? '' : Number(val) }));
  }

  function handleConsolidate(targetUnitName, item) {
    const totalQty = orders.reduce((sum, o) => sum + Number(effQty(o.unit_name, item) || 0), 0);
    const supplierName = effSupplierName(targetUnitName, item);
    const unitPrice = effUnitPrice(targetUnitName, item);
    for (const o of orders) {
      const k = ovrKey(o.unit_name, item.product_id);
      if (o.unit_name === targetUnitName) {
        setQtyOverrides((prev) => ({ ...prev, [k]: totalQty }));
      } else {
        const fromQty = Number(effQty(o.unit_name, item) || 0);
        setQtyOverrides((prev) => ({ ...prev, [k]: 0 }));
        if (fromQty > 0) {
          setCrossCity((prev) => ({
            ...prev,
            [item.product_id]: { qty: fromQty, fromUnit: o.unit_name, toUnit: targetUnitName, supplierName, unitPrice, hadToItem: true },
          }));
        }
      }
    }
    setConsolidatedIn((prev) => ({ ...prev, [item.product_id]: targetUnitName }));
  }

  function handleDeconsolidate(item) {
    for (const o of orders) {
      const k = ovrKey(o.unit_name, item.product_id);
      setQtyOverrides((prev) => { const n = { ...prev }; delete n[k]; return n; });
    }
    setConsolidatedIn((prev) => { const n = { ...prev }; delete n[item.product_id]; return n; });
    setCrossCity((prev) => { const n = { ...prev }; delete n[item.product_id]; return n; });
  }

  function handleAcceptCrossCity(item, fromUnit, suggestion) {
    const qty = effQty(fromUnit, item);
    if (!qty) return;
    const toUnit = (suggestion.delivery_cities || [])[0];
    if (!toUnit) return;
    // Zero qty in source unit
    setQtyOverride(fromUnit, item.product_id, 0);
    // Find if target unit already has this product
    const toOrder = orders.find((o) => o.unit_name === toUnit);
    const toItem = toOrder?.items.find((i) => i.product_id === item.product_id);
    const existingToQty = toItem ? effQty(toUnit, toItem) : 0;
    const totalQty = qty + existingToQty;
    const toKey = ovrKey(toUnit, item.product_id);
    setQtyOverrides((prev) => ({ ...prev, [toKey]: totalQty }));
    if (!toItem) {
      setSupplierOverrides((prev) => ({
        ...prev,
        [toKey]: { supplier_name: suggestion.supplier_name, unit_price: suggestion.unit_price, alt_brand: null },
      }));
    }
    setCrossCity((prev) => ({
      ...prev,
      [item.product_id]: { qty, fromUnit, toUnit, supplierName: suggestion.supplier_name, unitPrice: suggestion.unit_price, hadToItem: !!toItem },
    }));
  }

  function undoCrossCity(productId) {
    const ci = crossCityItems[productId];
    if (!ci) return;
    const fromKey = ovrKey(ci.fromUnit, productId);
    const toKey = ovrKey(ci.toUnit, productId);
    setQtyOverrides((prev) => { const n = { ...prev }; delete n[fromKey]; return n; });
    if (ci.hadToItem) {
      setQtyOverrides((prev) => {
        const cur = prev[toKey] !== undefined ? Number(prev[toKey]) : 0;
        const restored = cur - ci.qty;
        if (restored <= 0) { const n = { ...prev }; delete n[toKey]; return n; }
        return { ...prev, [toKey]: restored };
      });
    } else {
      setQtyOverrides((prev) => { const n = { ...prev }; delete n[toKey]; return n; });
      setSupplierOverrides((prev) => { const n = { ...prev }; delete n[toKey]; return n; });
    }
    setCrossCity((prev) => { const n = { ...prev }; delete n[productId]; return n; });
  }

  function effAltBrand(unitName, item) {
    const k = ovrKey(unitName, item.product_id);
    if (supplierOverrides[k] !== undefined) return supplierOverrides[k].alt_brand || null;
    return item.alt_brand || null;
  }

  function getAddableProducts(supplierName, unitName) {
    const existing = new Set();
    for (const o of orders) {
      for (const item of o.items) {
        if (effSupplierName(o.unit_name, item) === supplierName && o.unit_name === unitName) existing.add(String(item.product_id));
      }
    }
    for (const extra of Object.values(extraItems)) {
      if (extra.supplierName === supplierName && extra.unitName === unitName) existing.add(String(extra.productId));
    }
    return Object.entries(supplierOptions).flatMap(([pid, opts]) => {
      if (existing.has(pid)) return [];
      const opt = opts.find((o) => o.supplier_name === supplierName);
      if (!opt) return [];
      let name = '', purchaseUnit = '', priceUnit = '', multiplier = 1;
      for (const o of orders) {
        const found = o.items.find((i) => String(i.product_id) === pid);
        if (found) { name = found.name; purchaseUnit = found.purchase_unit; priceUnit = found.price_unit; multiplier = found.multiplier; break; }
      }
      if (!name) return [];
      return [{ productId: Number(pid), name, purchaseUnit, priceUnit, multiplier, unitPrice: opt.unit_price }];
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  function addExtraItem(supplierName, unitName) {
    if (!addForm.productId || !addForm.qty || Number(addForm.qty) <= 0) return;
    const product = getAddableProducts(supplierName, unitName).find((p) => String(p.productId) === String(addForm.productId));
    if (!product) return;
    const key = `${supplierName}|${unitName}|${addForm.productId}`;
    setExtraItems((prev) => ({
      ...prev,
      [key]: { supplierName, unitName, productId: product.productId, name: product.name, purchaseUnit: product.purchaseUnit, priceUnit: product.priceUnit, unitPrice: product.unitPrice, multiplier: product.multiplier, qty: Number(addForm.qty) },
    }));
    setAddingItem(null);
    setAddForm({ productId: '', qty: '' });
  }

  function removeExtraItem(key) {
    setExtraItems((prev) => { const n = { ...prev }; delete n[key]; return n; });
  }

  function buildSupplierMap() {
    const map = {};
    for (const order of orders) {
      for (const item of order.items) {
        const supplier = effSupplierName(order.unit_name, item);
        if (!map[supplier]) map[supplier] = {};
        if (!map[supplier][order.unit_name]) map[supplier][order.unit_name] = [];
        map[supplier][order.unit_name].push(item);
      }
    }
    // Phantom items for cross-city consolidations (product not in target unit's orders)
    for (const [productId, ci] of Object.entries(crossCityItems)) {
      if (ci.hadToItem) continue;
      const { fromUnit, toUnit, supplierName } = ci;
      // Look up source item from orders (no stored object)
      const sourceOrder = orders.find((o) => o.unit_name === fromUnit);
      const sourceItem = sourceOrder?.items.find((i) => String(i.product_id) === String(productId));
      if (!sourceItem) continue;
      if (!map[supplierName]) map[supplierName] = {};
      if (!map[supplierName][toUnit]) map[supplierName][toUnit] = [];
      if (!map[supplierName][toUnit].some((i) => String(i.product_id) === String(productId))) {
        map[supplierName][toUnit].push({ ...sourceItem, _crossCityFrom: fromUnit });
      }
    }
    // Manually added extra items
    for (const [key, extra] of Object.entries(extraItems)) {
      const { supplierName, unitName } = extra;
      if (!map[supplierName]) map[supplierName] = {};
      if (!map[supplierName][unitName]) map[supplierName][unitName] = [];
      if (!map[supplierName][unitName].some((i) => i._extraKey === key)) {
        map[supplierName][unitName].push({
          product_id: extra.productId, name: extra.name, purchase_unit: extra.purchaseUnit,
          price_unit: extra.priceUnit, qty_to_buy: extra.qty, unit_price: extra.unitPrice,
          supplier_name: supplierName, multiplier: extra.multiplier, _isExtra: true, _extraKey: key,
        });
      }
    }
    return map;
  }

  function buildSupplierText(supplierName, unitMap) {
    let text = '';
    let grandTotal = 0;
    for (const [unitName, items] of Object.entries(unitMap)) {
      const visibleItems = items.filter((item) => {
        const qty = effQty(unitName, item);
        return qty && qty > 0;
      });
      if (visibleItems.length === 0) continue;
      if (orders.length > 1) text += `📍 ${unitName}\n`;
      for (const item of visibleItems) {
        const qty = effQty(unitName, item);
        const price = effUnitPrice(unitName, item);
        const total = qty * price * (item.multiplier || 1);
        grandTotal += total;
        const altBrandNote = useAltBrand[item.product_id] === 'accepted' ? effAltBrand(unitName, item) : null;
        text += `• ${qty} ${item.purchase_unit}`;
        if (price > 0) {
          if (item.price_unit && item.price_unit.toLowerCase() !== (item.purchase_unit || '').toLowerCase()) {
            text += ` × ${fmt(price)}/${item.price_unit} = ${fmt(total)}`;
          } else {
            text += ` × ${fmt(price)} = ${fmt(total)}`;
          }
        }
        text += ` — ${item.name}`;
        // Note: cross-city logistics omitted from supplier message (internal only)
        if (altBrandNote) text += ` ⚠ marca alternativa: ${altBrandNote}`;
        text += '\n';
      }
      const sub = visibleItems.reduce((s, i) => s + effTotal(unitName, i), 0);
      if (sub > 0 && orders.length > 1) text += `Subtotal ${unitName}: ${fmt(sub)}\n`;
      text += '\n';
    }
    if (grandTotal > 0) text += `TOTAL: ${fmt(grandTotal)}`;
    return text.trim();
  }

  function buildTransferReport() {
    const entries = Object.entries(crossCityItems);
    if (!entries.length) return '';
    const date = new Date().toLocaleDateString('pt-BR');
    let text = `TRANSFERÊNCIAS INTERNAS – ${date}\n`;
    // Group by route
    const routes = {};
    for (const [productId, ci] of entries) {
      const key = `${ci.toUnit}→${ci.fromUnit}`;
      if (!routes[key]) routes[key] = { from: ci.toUnit, to: ci.fromUnit, lines: [] };
      const srcOrder = orders.find((o) => o.unit_name === ci.fromUnit);
      const srcItem = srcOrder?.items.find((i) => String(i.product_id) === String(productId));
      if (!srcItem) continue;
      const unitLabel = srcItem.price_unit || srcItem.purchase_unit;
      routes[key].lines.push(`• ${ci.qty} ${srcItem.purchase_unit} — ${srcItem.name} (${ci.supplierName}${unitLabel ? `, R$${fmt(ci.unitPrice)}/${unitLabel}` : ''})`);
    }
    for (const { from, to, lines } of Object.values(routes)) {
      text += `\nDe ${from} → levar para ${to}:\n${lines.join('\n')}\n`;
    }
    return text.trim();
  }

  function renderSupplierPicker(unitName, item) {
    const k = ovrKey(unitName, item.product_id);
    const options = supplierOptions[item.product_id] || [];
    if (options.length <= 1) return null;
    const currentName = effSupplierName(unitName, item);
    const isOverridden = !!supplierOverrides[k];
    const isOpen = openPicker === k;
    const bestPrice = options[0]?.unit_price || 0;
    return (
      <div className="mt-1">
        <button
          onClick={(e) => { e.stopPropagation(); setOpenPicker(isOpen ? null : k); }}
          className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border transition-colors ${
            isOverridden
              ? 'border-blue-400 bg-blue-50 text-blue-700 font-medium'
              : 'border-gray-200 text-gray-400 hover:border-gray-400 hover:text-gray-600'
          }`}
        >
          {isOverridden ? '✏ ' : ''}{currentName} ▾
        </button>
        {isOpen && (
          <div className="mt-1 border border-gray-200 rounded-lg overflow-hidden shadow-sm bg-white z-10">
            {options.map((opt, idx) => {
              const isDefault = !isOverridden && opt.supplier_name === item.supplier_name;
              const isSelected = isOverridden
                ? supplierOverrides[k]?.supplier_name === opt.supplier_name
                : isDefault;
              const restrictedForUnit = opt.is_restricted && !opt.delivery_cities.includes(unitName);
              const diff = bestPrice > 0 && idx > 0 ? opt.unit_price - bestPrice : 0;
              const rank = idx === 0 ? '1º' : idx === 1 ? '2º' : idx === 2 ? '3º' : `${idx + 1}º`;
              return (
                <button
                  key={opt.supplier_id}
                  onClick={() => {
                    setSupplierOverrides((prev) => {
                      const isOriginal = opt.supplier_name === item.supplier_name && opt.unit_price === (item.unit_price || 0);
                      if (isOriginal) { const n = { ...prev }; delete n[k]; return n; }
                      return { ...prev, [k]: { supplier_name: opt.supplier_name, unit_price: opt.unit_price, alt_brand: opt.alt_brand || null } };
                    });
                    setOpenPicker(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left border-b last:border-0 hover:bg-gray-50 ${isSelected ? 'bg-blue-50' : ''}`}
                >
                  <span className="flex items-center gap-1.5">
                    {isSelected && <span className="text-blue-600 font-bold">✓</span>}
                    <span className={`text-[10px] font-bold px-1 rounded ${idx === 0 ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>{rank}</span>
                    <span className={isSelected ? 'font-semibold text-blue-700' : 'text-gray-800'}>{opt.supplier_name}</span>
                    {restrictedForUnit && (
                      <span className="bg-orange-100 text-orange-700 px-1.5 rounded-full text-[10px] font-medium">retirada</span>
                    )}
                  </span>
                  <span className="flex items-center gap-2 ml-3">
                    <span className="text-gray-700 font-medium">{fmt(opt.unit_price)}</span>
                    {diff > 0 && <span className="text-amber-600 text-[10px]">+{fmt(diff)}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  function renderSecondPriceBadge(unitName, item) {
    const k = ovrKey(unitName, item.product_id);
    if (!supplierOverrides[k]) return null;
    const bestPrice = item.unit_price || 0;
    const currentPrice = effUnitPrice(unitName, item);
    if (!bestPrice || currentPrice <= bestPrice) return null;
    const diff = currentPrice - bestPrice;
    const pct = ((diff / bestPrice) * 100).toFixed(1);
    const options = supplierOptions[item.product_id] || [];
    const rank = options.findIndex((o) => o.supplier_name === supplierOverrides[k]?.supplier_name);
    const rankLabel = rank === 1 ? '2º preço' : rank === 2 ? '3º preço' : `${rank + 1}º preço`;
    return (
      <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] bg-amber-50 border border-amber-300 text-amber-700 px-2 py-0.5 rounded-full font-medium">
        ⚠ {rankLabel} — +{fmt(diff)} (+{pct}%) vs melhor preço
      </div>
    );
  }

  function renderAltBrandBadge(unitName, item) {
    const alt = effAltBrand(unitName, item);
    if (!alt) return null;
    const decision = useAltBrand[item.product_id]; // 'accepted' | 'rejected' | undefined
    const setDecision = (val) => setUseAltBrand((p) => ({ ...p, [item.product_id]: val }));

    return (
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-medium">
          ⚠ Outra marca: {alt}
        </span>
        {!decision && (
          <>
            <button
              onClick={(e) => { e.stopPropagation(); setDecision('accepted'); }}
              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border border-green-500 text-green-700 hover:bg-green-50 font-medium"
            >
              ✓ Aceitar
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); setDecision('rejected'); }}
              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border border-red-400 text-red-600 hover:bg-red-50 font-medium"
            >
              ✗ Rejeitar
            </button>
          </>
        )}
        {decision === 'accepted' && (
          <span
            onClick={(e) => { e.stopPropagation(); setDecision(undefined); }}
            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-green-600 text-white font-semibold cursor-pointer"
            title="Clique para desfazer"
          >
            ✓ Aceito
          </span>
        )}
        {decision === 'rejected' && (
          <span
            onClick={(e) => { e.stopPropagation(); setDecision(undefined); }}
            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-red-600 text-white font-semibold cursor-pointer"
            title="Clique para desfazer"
          >
            ✗ Rejeitado
          </span>
        )}
      </div>
    );
  }

  function renderCrossCitySuggestion(unitName, item) {
    if (item._crossCityFrom) return null; // phantom item, already cross-city
    if (crossCityItems[item.product_id]) return null; // already handled
    if (consolidatedIn[item.product_id]) return null;
    const options = supplierOptions[item.product_id] || [];
    const currentPrice = item.unit_price || 0;
    if (!currentPrice) return null;
    let best = null;
    for (const opt of options) {
      if (!opt.is_restricted) continue;
      const cities = opt.delivery_cities || [];
      if (cities.includes(unitName)) continue; // delivers here, not cross-city
      if (!opt.unit_price || opt.unit_price <= 0) continue;
      if (opt.unit_price < currentPrice * 0.9) {
        if (!best || opt.unit_price < best.unit_price) best = opt;
      }
    }
    if (!best) return null;
    const pct = Math.round((1 - best.unit_price / currentPrice) * 100);
    const toUnit = (best.delivery_cities || [])[0] || '—';
    return (
      <div className="mt-1.5 bg-green-50 border border-green-200 rounded-lg px-2.5 py-2">
        <p className="text-[11px] font-semibold text-green-800">
          💡 {best.supplier_name} ({toUnit}) — {pct}% mais barato
        </p>
        <p className="text-[10px] text-green-700 mb-1.5">
          Comprar em {toUnit} e levar para {unitName}
        </p>
        <button
          onClick={(e) => { e.stopPropagation(); handleAcceptCrossCity(item, unitName, best); }}
          className="text-[11px] font-semibold bg-green-600 text-white px-2.5 py-1 rounded hover:bg-green-700"
        >
          Aceitar sugestão
        </button>
      </div>
    );
  }

  const supplierMap = buildSupplierMap();
  const unitNames = orders.map((o) => o.unit_name);

  return (
    <div onClick={() => setOpenPicker(null)}>
      <button onClick={onBack} className="text-sm text-brand-red hover:underline mb-4">← Voltar à cotação</button>
      <h2 className="text-lg font-bold text-brand-red mb-1">Pedidos de Compra</h2>
      <p className="text-xs text-gray-400 mb-5">Ajuste quantidades e fornecedores se necessário, depois clique em "Copiar" para enviar.</p>

      {/* Internal transfer report */}
      {Object.keys(crossCityItems).length > 0 && (() => {
        const report = buildTransferReport();
        return (
          <div className="mb-5 bg-teal-50 border border-teal-200 rounded-xl p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-semibold text-teal-800">🚗 Transferências internas</p>
              <button
                onClick={() => { navigator.clipboard.writeText(report).catch(() => {}); }}
                className="text-xs border border-teal-400 text-teal-700 px-2 py-0.5 rounded hover:bg-teal-100"
              >
                📋 Copiar
              </button>
            </div>
            {Object.entries(crossCityItems).map(([productId, ci]) => {
              const srcOrder = orders.find((o) => o.unit_name === ci.fromUnit);
              const srcItem = srcOrder?.items.find((i) => String(i.product_id) === String(productId));
              if (!srcItem) return null;
              return (
                <p key={productId} className="text-xs text-teal-700">
                  • {ci.qty} {srcItem.purchase_unit} <strong>{srcItem.name}</strong> — comprar em {ci.toUnit} ({ci.supplierName}), levar para {ci.fromUnit}
                </p>
              );
            })}
          </div>
        );
      })()}

      <div className="space-y-5">
        {Object.entries(supplierMap).map(([supplierName, unitMap]) => {
          const grandTotal = Object.entries(unitMap).reduce(
            (s, [uName, items]) => s + items.reduce((ss, i) => ss + effTotal(uName, i), 0), 0
          );
          const key = supplierName;
          return (
            <div key={key} className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-b">
                <span className="font-semibold text-gray-800">📦 {supplierName}</span>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      const text = buildSupplierText(supplierName, unitMap);
                      navigator.clipboard.writeText(text).catch(() => {});
                      setCopied((p) => ({ ...p, [key]: 'copied' }));
                      setTimeout(() => setCopied((p) => ({ ...p, [key]: null })), 3000);
                    }}
                    className="border border-brand-red text-brand-red rounded px-3 py-1 text-xs font-medium hover:bg-brand-red hover:text-white transition-colors"
                  >
                    {copied[key] === 'copied' ? '✓ Copiado!' : '📋 Copiar'}
                  </button>
                  <button
                    onClick={() => {
                      const text = buildSupplierText(supplierName, unitMap);
                      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
                    }}
                    className="bg-green-600 text-white rounded px-3 py-1 text-xs font-medium hover:opacity-90"
                  >
                    WhatsApp
                  </button>
                </div>
              </div>

              {unitNames.length > 1 ? (
                <div style={{ gridTemplateColumns: `repeat(${unitNames.length}, 1fr)` }} className="grid divide-x">
                  {unitNames.map((unitName) => {
                    const items = unitMap[unitName] || [];
                    const sub = items.reduce((s, i) => s + effTotal(unitName, i), 0);
                    return (
                      <div key={unitName}>
                        <div className="px-3 py-2 bg-brand-red/5 border-b text-xs font-semibold text-brand-red text-center">
                          {unitName}
                        </div>
                        {items.length === 0 ? (
                          <p className="text-xs text-gray-400 text-center py-4">—</p>
                        ) : (
                          <div className="divide-y">
                            {items.map((item) => (
                              <div key={item._isExtra ? `x${item.product_id}` : item.product_id} className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-between gap-1">
                                  <div className="text-sm text-gray-800 flex-1">{item.name}</div>
                                  {item._isExtra && <button onClick={() => removeExtraItem(item._extraKey)} className="text-xs text-red-400 hover:text-red-600 shrink-0" title="Remover">✕</button>}
                                </div>
                                <div className="flex items-center justify-between mt-1 gap-2">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="0"
                                      value={effQty(unitName, item)}
                                      onChange={(e) => setQtyOverride(unitName, item.product_id, e.target.value)}
                                      className="w-14 border border-gray-300 rounded px-1 py-0.5 text-center text-xs focus:outline-none focus:border-brand-red"
                                    />
                                    <span className="text-xs text-gray-500">{item.purchase_unit}</span>
                                  </div>
                                  {effUnitPrice(unitName, item) > 0 && (
                                    <div className="flex flex-col items-end gap-0.5">
                                      <span className="text-xs text-gray-400">
                                        × {fmt(effUnitPrice(unitName, item))}{item.price_unit && item.price_unit.toLowerCase() !== (item.purchase_unit || '').toLowerCase() ? `/${item.price_unit}` : ''}
                                      </span>
                                      <span className="text-xs font-medium text-gray-700">{fmt(effTotal(unitName, item))}</span>
                                    </div>
                                  )}
                                </div>
                                {!item._isExtra && renderSupplierPicker(unitName, item)}
                                {!item._isExtra && renderSecondPriceBadge(unitName, item)}
                                {!item._isExtra && renderAltBrandBadge(unitName, item)}
                                {/* Cross-city badges */}
                                {!item._isExtra && item._crossCityFrom && (
                                  <div className="mt-1 inline-flex items-center gap-1 text-[11px] bg-teal-50 border border-teal-200 text-teal-800 px-2 py-0.5 rounded-full font-medium">
                                    🚗 Levar para {item._crossCityFrom}
                                  </div>
                                )}
                                {!item._isExtra && crossCityItems[item.product_id]?.fromUnit === unitName && (
                                  <div className="mt-1 flex items-center gap-2 flex-wrap">
                                    <span className="inline-flex items-center gap-1 text-[11px] bg-teal-50 border border-teal-200 text-teal-700 px-2 py-0.5 rounded-full font-medium">
                                      🚗 Vai buscar em {crossCityItems[item.product_id].toUnit} ({crossCityItems[item.product_id].supplierName})
                                    </span>
                                    <button
                                      onClick={(e) => { e.stopPropagation(); undoCrossCity(item.product_id); }}
                                      className="text-[11px] font-medium text-red-500 hover:text-red-700 border border-red-200 bg-red-50 px-2 py-0.5 rounded hover:bg-red-100"
                                    >
                                      ↩ Reverter
                                    </button>
                                  </div>
                                )}
                                {/* Consolidation controls */}
                                {!item._isExtra && !item._crossCityFrom && (consolidatedIn[item.product_id] === unitName ? (
                                  <div className="mt-1 flex items-center gap-2">
                                    <span className="inline-flex items-center gap-1 text-[11px] bg-blue-50 border border-blue-300 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                                      🔄 Compra consolidada
                                    </span>
                                    <button onClick={() => handleDeconsolidate(item)} className="text-[11px] text-gray-400 hover:text-gray-600 underline">desfazer</button>
                                  </div>
                                ) : !consolidatedIn[item.product_id] && !crossCityItems[item.product_id] && orders.length > 1 ? (
                                  <button
                                    onClick={(e) => { e.stopPropagation(); handleConsolidate(unitName, item); }}
                                    className="mt-1 text-[11px] text-blue-500 hover:text-blue-700 hover:underline"
                                    title="Somar as quantidades de todas as unidades aqui e zerar nas demais"
                                  >
                                    🔄 Comprar tudo aqui
                                  </button>
                                ) : null)}
                                {/* Cross-city savings suggestion */}
                                {!item._isExtra && renderCrossCitySuggestion(unitName, item)}
                              </div>
                            ))}
                          </div>
                        )}
                        {addingItem?.supplierName === supplierName && addingItem?.unitName === unitName ? (
                          <div className="px-3 py-2 border-t flex gap-1 items-center flex-wrap">
                            <select value={addForm.productId} onChange={(e) => setAddForm((f) => ({ ...f, productId: e.target.value }))} className="flex-1 min-w-0 text-xs border border-gray-300 rounded px-1 py-1">
                              <option value="">Selecionar produto...</option>
                              {getAddableProducts(supplierName, unitName).map((p) => (
                                <option key={p.productId} value={p.productId}>{p.name} — {fmt(p.unitPrice)}/{p.priceUnit || p.purchaseUnit}</option>
                              ))}
                            </select>
                            <input type="number" min="1" placeholder="Qtd" value={addForm.qty} onChange={(e) => setAddForm((f) => ({ ...f, qty: e.target.value }))} className="w-14 text-xs border border-gray-300 rounded px-1 py-1 text-center" />
                            <button onClick={() => addExtraItem(supplierName, unitName)} disabled={!addForm.productId || !addForm.qty} className="text-xs bg-brand-red text-white rounded px-2 py-1 disabled:opacity-40">OK</button>
                            <button onClick={() => setAddingItem(null)} className="text-xs text-gray-400 hover:text-gray-600">✕</button>
                          </div>
                        ) : (
                          <div className="px-3 py-1 border-t">
                            <button onClick={() => { setAddingItem({ supplierName, unitName }); setAddForm({ productId: '', qty: '' }); }} className="text-xs text-blue-400 hover:text-blue-600">+ produto</button>
                          </div>
                        )}
                        {sub > 0 && (
                          <div className="px-3 py-2 border-t text-right text-xs font-semibold text-gray-700">
                            {fmt(sub)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="divide-y">
                  {Object.entries(unitMap).flatMap(([unitName, items]) =>
                    items.map((item) => (
                      <div key={item._isExtra ? `x${item.product_id}` : item.product_id} className="px-4 py-2 text-sm" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-3">
                          <span className="flex-1 text-gray-800">{item.name}</span>
                          {item._isExtra && <button onClick={() => removeExtraItem(item._extraKey)} className="text-xs text-red-400 hover:text-red-600 ml-1" title="Remover">✕</button>}
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              value={effQty(unitName, item)}
                              onChange={(e) => setQtyOverride(unitName, item.product_id, e.target.value)}
                              className="w-14 border border-gray-300 rounded px-1 py-0.5 text-center text-xs focus:outline-none focus:border-brand-red"
                            />
                            <span className="text-gray-500 text-xs">{item.purchase_unit}</span>
                          </div>
                          {effUnitPrice(unitName, item) > 0 && (
                            <>
                              <span className="text-gray-400 text-xs">× {fmt(effUnitPrice(unitName, item))}</span>
                              <span className="font-medium w-20 text-right">{fmt(effTotal(unitName, item))}</span>
                            </>
                          )}
                        </div>
                        {!item._isExtra && renderSupplierPicker(unitName, item)}
                        {!item._isExtra && renderSecondPriceBadge(unitName, item)}
                        {!item._isExtra && renderAltBrandBadge(unitName, item)}
                      </div>
                    ))
                  )}
                </div>
              )}
              {unitNames.length === 1 && (() => {
                const un = unitNames[0];
                return addingItem?.supplierName === supplierName && addingItem?.unitName === un ? (
                  <div className="px-4 py-2 border-t flex gap-1 items-center flex-wrap">
                    <select value={addForm.productId} onChange={(e) => setAddForm((f) => ({ ...f, productId: e.target.value }))} className="flex-1 min-w-0 text-xs border border-gray-300 rounded px-1 py-1">
                      <option value="">Selecionar produto...</option>
                      {getAddableProducts(supplierName, un).map((p) => (
                        <option key={p.productId} value={p.productId}>{p.name} — {fmt(p.unitPrice)}/{p.priceUnit || p.purchaseUnit}</option>
                      ))}
                    </select>
                    <input type="number" min="1" placeholder="Qtd" value={addForm.qty} onChange={(e) => setAddForm((f) => ({ ...f, qty: e.target.value }))} className="w-14 text-xs border border-gray-300 rounded px-1 py-1 text-center" />
                    <button onClick={() => addExtraItem(supplierName, un)} disabled={!addForm.productId || !addForm.qty} className="text-xs bg-brand-red text-white rounded px-2 py-1 disabled:opacity-40">OK</button>
                    <button onClick={() => setAddingItem(null)} className="text-xs text-gray-400 hover:text-gray-600">✕</button>
                  </div>
                ) : (
                  <div className="px-4 py-1 border-t">
                    <button onClick={() => { setAddingItem({ supplierName, unitName: un }); setAddForm({ productId: '', qty: '' }); }} className="text-xs text-blue-400 hover:text-blue-600">+ produto</button>
                  </div>
                );
              })()}

              {grandTotal > 0 && (
                <div className="px-4 py-2 border-t text-right text-sm font-bold text-brand-red">
                  Total: {fmt(grandTotal)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Comparison Tab ───────────────────────────────────────────────────────────

function ComparisonTab({ data }) {
  const suppliers = data.suppliers;
  const products = data.products;
  const prices = data.prices;

  // Build price lookup: supplier_id → product_id → unit_price
  const priceMap = {};
  for (const px of prices) {
    if (!priceMap[px.supplier_id]) priceMap[px.supplier_id] = {};
    priceMap[px.supplier_id][px.product_id] = Number(px.unit_price) || 0;
  }

  // Color: ratio 0 = blue (hsl 220), ratio 1 = red (hsl 0)
  function cellColor(ratio) {
    if (ratio === null) return { bg: '', text: '' };
    const hue = Math.round(220 - ratio * 220);
    const sat = 60 + ratio * 15;
    const light = 85 - ratio * 15;
    const textLight = ratio > 0.6 ? 20 : 15;
    return {
      bg: `hsl(${hue},${sat}%,${light}%)`,
      text: `hsl(${hue},60%,${textLight}%)`,
    };
  }

  const unitNames = data.counts.map((c) => c.unit_name);
  // Only show suppliers who quoted at least one product
  const activeSuppliers = suppliers.filter((s) =>
    products.some((p) => (priceMap[s.id]?.[p.product_id] || 0) > 0)
  );

  return (
    <div className="bg-white rounded-b-lg shadow">
      <div className="px-4 py-2 border-b text-sm text-gray-500">
        Comparativo de preços entre fornecedores — azul = melhor preço, vermelho = pior.
      </div>
      <table className="text-xs w-full border-collapse">
        <thead>
          <tr className="bg-gray-50">
            <th className="text-left px-2 py-2 border-b border-r font-medium text-gray-600 sticky left-0 bg-gray-50 z-10 whitespace-nowrap">
              Produto
            </th>
            {unitNames.map((u) => (
              <th key={u} className="px-1 py-2 border-b border-r font-medium text-gray-500 whitespace-nowrap w-10 text-center">
                {u.split(' ')[0]}
              </th>
            ))}
            {activeSuppliers.map((s) => (
              <th key={s.id} className="px-1 py-2 border-b border-r font-medium text-gray-600 whitespace-nowrap text-center">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {products.map((p) => {
            // Show raw price (per price_unit, e.g. R$/kg) for fair comparison
            const rowPrices = activeSuppliers.map((s) => {
              const raw = priceMap[s.id]?.[p.product_id] || 0;
              return raw > 0 ? raw : null;
            });
            const valid = rowPrices.filter((v) => v !== null);
            const minP = valid.length ? Math.min(...valid) : 0;
            const maxP = valid.length ? Math.max(...valid) : 0;
            const range = maxP - minP;
            const unitLabel = p.price_unit || p.purchase_unit;

            return (
              <tr key={p.product_id} className="border-b hover:bg-gray-50/50">
                <td className="px-2 py-1 border-r sticky left-0 bg-white z-10 font-medium text-gray-700 whitespace-nowrap">
                  {p.name}
                  {unitLabel && (
                    <span className="ml-1 text-gray-400 font-normal">/{unitLabel}</span>
                  )}
                </td>
                {unitNames.map((uName) => {
                  const unit = data.counts.find((c) => c.unit_name === uName);
                  const qty = unit ? (p.qtys[unit.unit_id] || 0) : 0;
                  return (
                    <td key={uName} className="px-1 py-1 border-r text-center text-gray-500 w-10">
                      {qty > 0 ? qty : <span className="text-gray-300">—</span>}
                    </td>
                  );
                })}
                {activeSuppliers.map((s, idx) => {
                  const displayPrice = rowPrices[idx];
                  const ratio = displayPrice !== null && range > 0
                    ? (displayPrice - minP) / range
                    : displayPrice !== null && range === 0
                      ? 0
                      : null;
                  const { bg, text } = cellColor(ratio);
                  const rawPrice = priceMap[s.id]?.[p.product_id] || 0;
                  const altBrand = prices.find(
                    (px) => px.supplier_id === s.id && px.product_id === p.product_id
                  )?.alt_brand;

                  return (
                    <td key={s.id} className="px-1 py-1 border-r text-center font-medium"
                      style={bg ? { backgroundColor: bg, color: text } : {}}>
                      {displayPrice !== null ? (
                        <span title={altBrand ? `⚠ Outra marca: ${altBrand}` : undefined}>
                          {fmt(displayPrice)}
                          {altBrand && <span className="ml-0.5 opacity-70">⚠</span>}
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Supplier Tab Content ─────────────────────────────────────────────────────

function SupplierTab({ supplier, quotationId, products, data, localPrices, onPriceChange, onSave, onDelete, onExtracted, token, onTokenGenerated, readOnly }) {
  const fileRef = useRef();
  const [uploading, setUploading] = useState(false);
  const [extractResult, setExtractResult] = useState(null);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasting, setPasting] = useState(false);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [savingPrices, setSavingPrices] = useState(false);
  const [savedPrices, setSavedPrices] = useState(false);
  const [search, setSearch] = useState('');
  const sp = localPrices[supplier.id] || {};

  // Badge: respondeu se tem algum preço > 0
  const hasAnyPrice = data.prices.some(
    (px) => px.supplier_id === supplier.id && Number(px.unit_price) > 0
  );

  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase())
  );

  async function buildQuotationMessage(accessToken) {
    const link = `${window.location.origin}/cotacao/${accessToken}`;
    const hour = new Date().getHours();
    const greeting = hour >= 6 && hour < 12 ? 'Bom dia' : hour >= 12 && hour < 18 ? 'Boa tarde' : 'Boa noite';
    const contactName = supplier.contact_name || supplier.name;
    const firstName = contactName.split(' ')[0];
    return { message: `${greeting}, ${firstName}! Tudo bem?\nCota para mim, por favor:\n${link}`, link };
  }

  async function ensureToken() {
    if (supplier.access_token) return supplier.access_token;
    const result = await request(`/quotations/${quotationId}/suppliers/${supplier.id}/token`, { method: 'POST', token });
    onTokenGenerated(supplier.id, result);
    return result.access_token;
  }

  async function handleCopyLink() {
    setGeneratingLink(true);
    try {
      const accessToken = await ensureToken();
      const { message } = await buildQuotationMessage(accessToken);
      await navigator.clipboard.writeText(message).catch(() => {});
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 3000);
    } catch (e) {
      alert('Erro ao gerar link: ' + (e.message || e));
    } finally {
      setGeneratingLink(false);
    }
  }

  async function handleUpload(e) {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    setUploading(true);
    try {
      const formData = new FormData();
      for (const file of files) formData.append('files', file);
      const res = await fetch(`${API}/quotations/${quotationId}/suppliers/${supplier.id}/extract`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Erro ao extrair preços.');
      }
      const result = await res.json();
      setExtractResult(result);
      onExtracted();
    } catch (err) {
      alert(err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handlePasteExtract() {
    if (!pasteText.trim()) return;
    setPasting(true);
    try {
      const res = await fetch(`${API}/quotations/${quotationId}/suppliers/${supplier.id}/extract-text`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: pasteText }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Erro ao extrair preços do texto.');
      }
      const result = await res.json();
      setExtractResult(result);
      setShowPaste(false);
      setPasteText('');
      onExtracted();
    } catch (err) {
      alert(err.message);
    } finally {
      setPasting(false);
    }
  }

  return (
    <div className="bg-white rounded-b-lg rounded-tr-lg shadow">
      {extractResult && (
        <ExtractResultModal result={extractResult} onClose={() => setExtractResult(null)} />
      )}
      <div className="flex items-center justify-between p-4 border-b gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-base">{supplier.name}</span>
          {hasAnyPrice
            ? <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-medium">✅ Respondeu</span>
            : <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full font-medium">⏳ Aguardando</span>
          }
        </div>
        {!readOnly && (
          <div className="flex items-center gap-2 flex-wrap">
            <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={handleUpload} />
            <button
              onClick={() => fileRef.current.click()}
              disabled={uploading || pasting}
              className="flex items-center gap-1 bg-blue-600 text-white rounded px-3 py-1 text-sm hover:opacity-90 disabled:opacity-50"
            >
              {uploading ? <><span className="animate-spin">⟳</span> Lendo...</> : <>📷 Imagem / PDF</>}
            </button>
            <button
              onClick={() => setShowPaste((v) => !v)}
              disabled={uploading || pasting}
              className="flex items-center gap-1 bg-violet-600 text-white rounded px-3 py-1 text-sm hover:opacity-90 disabled:opacity-50"
            >
              📋 Colar cotação
            </button>
            <button
              onClick={async () => {
                setSavingPrices(true);
                setSavedPrices(false);
                try {
                  await onSave(supplier.id);
                  setSavedPrices(true);
                  setTimeout(() => setSavedPrices(false), 2500);
                } finally {
                  setSavingPrices(false);
                }
              }}
              disabled={savingPrices}
              className={`rounded px-3 py-1 text-sm font-medium transition-colors disabled:opacity-70 ${savedPrices ? 'bg-green-600 text-white' : 'bg-brand-red text-white hover:opacity-90'}`}
            >
              {savingPrices ? '⟳ Salvando...' : savedPrices ? '✓ Salvo!' : 'Salvar preços'}
            </button>
            <button onClick={() => onDelete(supplier.id)} className="text-red-500 text-sm hover:underline">Remover</button>
          </div>
        )}
      </div>

      {!readOnly && (
        <div className="px-4 py-2 bg-green-50 border-b flex items-center gap-2 flex-wrap">
          <span className="text-xs text-green-700 flex-1">
            {supplier.access_token
              ? `Link gerado — o fornecedor pode preencher os preços diretamente.`
              : `Gere um link e envie para o fornecedor preencher os preços.`}
          </span>
          <button
            onClick={handleCopyLink}
            disabled={generatingLink}
            className="flex items-center gap-1 bg-green-600 text-white rounded px-3 py-1 text-sm hover:opacity-90 disabled:opacity-50"
          >
            {generatingLink ? '⟳ Gerando...' : linkCopied ? '✓ Copiado!' : '🔗 Copiar link'}
          </button>
          <button
            onClick={async () => {
              setGeneratingLink(true);
              try {
                const accessToken = await ensureToken();
                const { message } = await buildQuotationMessage(accessToken);
                const phone = (supplier.contact_phone || supplier.supplier_phone || '').replace(/\D/g, '');
                const waUrl = phone
                  ? `https://wa.me/55${phone}?text=${encodeURIComponent(message)}`
                  : `https://wa.me/?text=${encodeURIComponent(message)}`;
                window.open(waUrl, '_blank');
              } catch (e) {
                alert('Erro ao gerar link: ' + (e.message || e));
              } finally {
                setGeneratingLink(false);
              }
            }}
            disabled={generatingLink}
            className="flex items-center gap-1 bg-[#25D366] text-white rounded px-3 py-1 text-sm hover:opacity-90 disabled:opacity-50"
          >
            📱 WhatsApp
          </button>
        </div>
      )}

      {!readOnly && showPaste && (
        <div className="px-3 py-2 bg-violet-50 border-b">
          <p className="text-xs text-violet-700 mb-1">Cole o texto da cotação (WhatsApp, e-mail, etc.):</p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            className="w-full border border-violet-300 rounded p-2 text-sm font-mono resize-y"
            placeholder="Cole aqui a mensagem do fornecedor com os preços..."
          />
          <div className="flex gap-2 mt-2">
            <button
              onClick={handlePasteExtract}
              disabled={pasting || !pasteText.trim()}
              className="bg-violet-600 text-white rounded px-3 py-1 text-sm disabled:opacity-50"
            >
              {pasting ? 'Extraindo...' : 'Extrair preços'}
            </button>
            <button onClick={() => { setShowPaste(false); setPasteText(''); }} className="text-sm text-gray-500 hover:underline">
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="px-4 py-2 border-b">
        <input
          type="text"
          placeholder="🔍 Buscar produto..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-1.5 w-full text-sm focus:outline-none focus:border-brand-red"
        />
      </div>

      {filteredProducts.length === 0 && (
        <p className="text-sm text-gray-400 text-center py-4">Nenhum produto encontrado.</p>
      )}

      {filteredProducts.map((p) => {
        const best = bestForProduct(data.prices, data.suppliers, p.product_id);
        const isWinner = best?.supplierId === supplier.id && Number(sp[p.product_id] || 0) > 0;
        const totalQty = Object.values(p.qtys).reduce((s, q) => s + q, 0);
        const priceEntry = data.prices.find((px) => px.supplier_id === supplier.id && px.product_id === p.product_id);
        const altBrand = priceEntry?.alt_brand;
        return (
          <div key={p.product_id} className={`px-4 py-2.5 border-b last:border-0 ${isWinner ? 'bg-green-50' : ''}`}>
            <div className="flex items-center gap-3">
              <span className="flex-1 text-sm font-medium">{p.name}</span>
              <span className="text-xs text-gray-400">{totalQty} {p.purchase_unit}</span>
              {isWinner && <span className="text-xs text-green-600 font-medium">✓ menor preço</span>}
              <input
                type="number"
                step="0.01"
                min="0"
                value={sp[p.product_id] ?? ''}
                onChange={(e) => !readOnly && onPriceChange(supplier.id, p.product_id, e.target.value)}
                onBlur={() => !readOnly && onSave(supplier.id)}
                disabled={readOnly}
                className={`w-24 border rounded px-2 py-1 text-center text-sm ${isWinner ? 'border-green-500 font-bold' : 'border-gray-300'} ${readOnly ? 'bg-gray-50 text-gray-500 cursor-not-allowed' : ''}`}
              />
              <span className="text-xs text-gray-400 w-16">R$/{p.price_unit || 'un'}</span>
            </div>
            {altBrand && (
              <div className="mt-1">
                <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${isWinner ? 'bg-red-600 text-white' : 'bg-red-100 text-red-700'}`}>
                  ⚠ Outra marca: {altBrand}{isWinner ? ' — VENCEDOR!' : ''}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Best Price Tab ───────────────────────────────────────────────────────────

function priceMultiplier(p) {
  const pu = (p.price_unit || '').toLowerCase().trim();
  const buyUnit = (p.purchase_unit || '').toLowerCase().trim();
  if (!pu || pu === buyUnit) return 1;
  const BOX_UNITS = ['caixa', 'fardo'];
  const isBoxPurchase = BOX_UNITS.includes(buyUnit);
  const qty = isBoxPurchase ? (Number(p.box_qty) || 1) : 1;
  const weight = Number(p.box_unit_weight) || 1;
  return pu === 'kilo' ? qty * weight : (isBoxPurchase ? qty : 1);
}

function BestPriceTab({ data }) {
  // Compute supplier totals (sum of qty*best_price*multiplier for each product where supplier is cheapest)
  const supplierTotals = {};
  const supplierHasPrice = {};

  for (const s of data.suppliers) {
    supplierTotals[s.id] = { name: s.name, total: 0, id: s.id };
    supplierHasPrice[s.id] = data.prices.some(
      (px) => px.supplier_id === s.id && Number(px.unit_price) > 0
    );
  }

  for (const p of data.products) {
    const best = bestForProduct(data.prices, data.suppliers, p.product_id);
    if (best) {
      const totalQty = Object.values(p.qtys).reduce((s, q) => s + q, 0);
      const mult = priceMultiplier(p);
      supplierTotals[best.supplierId].total += totalQty * best.price * mult;
    }
  }

  const totalsArr = Object.values(supplierTotals).filter((s) => s.total > 0);

  return (
    <div className="bg-white rounded-b-lg rounded-tr-lg shadow">
      {/* Resumo por fornecedor */}
      {totalsArr.length > 0 && (
        <div className="p-4 border-b bg-gray-50">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Resumo por fornecedor</p>
          <div className="flex flex-wrap gap-3">
            {totalsArr.map((s) => (
              <div key={s.id} className="bg-white border border-gray-200 rounded-lg px-4 py-2.5 flex items-center gap-3 shadow-sm">
                <span className="font-semibold text-sm text-gray-800">{s.name}</span>
                <span className="text-sm font-bold text-green-700">{fmt(s.total)}</span>
                {supplierHasPrice[s.id]
                  ? <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">✅ Respondeu</span>
                  : <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full">⏳ Aguardando</span>
                }
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="px-4 py-2 border-b text-sm text-gray-500">Menor preço por item entre todos os fornecedores.</div>
      {data.products.map((p) => {
        const best = bestForProduct(data.prices, data.suppliers, p.product_id);
        const bestEntry = best ? data.prices.find((px) => px.supplier_id === best.supplierId && px.product_id === p.product_id) : null;
        const altBrand = bestEntry?.alt_brand;

        // Warning: restricted supplier ≥10% cheaper than unrestricted best
        const unrestricted = data.suppliers.filter((s) => !Array.isArray(s.delivery_cities) || !s.delivery_cities.length);
        const universalBest = bestForProduct(data.prices, unrestricted, p.product_id);
        const restrictedWarning = (() => {
          if (!universalBest) return null;
          for (const s of data.suppliers) {
            if (!Array.isArray(s.delivery_cities) || !s.delivery_cities.length) continue;
            const px = data.prices.find((pp) => pp.supplier_id === s.id && pp.product_id === p.product_id);
            const price = Number(px?.unit_price || 0);
            if (!price) continue;
            if (price < universalBest.price * 0.9) {
              return { supplierName: s.name, cities: s.delivery_cities, pct: Math.round((1 - price / universalBest.price) * 100), price };
            }
          }
          return null;
        })();

        return (
          <div key={p.product_id} className="px-4 py-2.5 border-b last:border-0">
            <div className="flex items-center gap-3">
              <span className="flex-1 text-sm font-medium">{p.name}</span>
              <span className="text-xs text-gray-400">
                {Object.entries(p.qtys).map(([uid, qty]) => {
                  const unit = data.counts.find((c) => String(c.unit_id) === String(uid));
                  return `${unit?.unit_name || uid}: ${qty}`;
                }).join(' | ')} {p.purchase_unit}
              </span>
              {best
                ? <span className="bg-green-100 text-green-800 font-semibold text-sm px-2 py-0.5 rounded">
                    {fmt(best.price * priceMultiplier(p))}<span className="text-xs font-normal text-green-600">/{p.purchase_unit || 'un'}</span>
                    {' '}<span className="text-xs font-normal text-green-600">({best.supplier})</span>
                    {p.price_unit && p.price_unit.toLowerCase() !== (p.purchase_unit || '').toLowerCase() && (
                      <span className="text-xs font-normal text-gray-400 ml-1">{fmt(best.price)}/{p.price_unit}</span>
                    )}
                  </span>
                : <span className="text-gray-400 text-sm">—</span>}
            </div>
            {altBrand && (
              <div className="mt-1">
                <span className="inline-flex items-center gap-1 text-xs bg-red-600 text-white px-2 py-0.5 rounded-full font-medium">
                  ⚠ Outra marca: {altBrand} <span className="font-normal opacity-90">({best?.supplier})</span>
                </span>
              </div>
            )}
            {restrictedWarning && (
              <div className="mt-1">
                <span className="inline-flex items-center gap-1 text-xs bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-full font-medium">
                  ⚡ {restrictedWarning.supplierName} entrega só em {restrictedWarning.cities.join(', ')} — {restrictedWarning.pct}% mais barato que o 2º melhor
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function Quotation() {
  const { token, user } = useAuth();
  const isOwner = ['dono', 'proprietario'].includes(user?.role);
  const [quotations, setQuotations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [data, setData] = useState(null);
  const [activeTab, setActiveTab] = useState(null);
  const [localPrices, setLocalPrices] = useState({});
  const [showModal, setShowModal] = useState(false);
  const [showOrders, setShowOrders] = useState(false);
  const [showQuotationRequest, setShowQuotationRequest] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierId, setNewSupplierId] = useState('');
  const [globalSuppliers, setGlobalSuppliers] = useState([]);
  const [globalSuppliersLoading, setGlobalSuppliersLoading] = useState(false);
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [error, setError] = useState('');
  const [quotationRequestText, setQuotationRequestText] = useState('');
  const [copiedRequest, setCopiedRequest] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [closingId, setClosingId] = useState(null);
  const [mergeSelection, setMergeSelection] = useState([]);
  const [merging, setMerging] = useState(false);

  async function loadList() {
    const list = await request('/quotations', { token });
    setQuotations(list);
  }

  function toggleMergeSelection(id) {
    setMergeSelection(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : prev.length < 2 ? [...prev, id] : prev
    );
  }

  async function handleMerge() {
    if (mergeSelection.length !== 2) return;
    const [a, b] = [...mergeSelection].sort((x, y) => x - y);
    if (!window.confirm(`Mesclar Cotação #${b} dentro de Cotação #${a}? A Cotação #${b} será excluída.`)) return;
    setMerging(true);
    try {
      await request('/quotations/merge', { method: 'POST', token, body: { target_id: a, source_id: b } });
      setMergeSelection([]);
      await loadList();
    } catch (e) {
      alert('Erro ao mesclar: ' + e.message);
    } finally {
      setMerging(false);
    }
  }

  async function handleMergeGroup(group) {
    const sorted = [...group].sort((a, b) => a.id - b.id);
    const names = sorted.map(q => `#${q.id}`).join(' e ');
    if (!window.confirm(`Mesclar as cotações ${names} em uma só? As mais recentes serão absorvidas pela #${sorted[0].id}.`)) return;
    setMerging(true);
    try {
      // Merge sequentially: always merge the second into the first
      for (let i = 1; i < sorted.length; i++) {
        await request('/quotations/merge', { method: 'POST', token, body: { target_id: sorted[0].id, source_id: sorted[i].id } });
      }
      await loadList();
    } catch (e) {
      alert('Erro ao mesclar: ' + e.message);
    } finally {
      setMerging(false);
    }
  }

  async function loadQuotation(id) {
    const d = await request(`/quotations/${id}`, { token });
    setData(d);
    const lp = {};
    for (const s of d.suppliers) {
      lp[s.id] = {};
      for (const p of d.products) {
        const found = d.prices.find((px) => px.supplier_id === s.id && px.product_id === p.product_id);
        lp[s.id][p.product_id] = found ? String(Number(found.unit_price)) : '';
      }
    }
    setLocalPrices(lp);
    if (d.suppliers.length > 0 && activeTab === null) setActiveTab(d.suppliers[0].id);
  }

  useEffect(() => { loadList().catch(() => {}); }, [token]);
  async function loadGlobalSuppliers() {
    setGlobalSuppliersLoading(true);
    try {
      const list = await request('/suppliers', { token });
      setGlobalSuppliers(Array.isArray(list) ? list : []);
    } catch (e) {
      setGlobalSuppliers([]);
    } finally {
      setGlobalSuppliersLoading(false);
    }
  }
  useEffect(() => { if (token) loadGlobalSuppliers(); }, [token]);
  useEffect(() => { if (selectedId) loadQuotation(selectedId).catch((e) => setError(e.message)); }, [selectedId]);

  function handleCreated(id) {
    setShowModal(false);
    setSelectedId(id);
    setActiveTab(null);
    loadList();
  }

  async function handleAddSupplier() {
    const name = newSupplierId
      ? globalSuppliers.find((s) => String(s.id) === newSupplierId)?.name || newSupplierName.trim()
      : newSupplierName.trim();
    if (!name) return;
    setAddingSupplier(true);
    try {
      const body = { name, supplier_id: newSupplierId ? Number(newSupplierId) : undefined };
      const s = await request(`/quotations/${selectedId}/suppliers`, { method: 'POST', token, body });
      setNewSupplierName('');
      setNewSupplierId('');
      await loadQuotation(selectedId);
      setActiveTab(s.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setAddingSupplier(false);
    }
  }

  async function handleAddAllSuppliers() {
    if (!globalSuppliers.length) return;
    const alreadyIds = new Set((data?.suppliers || []).map((s) => s.supplier_id));
    const toAdd = globalSuppliers.filter((s) => !alreadyIds.has(s.id));
    if (!toAdd.length) { setError('Todos os fornecedores já estão nesta cotação.'); return; }
    setAddingSupplier(true);
    try {
      for (const s of toAdd) {
        await request(`/quotations/${selectedId}/suppliers`, { method: 'POST', token, body: { name: s.name, supplier_id: s.id } });
      }
      await loadQuotation(selectedId);
    } catch (e) {
      setError(e.message);
    } finally {
      setAddingSupplier(false);
    }
  }

  function handleTokenGenerated(supplierId, updatedSupplier) {
    setData((prev) => ({
      ...prev,
      suppliers: prev.suppliers.map((s) => s.id === supplierId ? { ...s, ...updatedSupplier } : s),
    }));
  }

  async function handleDeleteSupplier(supplierId) {
    await request(`/quotations/${selectedId}/suppliers/${supplierId}`, { method: 'DELETE', token });
    await loadQuotation(selectedId);
    if (activeTab === supplierId) setActiveTab(data?.suppliers.find((s) => s.id !== supplierId)?.id || null);
  }

  function handlePriceChange(supplierId, productId, value) {
    setLocalPrices((prev) => ({ ...prev, [supplierId]: { ...(prev[supplierId] || {}), [productId]: value } }));
  }

  async function saveSupplierPrices(supplierId) {
    const priceMap = localPrices[supplierId] || {};
    const prices = Object.entries(priceMap).map(([product_id, unit_price]) => ({
      product_id: Number(product_id),
      unit_price: Number(unit_price) || 0,
    }));
    await request(`/quotations/${selectedId}/suppliers/${supplierId}/prices`, { method: 'PUT', token, body: { prices } });
    // Atualiza data.prices sem resetar localPrices (evita sobrescrever edições em andamento)
    setData((prev) => {
      if (!prev) return prev;
      const kept = prev.prices.filter((px) => px.supplier_id !== supplierId);
      prices.forEach(({ product_id, unit_price }) => {
        kept.push({ supplier_id: supplierId, product_id, unit_price });
      });
      return { ...prev, prices: kept };
    });
  }

  async function handleCloseQuotation() {
    if (!window.confirm('Fechar esta cotação? Ela ficará somente leitura.')) return;
    setClosingId(selectedId);
    try {
      await request(`/quotations/${selectedId}/close`, { method: 'POST', token });
      await loadList();
      await loadQuotation(selectedId);
    } catch (e) {
      setError(e.message);
    } finally {
      setClosingId(null);
    }
  }

  function generateQuotationRequest() {
    if (!data) return;
    const date = new Date().toLocaleDateString('pt-BR');
    let text = '===========================================\n';
    text += 'PEDIDO DE COTAÇÃO – BUONNA MASSA\n';
    text += `Data: ${date}\n`;
    text += '===========================================\n\n';
    text += 'Prezado fornecedor, solicito cotação para os itens abaixo:\n\n';
    for (const p of data.products) {
      text += `- ${p.name}\n`;
    }
    text += '\n===========================================\n';
    text += 'Por favor, envie os preços unitários.\nBuonna Massa Pizzaria';
    setQuotationRequestText(text);
    setShowQuotationRequest(true);
    setCopiedRequest(false);
  }

  const openQuotations = quotations.filter((q) => q.status !== 'fechada');
  const closedQuotations = quotations.filter((q) => q.status === 'fechada');

  const isClosed = data?.quotation?.status === 'fechada';

  if (showOrders && selectedId) {
    return (
      <div className="max-w-4xl mx-auto p-4">
        <OrdersView quotationId={selectedId} token={token} onBack={() => setShowOrders(false)} />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto p-4">
      {showModal && <NewQuotationModal token={token} onClose={() => setShowModal(false)} onCreated={handleCreated} />}

      {showQuotationRequest && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-lg flex flex-col">
            <h2 className="text-lg font-bold text-brand-red mb-3">Pedido de Cotação</h2>
            <p className="text-xs text-gray-500 mb-3">Mensagem única com todos os itens para enviar aos fornecedores.</p>
            <pre className="whitespace-pre-wrap text-sm font-mono bg-gray-50 border rounded p-3 max-h-96 overflow-y-auto mb-4">{quotationRequestText}</pre>
            <div className="flex gap-2">
              <button
                onClick={() => { navigator.clipboard.writeText(quotationRequestText); setCopiedRequest(true); }}
                className="border border-brand-red text-brand-red rounded px-4 py-2 text-sm hover:bg-brand-red hover:text-white"
              >
                {copiedRequest ? 'Copiado!' : 'Copiar'}
              </button>
              <button
                onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(quotationRequestText)}`, '_blank')}
                className="bg-green-600 text-white rounded px-4 py-2 text-sm hover:opacity-90"
              >
                Enviar via WhatsApp
              </button>
              <button onClick={() => setShowQuotationRequest(false)} className="ml-auto border border-gray-300 rounded px-4 py-2 text-sm">
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-bold text-brand-red">Cotação de Compras</h1>
        <div className="flex items-center gap-2">
          {isOwner && mergeSelection.length === 2 && (
            <button onClick={handleMerge} disabled={merging}
              className="bg-amber-500 text-white rounded-lg px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50">
              {merging ? 'Mesclando...' : `Mesclar #${mergeSelection.sort((a,b)=>a-b).join(' + #')}`}
            </button>
          )}
          {mergeSelection.length > 0 && (
            <button onClick={() => setMergeSelection([])} className="text-sm text-gray-500 hover:underline">Cancelar</button>
          )}
          {isOwner && (
            <button onClick={() => setShowModal(true)} className="bg-brand-red text-white rounded-lg px-4 py-2 text-sm font-medium hover:opacity-90">
              + Nova Cotação
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-red-600 text-sm mb-3">{error}</p>}

      {/* List */}
      {!selectedId && (
        <>
          {/* Auto-detect duplicate open quotations on the same date */}
          {isOwner && (() => {
            const openByDate = {};
            quotations.filter(q => q.status !== 'fechada').forEach(q => {
              const d = new Date(q.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
              if (!openByDate[d]) openByDate[d] = [];
              openByDate[d].push(q);
            });
            const dupes = Object.entries(openByDate).filter(([, g]) => g.length > 1);
            if (!dupes.length) return null;
            return dupes.map(([date, group]) => (
              <div key={date} className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-amber-800">
                    ⚠️ Cotações separadas para o mesmo dia ({date})
                  </p>
                  <p className="text-xs text-amber-600 mt-0.5">
                    {group.map(q => `#${q.id} (${q.units?.join('+')})`).join(' · ')} — clique para unificar em uma só.
                  </p>
                </div>
                <button
                  onClick={() => handleMergeGroup(group)}
                  disabled={merging}
                  className="flex-shrink-0 bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
                >
                  {merging ? 'Mesclando...' : 'Mesclar'}
                </button>
              </div>
            ));
          })()}

        <div className="bg-white rounded-lg shadow divide-y">
          {quotations.length === 0 && <p className="p-4 text-gray-400 text-sm">Nenhuma cotação encontrada.</p>}
          {quotations.map((q) => {
            const closed = q.status === 'fechada';
            const isSelected = mergeSelection.includes(q.id);
            return (
              <div key={q.id} className={`flex items-center gap-2 hover:bg-gray-50 ${isSelected ? 'bg-amber-50' : ''} ${closed ? 'opacity-70' : ''}`}>
                {isOwner && !closed && (
                  <input type="checkbox" checked={isSelected}
                    onChange={() => toggleMergeSelection(q.id)}
                    className="ml-3 accent-amber-500 cursor-pointer"
                    onClick={e => e.stopPropagation()}
                  />
                )}
                {isOwner && closed && <span className="ml-3 w-4" />}
                <button className="flex-1 text-left flex items-center gap-3 p-3"
                  onClick={() => { setSelectedId(q.id); setActiveTab(null); setShowOrders(false); setMergeSelection([]); }}>
                  <span className="text-sm font-medium">Cotação #{q.id}</span>
                  <span className="text-xs text-gray-500">{q.units?.join(' + ')}</span>
                  <span className="text-xs text-gray-400">{new Date(q.created_at).toLocaleDateString('pt-BR')}</span>
                  <span className={`ml-auto text-xs px-2 py-1 rounded-full ${closed ? 'bg-gray-200 text-gray-600' : 'bg-yellow-100 text-yellow-700'}`}>
                    {closed ? 'fechada' : q.status || 'aberta'}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
        </>
      )}

      {/* Detail */}
      {selectedId && data && (
        <div>
          <div className="flex items-center gap-3 mb-4 flex-wrap">
            <button onClick={() => { setSelectedId(null); setData(null); }} className="text-sm text-brand-red hover:underline">← Voltar</button>
            <h2 className="font-semibold">Cotação #{selectedId}</h2>
            {isClosed && (
              <span className="text-xs bg-gray-200 text-gray-600 px-2 py-1 rounded-full font-medium">Concluída</span>
            )}
            <span className="text-xs text-gray-500">
              {data.counts.map((c) => `${c.unit_name} (${new Date(c.finalized_at).toLocaleDateString('pt-BR')})`).join(' + ')}
            </span>
            <div className="ml-auto flex gap-2 flex-wrap">
              {isOwner && !isClosed && (
                <button
                  onClick={handleCloseQuotation}
                  disabled={!!closingId}
                  className="border border-gray-400 text-gray-600 rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-100 disabled:opacity-50"
                >
                  {closingId ? 'Fechando...' : 'Fechar Cotação'}
                </button>
              )}
              {isOwner && selectedId === 28 && (
                <button
                  onClick={async () => {
                    if (!window.confirm('Corrigir preços de Mega G e Kidelicia na cotação 28?')) return;
                    try {
                      const r = await request('/admin/fix-q28-prices', { method: 'POST', token });
                      alert(`Corrigido! ${r.updated} preço(s) atualizado(s). Recarregue a página.`);
                    } catch (e) { alert('Erro: ' + e.message); }
                  }}
                  className="border border-orange-500 text-orange-600 rounded-lg px-4 py-2 text-sm font-medium hover:bg-orange-50"
                >
                  🔧 Fix Preços Q28
                </button>
              )}
              <button onClick={generateQuotationRequest} className="border border-brand-red text-brand-red rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-red hover:text-white">
                Pedido de Cotação
              </button>
              <button onClick={() => setShowOrders(true)} className="bg-green-600 text-white rounded-lg px-4 py-2 text-sm font-medium hover:opacity-90">
                Pedidos de Compra
              </button>
            </div>
          </div>

          {!isClosed && isOwner && (
            <div className="flex gap-2 mb-4 flex-wrap">
              {globalSuppliersLoading && (
                <span className="text-xs text-gray-400 self-center">Carregando fornecedores...</span>
              )}
              {!globalSuppliersLoading && globalSuppliers.length === 0 && (
                <button
                  onClick={loadGlobalSuppliers}
                  className="text-xs text-brand-red border border-brand-red rounded-lg px-3 py-2 hover:bg-brand-red hover:text-white"
                >
                  ↺ Recarregar fornecedores
                </button>
              )}
              {globalSuppliers.length > 0 ? (
                <select
                  value={newSupplierId}
                  onChange={(e) => { setNewSupplierId(e.target.value); setNewSupplierName(''); }}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 max-w-xs"
                >
                  <option value="">— Selecionar fornecedor cadastrado —</option>
                  {globalSuppliers.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.name}</option>
                  ))}
                  <option value="__novo__">+ Novo fornecedor (digitar nome)</option>
                </select>
              ) : null}
              {(newSupplierId === '__novo__' || globalSuppliers.length === 0) && (
                <input
                  value={newSupplierName}
                  onChange={(e) => setNewSupplierName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddSupplier()}
                  placeholder="Nome do fornecedor..."
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm flex-1 max-w-xs"
                />
              )}
              <button
                onClick={handleAddSupplier}
                disabled={addingSupplier || (!newSupplierId && !newSupplierName.trim()) || newSupplierId === '__novo__' && !newSupplierName.trim()}
                className="bg-brand-red text-white rounded-lg px-4 py-2 text-sm disabled:opacity-50"
              >
                + Adicionar Fornecedor
              </button>
              {globalSuppliers.length > 0 && (
                <button
                  onClick={handleAddAllSuppliers}
                  disabled={addingSupplier}
                  className="border border-brand-red text-brand-red rounded-lg px-4 py-2 text-sm hover:bg-brand-red hover:text-white disabled:opacity-50"
                >
                  {addingSupplier ? 'Adicionando...' : '+ Adicionar todos'}
                </button>
              )}
            </div>
          )}

          {data.suppliers.length > 0 && (
            <div className="flex gap-1 mb-0 flex-wrap">
              {data.suppliers.map((s) => (
                <button key={s.id} onClick={() => setActiveTab(s.id)}
                  className={`px-4 py-2 rounded-t-lg text-sm font-medium border-b-2 ${activeTab === s.id ? 'bg-white border-brand-red text-brand-red' : 'bg-gray-100 border-transparent text-gray-600 hover:bg-gray-200'}`}>
                  {s.name}
                </button>
              ))}
              <button onClick={() => setActiveTab('comparison')}
                className={`px-4 py-2 rounded-t-lg text-sm font-medium border-b-2 ${activeTab === 'comparison' ? 'bg-white border-blue-600 text-blue-700' : 'bg-gray-100 border-transparent text-gray-600 hover:bg-gray-200'}`}>
                📊 Comparativo
              </button>
            </div>
          )}

          {activeTab && activeTab !== 'best' && activeTab !== 'comparison' && (() => {
            const supplier = data.suppliers.find((s) => s.id === activeTab);
            if (!supplier) return null;
            return (
              <SupplierTab
                key={supplier.id}
                supplier={supplier}
                quotationId={selectedId}
                products={data.products}
                data={data}
                localPrices={localPrices}
                onPriceChange={handlePriceChange}
                onSave={saveSupplierPrices}
                onDelete={handleDeleteSupplier}
                onExtracted={() => loadQuotation(selectedId)}
                onTokenGenerated={handleTokenGenerated}
                token={token}
                readOnly={isClosed}
              />
            );
          })()}

          {activeTab === 'comparison' && (
            <div style={{ width: '100vw', position: 'relative', left: '50%', transform: 'translateX(-50%)' }}>
              <ComparisonTab data={data} />
            </div>
          )}

          {data.suppliers.length === 0 && (
            <div className="bg-white rounded-lg shadow p-6 text-center text-gray-400 text-sm">
              {isClosed ? 'Cotação concluída — sem fornecedores registrados.' : 'Adicione fornecedores acima para começar a cotar.'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
