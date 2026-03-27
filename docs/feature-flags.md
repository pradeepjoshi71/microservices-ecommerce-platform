# Feature Flags

## Overview
The repo now includes a starter integration for Unleash-compatible feature flags. The current first-class flag is:
- `product-search-v2`

Relevant files:
- `packages/shared/src/featureFlags.js`
- `services/product-service/src/config.js`
- `services/product-service/src/server.js`

## Runtime behavior
- If `UNLEASH_URL` is configured, the product service evaluates `product-search-v2` through Unleash.
- If Unleash is unavailable or not configured, the service falls back to `FEATURE_PRODUCT_SEARCH_V2`.
- The flag currently gates the OpenSearch search path, which makes it easy to canary search relevance changes without switching every request at once.

## Suggested Unleash configuration
- Project: `commerce-platform`
- Environment: `dev`, `staging`, `prod`
- Flag: `product-search-v2`
- Initial rollout: enable for internal admin traffic or a small user segment first

## Validation
```bash
curl "http://localhost:8000/api/v1/products?search=iphone"
```

Expected result:
- When the flag is enabled and `SEARCH_BACKEND=opensearch`, the response body reports `"source":"opensearch"`.
- Otherwise it reports `"source":"postgres"`.
