export function tenantContextMiddleware(req, res, next) {
  // Resolve tenant_id from headers (x-tenant-id) or query param (tenant_id) or user JWT token payload (tenant_id)
  const tenantId =
    req.headers["x-tenant-id"] ||
    req.query.tenant_id ||
    req.user?.tenant_id ||
    req.user?.tenantId;

  if (tenantId) {
    req.tenantId = tenantId;
  }

  next();
}

export function requireTenant(req, res, next) {
  if (!req.tenantId) {
    res.status(400).json({
      error: { message: "Tenant context (tenant_id or x-tenant-id) is required" }
    });
    return;
  }
  next();
}
