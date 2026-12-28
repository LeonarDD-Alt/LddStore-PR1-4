
const CART_STORAGE_KEY = "ldd_cart_v1";
const TOKEN_KEY = "ldd_token";
const MAX_ITEM_QTY = 20;

function readCartStorage() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        product_id: Number(item?.product_id),
        quantity: Number(item?.quantity),
      }))
      .filter(
        (item) =>
          Number.isInteger(item.product_id) &&
          item.product_id > 0 &&
          Number.isInteger(item.quantity) &&
          item.quantity > 0
      );
  } catch {
    return [];
  }
}

function writeCartStorage(items) {
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
}

function mergeCartItems(items) {
  const utilsMerge = window.LddOrderUtils?.mergeOrderItems;
  if (typeof utilsMerge === "function") {
    const strictMerged = utilsMerge(items);
    if (Array.isArray(strictMerged)) {
      return strictMerged;
    }
  }

  const map = new Map();
  for (const item of items) {
    const id = Number(item.product_id);
    const qty = Number(item.quantity);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) continue;
    const nextQty = Math.min(MAX_ITEM_QTY, (map.get(id) || 0) + qty);
    map.set(id, nextQty);
  }
  return Array.from(map.entries()).map(([product_id, quantity]) => ({ product_id, quantity }));
}

