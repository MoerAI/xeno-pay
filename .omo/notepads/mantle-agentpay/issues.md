# Issues — mantle-agentpay

## [2026-06-12] Known Gotchas
- Foundry: use --legacy for Mantle Sepolia deploys; if simulation fails add --skip-simulation
- Foundry issue #8509 (intrinsic gas too low) fixed in recent versions — run foundryup first
- Mantle Sepolia RPC is rate-limited — use fallback transports in viem
- Faucet requires manual captcha — deployer wallet must be pre-funded (PRECONDITION, not acceptance criterion)
- Stripe Issuing: Korea not supported; test cards can't pay external merchants
- lifecycle_controls[cancel_after][payment_count]=1 is the correct single-use param (NOT spending_controls)
- Stripe API version: 2026-03-25.dahlia
- capabilityToken shown ONCE at mandate creation — never stored, never logged, never returned again
- MCOPY opcode (0x5e) not supported on older Mantle — use evm_version=paris to avoid
