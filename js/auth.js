const TOKEN_KEY = "ldd_token";

const ORDER_STATUS_LABELS = {
  created: "Создан",
  paid: "Оплачен",
  shipped: "Отправлен",
  delivered: "Доставлен",
  cancelled: "Отменён",
};

function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
function setToken(t) {
  localStorage.setItem(TOKEN_KEY, t);
}
function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatOrderStatus(status) {
  return ORDER_STATUS_LABELS[status] || status || "Создан";
}

function renderOrderItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<p class="muted-note">Состав заказа не указан.</p>';
  }
  const rows = items.map((item) => {
    const title = escapeHtml(item.title || `Товар #${item.product_id}`);
    const qty = Number(item.quantity) || 0;
    const price = Number(item.price_rub) || 0;
    const lineTotal = (price * qty).toLocaleString("ru-RU");
    return `
      <li class="order-item-row">
        <span class="order-item-title">${title}</span>
        <span class="order-item-meta">${qty} шт. × ${price.toLocaleString("ru-RU")} ₽</span>
        <span class="order-item-sum">${lineTotal} ₽</span>
      </li>
    `;
  });
  return `<ul class="order-items-list">${rows.join("")}</ul>`;
}

async function loadPrivateArea() {
  const token = getToken();
  const authForms = document.getElementById("auth-forms");
  const accountArea = document.getElementById("account-area");
  const ordersStatus = document.getElementById("orders-status");
  const list = document.getElementById("orders-list");

  if (!token) {
    authForms?.classList.remove("hidden");
    accountArea?.classList.add("hidden");
    return;
  }

  let meRes;
  try {
    meRes = await fetch("/api/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    authForms?.classList.add("hidden");
    accountArea?.classList.remove("hidden");
    if (ordersStatus) {
      ordersStatus.className = "form-status error";
      ordersStatus.classList.remove("hidden");
      ordersStatus.textContent =
        "Не удалось загрузить профиль: проверьте подключение к серверу.";
    }
    return;
  }

  if (!meRes.ok) {
    clearToken();
    return loadPrivateArea();
  }

  const me = await meRes.json();
  const profileInfo = document.getElementById("profile-info");
  if (profileInfo) {
    profileInfo.textContent = `${me.name} (${me.email})`;
  }

  if (ordersStatus) {
    ordersStatus.className = "form-status";
    ordersStatus.classList.add("hidden");
    ordersStatus.textContent = "";
  }

  try {
    const ordersRes = await fetch("/api/orders/my", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!ordersRes.ok) {
      const errData = await ordersRes.json().catch(() => ({}));
      throw new Error(errData.detail || `Ошибка ${ordersRes.status}`);
    }

    const orders = await ordersRes.json();
    if (list) {
      list.className = "orders-list";
      list.innerHTML = orders.length
        ? orders
            .map((o) => {
              const statusCode = escapeHtml(o.status || "created");
              const statusText = escapeHtml(formatOrderStatus(o.status));
              const totalText = Number(o.total_rub || 0).toLocaleString("ru-RU");
              return `
                <li class="order-card">
                  <div class="order-card-header">
                    <div class="order-card-title-wrap">
                      <strong class="order-id">Заказ #${Number(o.id)}</strong>
                      <span class="order-status order-status--${statusCode}">${statusText}</span>
                    </div>
                    <span class="order-total">${totalText} ₽</span>
                  </div>
                  ${renderOrderItems(o.items)}
                </li>
              `;
            })
            .join("")
        : '<li class="muted-note">Заказов пока нет.</li>';
    }
  } catch (err) {
    if (list) list.innerHTML = "";
    if (ordersStatus) {
      ordersStatus.className = "form-status error";
      ordersStatus.classList.remove("hidden");
      ordersStatus.textContent =
        err instanceof Error && err.message
          ? `Не удалось загрузить список заказов: ${err.message}`
          : "Не удалось загрузить список заказов.";
    }
  }

  authForms?.classList.add("hidden");
  accountArea?.classList.remove("hidden");
}

document.addEventListener("DOMContentLoaded", () => {
  loadPrivateArea();

  document.getElementById("login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("login-error");
    if (errEl) errEl.textContent = "";
    const fd = new FormData(e.target);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: fd.get("email"),
          password: fd.get("password"),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (errEl) errEl.textContent = data.detail || "Ошибка входа";
        return;
      }
      setToken(data.token);
      await loadPrivateArea();
    } catch {
      if (errEl) errEl.textContent = "Ошибка сети при входе";
    }
  });

  document
    .getElementById("register-form")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("register-error");
      if (errEl) errEl.textContent = "";
      const fd = new FormData(e.target);
      try {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: fd.get("name"),
            email: fd.get("email"),
            password: fd.get("password"),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (errEl) errEl.textContent = data.detail || "Ошибка регистрации";
          return;
        }
        setToken(data.token);
        await loadPrivateArea();
      } catch {
        if (errEl) errEl.textContent = "Ошибка сети при регистрации";
      }
    });

  document.getElementById("logout-btn")?.addEventListener("click", async () => {
    const token = getToken();
    if (token) {
      try {
        await fetch("/api/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Игнорируем сетевую ошибку при выходе
      }
    }
    clearToken();
    await loadPrivateArea();
  });
});