window.LddCart = {
  getItems() {
    return readCartStorage();
  },
  async addItem(productId, quantity = 1) {
    const id = Number(productId);
    const qty = Number(quantity);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) {
      return { ok: false, reason: "Некорректный товар" };
    }
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(id)}`);
      if (!res.ok) {
        return { ok: false, reason: "Товар не найден" };
      }
      const product = await res.json();
      if (!product.in_stock) {
        return { ok: false, reason: "Товара нет в наличии" };
      }
      const current = readCartStorage();
      const merged = mergeCartItems([...current, { product_id: id, quantity: qty }]);
      writeCartStorage(merged);
      return { ok: true, items: merged };
    } catch {
      return { ok: false, reason: "Не удалось проверить наличие товара" };
    }
  },
  clear() {
    writeCartStorage([]);
  },
};

document.addEventListener("DOMContentLoaded", async () => {
  const itemsContainer = document.getElementById("cart-items");
  const checkoutBtn = document.getElementById("checkout-btn");
  const statusEl = document.getElementById("cart-status");
  const countEl = document.getElementById("cart-count");
  const totalEl = document.getElementById("cart-total");

  if (!itemsContainer) return;

  let catalogMap = new Map();
  let catalogList = [];

  function setStatus(message, type = "info", linkHref = null, linkText = null) {
    if (!statusEl) return;
    statusEl.className = `form-status ${type}`;
    statusEl.classList.remove("hidden");
    statusEl.textContent = message;
    if (linkHref && linkText) {
      const space = document.createTextNode(" ");
      const link = document.createElement("a");
      link.href = linkHref;
      link.textContent = linkText;
      statusEl.append(space, link);
    }
  }

  async function refreshCatalog(ids) {
    catalogMap = new Map();
    catalogList = [];
    if (!ids.length) return;
    try {
      const res = await fetch("/api/products");
      if (!res.ok) return;
      const products = await res.json();
      catalogList = Array.isArray(products) ? products : [];
      for (const p of catalogList) {
        catalogMap.set(Number(p.id), p);
      }
    } catch {
      // Оставляем пустую карту при ошибке сети
    }
  }

  function updateSummary(cartItems) {
    let totalQty = 0;
    for (const item of cartItems) {
      totalQty += item.quantity;
    }

    let totalRub = 0;
    const utilsTotal = window.LddOrderUtils?.orderTotal;
    const computedByUtils =
      typeof utilsTotal === "function" && catalogList.length > 0
        ? utilsTotal(cartItems, catalogList)
        : null;

    if (typeof computedByUtils === "number") {
      totalRub = computedByUtils;
    } else {
      for (const item of cartItems) {
        const prod = catalogMap.get(item.product_id);
        const price = prod ? Number(prod.price_rub) : 0;
        totalRub += price * item.quantity;
      }
    }

    if (countEl) countEl.textContent = `Товаров: ${totalQty} шт.`;
    if (totalEl) totalEl.textContent = `${Math.round(totalRub).toLocaleString("ru-RU")} ₽`;
    if (checkoutBtn) checkoutBtn.disabled = cartItems.length === 0;
  }

  async function changeQuantity(productId, nextQty) {
    const current = readCartStorage();
    const updated =
      nextQty <= 0
        ? current.filter((i) => i.product_id !== productId)
        : current.map((i) =>
            i.product_id === productId
              ? { ...i, quantity: Math.min(MAX_ITEM_QTY, nextQty) }
              : i
          );
    writeCartStorage(updated);
    await renderCart();
  }

  async function renderCart() {
    const cartItems = mergeCartItems(readCartStorage());
    writeCartStorage(cartItems);
    await refreshCatalog(cartItems.map((i) => i.product_id));

    if (cartItems.length === 0) {
      itemsContainer.innerHTML =
        '<div class="card"><p class="muted-note">Корзина пуста. Выберите товары в каталоге.</p></div>';
      updateSummary([]);
      return;
    }

    itemsContainer.innerHTML = "";
    for (const item of cartItems) {
      const prod = catalogMap.get(item.product_id);
      const title = prod?.title || `Товар #${item.product_id}`;
      const priceRub = prod ? Number(prod.price_rub) : 0;
      const inStock = prod ? Boolean(prod.in_stock) : true;

      const article = document.createElement("article");
      article.className = "card cart-item";
      article.dataset.productId = String(item.product_id);
      article.dataset.quantity = String(item.quantity);

      const tag = document.createElement("span");
      tag.className = "card-tag";
      tag.textContent = inStock
        ? `Цена из каталога: ${priceRub.toLocaleString("ru-RU")} ₽`
        : "Нет в наличии";

      const heading = document.createElement("h2");
      heading.textContent = title;

      const desc = document.createElement("p");
      desc.textContent = prod?.description || "";

      const footer = document.createElement("div");
      footer.className = "card-footer";

      const priceSpan = document.createElement("span");
      priceSpan.className = "price";
      priceSpan.textContent = `${(priceRub * item.quantity).toLocaleString("ru-RU")} ₽`;

      const controls = document.createElement("div");
      controls.className = "hero-cta-row";

      const decBtn = document.createElement("button");
      decBtn.type = "button";
      decBtn.className = "btn btn-surface";
      decBtn.textContent = "−";
      decBtn.addEventListener("click", () => changeQuantity(item.product_id, item.quantity - 1));

      const qtyLabel = document.createElement("span");
      qtyLabel.textContent = `${item.quantity} шт.`;

      const incBtn = document.createElement("button");
      incBtn.type = "button";
      incBtn.className = "btn btn-surface";
      incBtn.textContent = "+";
      incBtn.disabled = item.quantity >= MAX_ITEM_QTY || !inStock;
      incBtn.addEventListener("click", () => changeQuantity(item.product_id, item.quantity + 1));

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-surface";
      removeBtn.textContent = "Удалить";
      removeBtn.addEventListener("click", () => changeQuantity(item.product_id, 0));

      controls.append(decBtn, qtyLabel, incBtn, removeBtn);
      footer.append(priceSpan, controls);
      article.append(tag, heading, desc, footer);
      itemsContainer.appendChild(article);
    }

    updateSummary(cartItems);
  }

  const params = new URLSearchParams(window.location.search);
  const addParam = params.get("add");
  if (addParam && /^\d+$/.test(addParam)) {
    const result = await window.LddCart.addItem(Number(addParam), 1);
    if (!result.ok) {
      setStatus(result.reason || "Не удалось добавить товар в корзину.", "error");
    } else {
      setStatus("Товар добавлен в корзину.", "success");
    }
    window.history.replaceState({}, "", "cart.html");
  }

  await renderCart();

  checkoutBtn?.addEventListener("click", async () => {
    const items = mergeCartItems(readCartStorage());
    if (items.length === 0) {
      setStatus("Корзина пуста.", "error");
      return;
    }

    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setStatus("Чтобы оформить заказ, войдите в аккаунт.", "error", "profile.html", "Перейти в профиль");
      return;
    }

    checkoutBtn.disabled = true;
    setStatus("Отправка заказа на сервер…", "info");

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ items }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        setStatus("Сессия недействительна. Войдите снова.", "error", "profile.html", "Перейти в профиль");
        return;
      }

      if (!res.ok) {
        setStatus(data.detail || "Не удалось оформить заказ.", "error");
        return;
      }

      writeCartStorage([]);
      await renderCart();
      setStatus(
        `Заказ #${data.id} оформлен на сумму ${Number(data.total_rub).toLocaleString("ru-RU")} ₽. Корзина очищена.`,
        "success",
        "profile.html",
        "Посмотреть в профиле"
      );
    } catch {
      setStatus("Ошибка сети при оформлении заказа. Проверьте запуск FastAPI.", "error");
    } finally {
      const remaining = readCartStorage();
      if (checkoutBtn) checkoutBtn.disabled = remaining.length === 0;
    }
  });
});