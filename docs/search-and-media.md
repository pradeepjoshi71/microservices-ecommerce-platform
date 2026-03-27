# Search And Media

## OpenSearch-backed product search
The product catalog now supports an optional OpenSearch search path while keeping the original PostgreSQL `ILIKE` fallback. The runtime switch is controlled by:
- `SEARCH_BACKEND`
- `OPENSEARCH_URL`
- `OPENSEARCH_INDEX`
- `FEATURE_PRODUCT_SEARCH_V2`

Relevant files:
- `services/product-service/src/search.js`
- `services/product-service/src/server.js`
- `infra/addons/opensearch/opensearch.yaml`

The service bootstraps the index on startup, replays active products into the index, and falls back to PostgreSQL if OpenSearch is disabled or unavailable.

### Local search profile
```bash
docker compose --profile search up -d opensearch
SEARCH_BACKEND=opensearch FEATURE_PRODUCT_SEARCH_V2=true docker compose up -d product-service
```

### Kubernetes search add-on
```bash
kubectl apply -k infra/addons/opensearch
kubectl rollout restart deploy/product-service -n microservices-ecommerce
```

## S3 plus CloudFront product media design
The product service now accepts `mediaKey` in admin seed and create flows. When `MEDIA_CDN_BASE_URL` is configured, it composes the public image URL from the CloudFront distribution URL instead of requiring a full external image URL.

Terraform media delivery files:
- `infra/terraform/modules/media_delivery/*`
- `infra/terraform/main.tf`
- `infra/terraform/outputs.tf`

### Production flow
1. Admin uploads media with a pre-signed S3 URL or internal media service.
2. Object lands in the product-media bucket.
3. CloudFront serves the asset via Origin Access Control.
4. `mediaKey` is stored or sent with the product payload.
5. `product-service` resolves `imageUrl` from `MEDIA_CDN_BASE_URL` and `mediaKey`.

### Why it matters
- Separates binary media from relational catalog data.
- Adds CDN caching and edge delivery for image-heavy catalog pages.
- Creates a realistic path toward secure admin uploads and lifecycle-managed assets.
