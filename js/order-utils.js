const MAX_ORDER_ITEM_QTY = 20;

function isValidQty(qty) {
  return typeof qty === "number" && Number.isInteger(qty) && qty >= 1;
}

function getItemProductId(item) {
  if (!item || typeof item !== "object") return null;
  const rawId = item.product_id ?? item.id;
  if (typeof rawId === "number" && Number.isInteger(rawId) && rawId > 0) {
    return rawId;
  }
  return null;
}

export function mergeOrderItems(items) {
  if (!Array.isArray(items) || items.length === 0) return null;

  const merged = new Map();
  for (const item of items) {
    const productId = getItemProductId(item);
    const qty = item?.quantity;
    if (productId === null || !isValidQty(qty)) return null;

    const nextQty = (merged.get(productId) ?? 0) + qty;
    if (nextQty > MAX_ORDER_ITEM_QTY) return null;
    merged.set(productId, nextQty);
  }

  return Array.from(merged.entries()).map(([product_id, quantity]) => ({
    product_id,
    quantity,
  }));
}

export function orderTotal(items, catalog) {
  if (!Array.isArray(items) || items.length === 0) return null;
  if (!Array.isArray(catalog) || catalog.length === 0) return null;

  const merged = mergeOrderItems(items);
  if (merged === null) return null;

  const byId = new Map();
  for (const prod of catalog) {
    const id = getItemProductId(prod);
    if (id !== null) byId.set(id, prod);
  }

  let total = 0;
  for (const { product_id, quantity } of merged) {
    const prod = byId.get(product_id);
    if (!prod) return null;
    if (!prod.in_stock) return null;

    const price = prod.price_rub ?? prod.price;
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
      return null;
    }

    total += price * quantity;
  }

  return total;
}