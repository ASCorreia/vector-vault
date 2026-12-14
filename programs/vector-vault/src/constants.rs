use anchor_lang::prelude::*;

/// The Vector program. It is the only program that can sign as a Vector PDA.
///
/// Blueshift has not deployed Vector (0.2.0-rc.1), so this and the verifier
/// below are this repo's own deployments, not the canonical addresses. The
/// scripts read both addresses from these lines.
pub const VECTOR_PROGRAM_ID: Pubkey = pubkey!("Adohrbe451wYmLKFWYjwZEoWwHrS8jqMkEk9tUJj2Zt3");

/// Vector's ML-DSA-44 (FIPS 204) verifier.
///
/// The vault trusts this program, and whoever can upgrade it, to accept only
/// valid signatures: a verifier that accepted a bad one would give the vault
/// away.
pub const MLDSA44_VERIFIER_ID: Pubkey = pubkey!("KmknXjnHQLqvjj95G3EFsibyo1mjMfyaX5zDvcd19gz");

/// A vault is the PDA `[VAULT_SEED, authority]`.
pub const VAULT_SEED: &[u8] = b"vault";
