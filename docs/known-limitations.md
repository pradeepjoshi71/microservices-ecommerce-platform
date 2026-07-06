# Known Limitations And Future Enhancements

## Current limitations
- PostgreSQL, Redis, and RabbitMQ run in-cluster for demo portability; a real production setup would externalize them.
- The frontend is intentionally thin and focuses on platform integration more than polished customer UX.
- The mock payment service models gateway outcomes but does not integrate with a real PSP.
- Cart storage uses Redis only and does not yet persist abandoned-cart analytics.
- GitOps image promotion is shown structurally, but repository-specific image automation values still need to be wired with your real repo and registry.
- OpenSearch, Unleash, Keycloak, Velero, and Kubecost are included as realistic starter paths and design assets, but they are not all enabled in the default local stack to keep the project affordable for solo demos.
- Kong Gateway's community-edition JWT plugin does not support dynamic JWKS URI resolution in db-less mode. Consequently, the edge-service proxy and backend microservices serve as the authoritative JWT verification layer during the RS256 migration.

## Future enhancements
- Replace demo PostgreSQL with Amazon RDS and add RDS snapshot automation.
- Replace the OpenSearch single-node starter with Amazon OpenSearch Service or a multi-node self-managed cluster.
- Introduce contract tests and queue consumer replay tooling.
- Add a proper admin portal for product and inventory management.
- Wire Argo CD Image Updater or a manifest-promotion workflow to commit version bumps automatically.
- The platform now externalizes runtime secrets through External Secrets Operator, but it still runs PostgreSQL, Redis, and RabbitMQ inside Kubernetes, which makes credential rotation less smooth than managed AWS backends.
