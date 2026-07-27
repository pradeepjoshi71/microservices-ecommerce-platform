export function requireRoles(roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({
        error: { message: "Authentication required" }
      });
      return;
    }

    if (!allowed.includes(req.user.role)) {
      res.status(403).json({
        error: { message: `Role ${req.user.role} is not authorized for this operation. Required: ${allowed.join(", ")}` }
      });
      return;
    }

    next();
  };
}
