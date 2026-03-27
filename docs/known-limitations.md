# Known Limitations And Future Enhancements

## Current limitations
- PostgreSQL, Redis, and RabbitMQ run in-cluster for demo portability; a real production setup would externalize them.
- The frontend is intentionally thin and focuses on platform integration more than polished customer UX.
- The mock payment service models gateway outcomes but does not integrate with a real PSP.
- Cart storage uses Redis only and does not yet persist abandoned-cart analytics.
- GitOps image promotion is shown structurally, but repository-specific image automation values still need to be wired with your real repo and registry.

## Future enhancements
- Replace demo PostgreSQL with Amazon RDS and add RDS snapshot automation.
- Add service mesh, mTLS, and fine-grained zero-trust policies.
- Introduce contract tests and queue consumer replay tooling.
- Add a proper admin portal for product and inventory management.
- Wire Argo CD Image Updater or a manifest-promotion workflow to commit version bumps automatically.
- The platform now externalizes runtime secrets through External Secrets Operator, but it still runs PostgreSQL, Redis, and RabbitMQ inside Kubernetes, which makes credential rotation less smooth than managed AWS backends.
