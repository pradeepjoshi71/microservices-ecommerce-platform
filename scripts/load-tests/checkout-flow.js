import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  stages: [
    { duration: "30s", target: 5 },
    { duration: "1m", target: 20 },
    { duration: "30s", target: 0 }
  ],
  thresholds: {
    http_req_failed: ["rate<0.05"],
    http_req_duration: ["p(95)<1200"]
  }
};

const baseUrl = __ENV.API_BASE_URL || "http://localhost:8000/api/v1";
const adminKey = __ENV.PRODUCT_ADMIN_KEY || "portfolio-admin-key";

export function setup() {
  const seedResponse = http.post(`${baseUrl}/admin/products/seed`, null, {
    headers: {
      "x-admin-key": adminKey
    }
  });

  check(seedResponse, {
    "seed products status is 200": (response) => response.status === 200
  });

  const products = seedResponse.json().products;

  const inventoryResponse = http.post(
    `${baseUrl}/admin/inventory/seed`,
    JSON.stringify({
      items: products.map((product, index) => ({
        productId: product.id,
        sku: product.sku,
        availableQuantity: 50 - index,
        reorderThreshold: 5
      }))
    }),
    {
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": adminKey
      }
    }
  );

  check(inventoryResponse, {
    "seed inventory status is 200": (response) => response.status === 200
  });

  return { productId: products[0].id };
}

export default function (data) {
  const signupPayload = {
    email: `k6-${__VU}-${__ITER}@example.com`,
    password: "portfolio123",
    fullName: `k6 user ${__VU}`
  };

  const signupResponse = http.post(
    `${baseUrl}/auth/signup`,
    JSON.stringify(signupPayload),
    {
      headers: {
        "Content-Type": "application/json"
      }
    }
  );

  check(signupResponse, {
    "signup status is 201": (response) => response.status === 201
  });

  const token = signupResponse.json().token;
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`
  };

  const catalogResponse = http.get(`${baseUrl}/products`);
  check(catalogResponse, {
    "catalog status is 200": (response) => response.status === 200
  });

  const cartResponse = http.post(
    `${baseUrl}/cart/items`,
    JSON.stringify({
      productId: data.productId,
      quantity: 1
    }),
    { headers: authHeaders }
  );

  check(cartResponse, {
    "add to cart status is 201": (response) => response.status === 201
  });

  const orderResponse = http.post(
    `${baseUrl}/orders`,
    JSON.stringify({
      paymentMethod: "upi"
    }),
    { headers: authHeaders }
  );

  check(orderResponse, {
    "place order status is 201 or 402": (response) =>
      response.status === 201 || response.status === 402
  });

  sleep(1);
}
