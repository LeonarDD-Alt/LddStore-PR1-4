from pathlib import Path
from fastapi import FastAPI, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field

from backend.db import get_connection, init_db
from backend.security import (
    create_session_token,
    get_user_id_by_token,
    hash_password,
    revoke_session_token,
    verify_password,
)

BASE_DIR = Path(__file__).resolve().parent.parent
MAX_ORDER_ITEM_QTY = 20

BLOCKED_PREFIXES = (
    "/backend",
    "/.git",
    "/.venv",
    "/venv",
    "/__pycache__",
)
BLOCKED_EXACT_NAMES = {
    ".env",
    ".env.local",
    ".env.production",
}
BLOCKED_SUFFIXES = (
    ".db",
    ".sqlite",
    ".sqlite3",
    ".db-journal",
    ".db-wal",
    ".db-shm",
    ".py",
    ".pyc",
)

app = FastAPI(title="LddStore API", version="3.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def block_sensitive_static_paths(request: Request, call_next):
    path = request.url.path.lower()
    if not path.startswith("/api/"):
        if any(path == prefix or path.startswith(prefix + "/") for prefix in BLOCKED_PREFIXES):
            return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": "Not found"})
        leaf_name = path.rsplit("/", 1)[-1]
        if leaf_name in BLOCKED_EXACT_NAMES or any(path.endswith(ext) for ext in BLOCKED_SUFFIXES):
            return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": "Not found"})
    return await call_next(request)


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1)


class OrderItemInput(BaseModel):
    product_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=MAX_ORDER_ITEM_QTY)


class OrderCreateRequest(BaseModel):
    items: list[OrderItemInput] = Field(min_length=1)


class FeedbackRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    message: str = Field(min_length=10, max_length=2000)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


def _require_user_id(authorization: str | None) -> int:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Требуется вход в аккаунт")
    token = authorization.removeprefix("Bearer ").strip()
    user_id = get_user_id_by_token(token)
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Сессия недействительна или истекла")
    return user_id


def _merge_order_items(items: list[OrderItemInput]) -> dict[int, int]:
    merged: dict[int, int] = {}
    for item in items:
        new_qty = merged.get(item.product_id, 0) + item.quantity
        if new_qty > MAX_ORDER_ITEM_QTY:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Превышен лимит количества ({MAX_ORDER_ITEM_QTY}) для товара id={item.product_id}",
            )
        merged[item.product_id] = new_qty
    return merged


@app.get("/api/products")
def list_products(
    category: str | None = None,
    brand: str | None = None,
    min_price: int | None = Query(default=None, ge=0),
    max_price: int | None = Query(default=None, ge=0),
    in_stock: bool | None = None,
):
    query = "SELECT id, slug, title, category, brand, price_rub, in_stock, image, description FROM products WHERE 1=1"
    params: list[object] = []

    if category:
        query += " AND category = ?"
        params.append(category)
    if brand:
        query += " AND brand = ?"
        params.append(brand)
    if min_price is not None:
        query += " AND price_rub >= ?"
        params.append(min_price)
    if max_price is not None:
        query += " AND price_rub <= ?"
        params.append(max_price)
    if in_stock is True:
        query += " AND in_stock = 1"

    query += " ORDER BY id ASC"
    with get_connection() as conn:
        rows = conn.execute(query, params).fetchall()
    return [dict(row) for row in rows]


@app.get("/api/products/{product_id}")
def get_product(product_id: int):
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, slug, title, category, brand, price_rub, in_stock, image, description FROM products WHERE id = ?",
            (product_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Товар не найден")
    return dict(row)


@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest):
    email_norm = payload.email.strip().lower()
    pw_hash = hash_password(payload.password)
    with get_connection() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email_norm,)).fetchone()
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Пользователь с таким email уже существует")
        cur = conn.execute(
            "INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)",
            (email_norm, payload.name.strip(), pw_hash),
        )
        conn.commit()
        user_id = cur.lastrowid
    token = create_session_token(user_id)
    return {"token": token, "user": {"id": user_id, "email": email_norm, "name": payload.name.strip()}}


@app.post("/api/auth/login")
def login(payload: LoginRequest):
    email_norm = payload.email.strip().lower()
    with get_connection() as conn:
        user = conn.execute(
            "SELECT id, email, name, password_hash FROM users WHERE email = ?",
            (email_norm,),
        ).fetchone()
    if user is None or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Неверный email или пароль")
    token = create_session_token(user["id"])
    return {"token": token, "user": {"id": user["id"], "email": user["email"], "name": user["name"]}}


