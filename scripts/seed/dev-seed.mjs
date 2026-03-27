const API_BASE_URL = process.env.API_BASE_URL || "http://localhost:8000/api/v1";
const adminKey = process.env.PRODUCT_ADMIN_KEY || "portfolio-admin-key";

async function main() {
  const productResponse = await fetch(`${API_BASE_URL}/admin/products/seed`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": adminKey
    }
  });

  const productPayload = await productResponse.json();

  if (!productResponse.ok) {
    throw new Error(productPayload.error?.message || "Unable to seed products");
  }

  const inventoryResponse = await fetch(`${API_BASE_URL}/admin/inventory/seed`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": adminKey
    },
    body: JSON.stringify({
      items: productPayload.products.map((product, index) => ({
        productId: product.id,
        sku: product.sku,
        availableQuantity: 50 - index * 5,
        reorderThreshold: 5
      }))
    })
  });

  const inventoryPayload = await inventoryResponse.json();

  if (!inventoryResponse.ok) {
    throw new Error(inventoryPayload.error?.message || "Unable to seed inventory");
  }

  console.log(
    JSON.stringify(
      {
        seededProducts: productPayload.products.length,
        seededInventory: inventoryPayload.items.length,
        apiBaseUrl: API_BASE_URL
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
