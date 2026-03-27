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

async function main() {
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
