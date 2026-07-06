# ADR-001: JWT Signing Migration (HS256 to RS256)

* **Status**: Proposed
* **Date**: 2026-07-06
* **Deciders**: Architecture Team, DevOps Team, Security Audit Lead

## Context

Currently, the `auth-service` uses a symmetric HS256 (HMAC with SHA-256) algorithm to sign JSON Web Tokens (JWTs). This symmetric approach requires both the token signer (`auth-service`) and any token verifiers (such as the API Gateways and downstream microservices) to share the exact same secret key (`JWT_SECRET`).

This symmetric mechanism presents several key challenges in an enterprise microservices architecture:
1. **Security Vulnerability**: Any compromise of the shared secret key in a downstream verifier or gateway would allow an attacker to sign and forge valid tokens for any user.
2. **Key Rotation Complexity**: Rotating a shared symmetric key requires a synchronized, system-wide configuration update to prevent validation failures.
3. **Lack of Cryptographic Non-Repudiation**: The signer and verifier have identical capabilities; thus, it is impossible to cryptographically prove that only the `auth-service` generated a specific token.

## Decision

We will migrate the JWT signing and verification mechanism from **HS256 to RS256** (RSA Signature with SHA-256), which is an asymmetric cryptographic algorithm. 

The migration will be completed in phases:
* **Phase 1 (This Milestone)**: Introduce key pair generation scripts and templates to produce 4096-bit RSA keys and safely ignore them from version control.
* **Phase 2**: Update `auth-service` to load the private key for signing, and update the API Gateways / downstream services to load the public key for validation.
* **Phase 3**: Implement a JWKS (JSON Web Key Set) endpoint in `auth-service` for dynamic public key distribution, replacing static file mounts.

## Consequences

* **Improved Security**: The private key is held strictly by `auth-service`. Verifiers only require the public key, ensuring that a compromise of a verifier does not allow token forgery.
* **Asymmetric Key Performance**: RSA cryptographic signatures require more CPU cycles than HMAC. However, at our expected scale, this impact is negligible compared to the network and database latency.
* **Key Lifecycle Management**: We must manage key storage and distribution securely. Keys will initially be injected using Kubernetes Secrets, with a future migration to HashiCorp Vault.
