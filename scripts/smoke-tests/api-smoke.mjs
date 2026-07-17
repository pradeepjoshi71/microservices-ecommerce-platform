const API_BASE_URL = process.env.API_BASE_URL || "http://localhost:8000/api/v1";
const adminKey = process.env.PRODUCT_ADMIN_KEY || "portfolio-admin-key";

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  if (response.status === 204) {
    return null;
  }

  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error?.message || `Request failed for ${path}`);
  }

  return payload;
}

const SERVICES = [
  { name: "auth-service", url: "http://localhost:4001/readyz" },
  { name: "product-service", url: "http://localhost:4002/readyz" },
  { name: "cart-service", url: "http://localhost:4003/readyz" },
  { name: "order-service", url: "http://localhost:4004/readyz" },
  { name: "inventory-service", url: "http://localhost:4005/readyz" },
  { name: "payment-service", url: "http://localhost:4006/readyz" },
  { name: "notification-service", url: "http://localhost:4007/readyz" },
  { name: "tenant-service", url: "http://localhost:4008/readyz" },
  { name: "audit-service", url: "http://localhost:4009/readyz" }
];

async function checkServiceReadiness() {
  console.log("Checking readiness status for all services...");
  for (const svc of SERVICES) {
    try {
      const res = await fetch(svc.url);
      const data = await res.json();
      if (!res.ok || (data.status !== "ready" && data.status !== "ok")) {
        throw new Error(`Service ${svc.name} reported status ${data.status}: ${JSON.stringify(data)}`);
      }
      console.log(`[OK] Service ${svc.name} is ready. Status: ${data.status}`);
    } catch (error) {
      console.warn(`[WARNING] Could not verify readiness for ${svc.name} via ${svc.url}: ${error.message}`);
      if (process.env.STRICT_READY_CHECK === "true") {
        throw error;
      }
    }
  }
}

async function main() {
  await checkServiceReadiness();

  const seedProducts = await request("/admin/products/seed", {
    method: "POST",
    headers: {
      "x-admin-key": adminKey
    }
  });

  await request("/admin/inventory/seed", {
    method: "POST",
    headers: {
      "x-admin-key": adminKey
    },
    body: JSON.stringify({
      items: seedProducts.products.map((product, index) => ({
        productId: product.id,
        sku: product.sku,
        availableQuantity: 25 - index,
        reorderThreshold: 4
      }))
    })
  });

  const uniqueId = Date.now();
  const signup = await request("/auth/signup", {
    method: "POST",
    body: JSON.stringify({
      email: `portfolio-user-${uniqueId}@example.com`,
      password: "portfolio123",
      fullName: "Portfolio User"
    })
  });

  const token = signup.token;
  const products = await request("/products");
  const firstProduct = products.products[0];

  await request("/cart/items", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      productId: firstProduct.id,
      quantity: 1
    })
  });

  const order = await request("/orders", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      paymentMethod: "upi"
    })
  });

  const notificationFeed = await request("/notifications/recent");

  console.log(
    JSON.stringify(
      {
        apiBaseUrl: API_BASE_URL,
        userId: signup.user.id,
        orderId: order.order.id,
        paymentStatus: order.order.paymentStatus,
        notificationEventsObserved: notificationFeed.notifications.length
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