@app.post("/api/auth/logout")
def logout(authorization: str | None = Header(default=None)):
    if authorization and authorization.startswith("Bearer "):
        revoke_session_token(authorization.removeprefix("Bearer ").strip())
    return {"ok": True}


@app.get("/api/me")
def get_profile(authorization: str | None = Header(default=None)):
    user_id = _require_user_id(authorization)
    with get_connection() as conn:
        user = conn.execute(
            "SELECT id, email, name, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь не найден")
    return dict(user)


@app.post("/api/orders", status_code=status.HTTP_201_CREATED)
def create_order(payload: OrderCreateRequest, authorization: str | None = Header(default=None)):
    user_id = _require_user_id(authorization)
    merged_items = _merge_order_items(payload.items)

    with get_connection() as conn:
        total_rub = 0
        resolved_items: list[tuple[int, int, int, str]] = []
        for product_id, qty in merged_items.items():
            prod = conn.execute(
                "SELECT id, title, price_rub, in_stock FROM products WHERE id = ?",
                (product_id,),
            ).fetchone()
            if prod is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Товар id={product_id} не найден")
            if not prod["in_stock"]:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Товар id={product_id} недоступен")
            total_rub += prod["price_rub"] * qty
            resolved_items.append((prod["id"], qty, prod["price_rub"], prod["title"]))

        cur = conn.execute(
            "INSERT INTO orders (user_id, status, total_rub) VALUES (?, 'created', ?)",
            (user_id, total_rub),
        )
        order_id = cur.lastrowid
        for prod_id, qty, price_rub, _ in resolved_items:
            conn.execute(
                "INSERT INTO order_items (order_id, product_id, quantity, price_rub) VALUES (?, ?, ?, ?)",
                (order_id, prod_id, qty, price_rub),
            )
        conn.commit()

    return {
        "id": order_id,
        "status": "created",
        "total_rub": total_rub,
        "items": [
            {"product_id": prod_id, "title": title, "quantity": qty, "price_rub": price_rub}
            for prod_id, qty, price_rub, title in resolved_items
        ],
    }


@app.get("/api/orders/my")
def my_orders(authorization: str | None = Header(default=None)):
    user_id = _require_user_id(authorization)
    with get_connection() as conn:
        orders = conn.execute(
            "SELECT id, status, total_rub, created_at FROM orders WHERE user_id = ? ORDER BY id DESC",
            (user_id,),
        ).fetchall()
        order_rows = conn.execute(
            """
            SELECT
                oi.order_id,
                oi.product_id,
                p.title,
                oi.quantity,
                oi.price_rub
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            LEFT JOIN products p ON p.id = oi.product_id
            WHERE o.user_id = ?
            ORDER BY oi.id ASC
            """,
            (user_id,),
        ).fetchall()

    items_by_order: dict[int, list[dict]] = {}
    for row in order_rows:
        items_by_order.setdefault(row["order_id"], []).append(
            {
                "product_id": row["product_id"],
                "title": row["title"] or f"Товар #{row['product_id']}",
                "quantity": row["quantity"],
                "price_rub": row["price_rub"],
            }
        )

    result = []
    for order in orders:
        order_dict = dict(order)
        order_dict["items"] = items_by_order.get(order["id"], [])
        result.append(order_dict)
    return result


@app.post("/api/feedback", status_code=status.HTTP_201_CREATED)
def create_feedback(payload: FeedbackRequest):
    name_norm = payload.name.strip()
    email_norm = payload.email.strip().lower()
    message_norm = payload.message.strip()
    try:
        with get_connection() as conn:
            cur = conn.execute(
                "INSERT INTO feedback (name, email, message) VALUES (?, ?, ?)",
                (name_norm, email_norm, message_norm),
            )
            conn.commit()
            feedback_id = cur.lastrowid
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Не удалось сохранить обращение",
        )
    return {"id": feedback_id, "status": "saved", "message": "Сообщение сохранено"}


# Раздача статики ПР 1–2 тем же сервером (избегает проблем с CORS при открытии по file://)
app.mount("/", StaticFiles(directory=BASE_DIR, html=True), name="static")