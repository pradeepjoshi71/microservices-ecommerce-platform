"use client";

import { useEffect, useState } from "react";
import { API_BASE_URL, apiFetch } from "../lib/api.js";

const defaultSignup = {
  email: "",
  password: "",
  fullName: ""
};

export default function HomePage() {
  const [products, setProducts] = useState([]);
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [cart, setCart] = useState({ items: [], totalAmount: 0, itemCount: 0 });
  const [orders, setOrders] = useState([]);
  const [signupForm, setSignupForm] = useState(defaultSignup);
  const [paymentMethod, setPaymentMethod] = useState("upi");
  const [status, setStatus] = useState("Loading product catalog...");
  const [error, setError] = useState("");

  async function loadProducts() {
    const response = await apiFetch("/products");
    setProducts(response.products);
  }

  async function loadCart(activeToken) {
    const response = await apiFetch("/cart", { token: activeToken });
    setCart(response.cart);
  }

  async function loadOrders(activeToken) {
    const response = await apiFetch("/orders", { token: activeToken });
    setOrders(response.orders);
  }

  useEffect(() => {
    const storedToken = window.localStorage.getItem("msep.token");
    const storedUser = window.localStorage.getItem("msep.user");

    loadProducts()
      .then(() => setStatus("Platform ready. Seed demo data if this is a fresh environment."))
      .catch((loadError) => setError(loadError.message));

    if (storedToken && storedUser) {
      const parsedUser = JSON.parse(storedUser);
      setToken(storedToken);
      setUser(parsedUser);
      loadCart(storedToken).catch(() => undefined);
      loadOrders(storedToken).catch(() => undefined);
    }
  }, []);

  async function handleSignup(event) {
    event.preventDefault();
    setError("");
    setStatus("Creating account and provisioning access token...");

    try {
      const response = await apiFetch("/auth/signup", {
        method: "POST",
        body: JSON.stringify(signupForm)
      });

      setToken(response.token);
      setUser(response.user);
      window.localStorage.setItem("msep.token", response.token);
      window.localStorage.setItem("msep.user", JSON.stringify(response.user));
      setSignupForm(defaultSignup);
      await loadCart(response.token);
      await loadOrders(response.token);
      setStatus(`Signed in as ${response.user.fullName}`);
    } catch (signupError) {
      setError(signupError.message);
    }
  }

  async function handleAddToCart(productId) {
    if (!token) {
      setError("Create an account or log in before adding items to cart.");
      return;
    }

    try {
      const response = await apiFetch("/cart/items", {
        method: "POST",
        token,
        body: JSON.stringify({
          productId,
          quantity: 1
        })
      });

      setCart(response.cart);
      setStatus("Cart updated.");
    } catch (cartError) {
      setError(cartError.message);
    }
  }

  async function handleRemoveFromCart(productId) {
    try {
      const response = await apiFetch(`/cart/items/${productId}`, {
        method: "DELETE",
        token
      });

      setCart(response.cart);
      setStatus("Item removed from cart.");
    } catch (removeError) {
      setError(removeError.message);
    }
  }

  async function handleCheckout() {
    try {
      const response = await apiFetch("/orders", {
        method: "POST",
        token,
        body: JSON.stringify({
          paymentMethod
        })
      });

      setStatus(`Order ${response.order.id} created with payment status ${response.order.paymentStatus}.`);
      await loadCart(token);
      await loadOrders(token);
    } catch (checkoutError) {
      setError(checkoutError.message);
    }
  }

  async function handleSeedDemoData() {
    setError("");
    setStatus("Seeding product catalog and inventory...");

    try {
      const seedResponse = await fetch(`${API_BASE_URL}/admin/products/seed`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-key": "portfolio-admin-key"
        }
      });
      const productSeed = await seedResponse.json();

      if (!seedResponse.ok) {
        throw new Error(productSeed.error?.message || "Unable to seed products");
      }

      const inventoryResponse = await fetch(`${API_BASE_URL}/admin/inventory/seed`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-key": "portfolio-admin-key"
        },
        body: JSON.stringify({
          items: productSeed.products.map((product, index) => ({
            productId: product.id,
            sku: product.sku,
            availableQuantity: 40 - index * 5,
            reorderThreshold: 5
          }))
        })
      });

      const inventorySeed = await inventoryResponse.json();

      if (!inventoryResponse.ok) {
        throw new Error(inventorySeed.error?.message || "Unable to seed inventory");
      }

      await loadProducts();
      setStatus("Demo data seeded successfully.");
    } catch (seedError) {
      setError(seedError.message);
    }
  }

  return (
    <main className="shell">
      <section className="hero">
        <span className="pill">Enterprise portfolio demo</span>
        <h1>microservices-ecommerce-platform</h1>
        <p>
          A production-representative e-commerce migration blueprint with a frontend,
          edge routing, Node.js microservices, PostgreSQL, Redis, RabbitMQ, and a
          Kubernetes-first DevOps workflow.
        </p>
      </section>

      <section className="grid">
        <div className="panel">
          <div className="inline" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h2>Catalog</h2>
              <p className="status">API base: {API_BASE_URL}</p>
            </div>
            <button className="button secondary" onClick={handleSeedDemoData}>
              Seed demo data
            </button>
          </div>
          <div className="catalog">
            {products.map((product) => (
              <article className="product-card" key={product.id}>
                <img alt={product.name} src={product.imageUrl} />
                <div className="product-body">
                  <span className="pill">{product.category}</span>
                  <h3>{product.name}</h3>
                  <p>{product.description}</p>
                  <div className="inline" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <span className="price">Rs. {product.price.toLocaleString("en-IN")}</span>
                    <button className="button" onClick={() => handleAddToCart(product.id)}>
                      Add to cart
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>

        <div className="stack">
          <section className="panel">
            <h2>{user ? `Welcome, ${user.fullName}` : "Customer access"}</h2>
            {user ? (
              <div className="stack">
                <p className="status success">Signed in as {user.email}.</p>
                <button
                  className="button secondary"
                  onClick={() => {
                    window.localStorage.removeItem("msep.token");
                    window.localStorage.removeItem("msep.user");
                    setToken("");
                    setUser(null);
                    setCart({ items: [], totalAmount: 0, itemCount: 0 });
                    setOrders([]);
                    setStatus("Logged out.");
                  }}
                >
                  Log out
                </button>
              </div>
            ) : (
              <form className="form" onSubmit={handleSignup}>
                <input
                  placeholder="Full name"
                  value={signupForm.fullName}
                  onChange={(event) =>
                    setSignupForm((current) => ({ ...current, fullName: event.target.value }))
                  }
                />
                <input
                  placeholder="Email"
                  type="email"
                  value={signupForm.email}
                  onChange={(event) =>
                    setSignupForm((current) => ({ ...current, email: event.target.value }))
                  }
                />
                <input
                  placeholder="Password"
                  type="password"
                  value={signupForm.password}
                  onChange={(event) =>
                    setSignupForm((current) => ({ ...current, password: event.target.value }))
                  }
                />
                <button className="button" type="submit">
                  Sign up and start shopping
                </button>
              </form>
            )}
          </section>

          <section className="panel">
            <h2>Cart</h2>
            <p className="status">
              {cart.itemCount} item(s) • Rs. {Number(cart.totalAmount || 0).toLocaleString("en-IN")}
            </p>
            <div className="stack">
              {cart.items?.length ? (
                cart.items.map((item) => (
                  <div className="cart-item" key={item.productId}>
                    <strong>{item.name}</strong>
                    <p className="status">
                      {item.quantity} x Rs. {item.unitPrice.toLocaleString("en-IN")} • {item.sku}
                    </p>
                    <button
                      className="button danger"
                      onClick={() => handleRemoveFromCart(item.productId)}
                    >
                      Remove
                    </button>
                  </div>
                ))
              ) : (
                <p className="status">Your cart is empty.</p>
              )}
            </div>
            <div className="form" style={{ marginTop: 16 }}>
              <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
                <option value="netbanking">Netbanking</option>
              </select>
              <button className="button" disabled={!cart.items?.length} onClick={handleCheckout}>
                Place order
              </button>
            </div>
          </section>
        </div>

        <section className="panel">
          <h2>Orders</h2>
          <div className="stack">
            {orders.length ? (
              orders.map((order) => (
                <article className="order-item" key={order.id}>
                  <div className="inline" style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <strong>{order.id.slice(0, 8)}</strong>
                    <span className="pill">{order.paymentStatus}</span>
                  </div>
                  <p className="status">
                    {order.status} • Rs. {order.totalAmount.toLocaleString("en-IN")} • {order.items.length} item(s)
                  </p>
                </article>
              ))
            ) : (
              <p className="status">No orders yet.</p>
            )}
          </div>
          <div style={{ marginTop: 20 }}>
            <h3>Platform status</h3>
            <p className={error ? "status error" : "status success"}>{error || status}</p>
          </div>
        </section>
      </section>
    </main>
  );
}
