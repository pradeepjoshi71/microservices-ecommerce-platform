# Identity Architecture With Keycloak

## Overview
The platform still supports the lightweight internal JWT path for demos, but it now includes a Keycloak starter architecture for enterprise SSO, federation, and centralized role management.

Starter file:
- `infra/identity/keycloak/realm/microservices-ecommerce-realm.json`

## Recommended production shape
1. Browser authenticates with Keycloak using OIDC Authorization Code Flow with PKCE.
2. Kong or the frontend validates Keycloak-issued tokens.
3. Downstream services trust JWT claims and service-to-service identity remains separate.
4. Admin features map to Keycloak realm or client roles instead of shared admin headers.

## Why it matters
- Moves identity out of individual services and into a dedicated IdP.
- Supports SSO, external identity federation, and stronger role governance.
- Creates a clean migration path from local auth-service tokens to enterprise OIDC.

## Starter usage
Import the realm into a Keycloak environment:

```bash
kc.sh import --file infra/identity/keycloak/realm/microservices-ecommerce-realm.json
```

## Suggested next steps
- Replace `PRODUCT_ADMIN_KEY` with Keycloak role checks.
- Configure Kong OIDC or JWT validation against the Keycloak issuer.
- Add dedicated machine clients for CI and internal service automation only when required.
