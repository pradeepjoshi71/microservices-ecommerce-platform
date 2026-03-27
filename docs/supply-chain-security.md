# Supply Chain Security

## Overview
The image publishing workflow now goes beyond simple push-to-ECR behavior:
- Builds images and pushes immutable tags
- Generates SBOMs with Syft
- Scans pushed images with Grype
- Signs images with Cosign keyless signing

Relevant files:
- `.github/workflows/build-and-push.yml`

## Why it matters
- SBOMs improve auditability and incident response.
- Grype adds image-focused vulnerability gates after the image is assembled.
- Cosign signatures make it possible to verify provenance before deployment.

## Local commands
```bash
syft <ecr-registry>/microservices-ecommerce-platform-dev-product-service:<tag> -o spdx-json
grype <ecr-registry>/microservices-ecommerce-platform-dev-product-service:<tag>
cosign verify <ecr-registry>/microservices-ecommerce-platform-dev-product-service@<digest> --certificate-identity-regexp 'https://github.com/.+'
```

## GitHub Actions flow
1. Build image
2. Push image to ECR
3. Generate SPDX SBOM artifact
4. Scan the pushed digest with Grype
5. Sign the digest with Cosign keyless

This keeps the repo portfolio-feasible while still showing modern container trust controls.
