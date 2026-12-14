/**
 * The ML-DSA-44 key of a vault, derived from an Ed25519 seed.
 *
 * ML-DSA-44 key generation is deterministic from a 32-byte seed (FIPS 204,
 * Algorithm 1), and an Ed25519 private key is a 32-byte seed too. The Ed25519
 * seed goes through HKDF with a label of this application, and the output is
 * the ML-DSA-44 seed: one backup recovers both keys.
 *
 * Derive from the *seed*, never from the Ed25519 public key or signing
 * scalar. A quantum attacker who breaks the Ed25519 public key recovers the
 * scalar, which is a hash of the seed, not the seed itself, so a key derived
 * from the seed stays out of reach.
 *
 * Nothing on chain can check this derivation. To the chain the two keys are
 * unrelated: the vault only ever sees the ML-DSA-44 key.
 */
import {hkdf} from '@noble/hashes/hkdf';
import {sha512} from '@noble/hashes/sha2';
import type {Keypair} from '@solana/web3.js';
import {
  ML_DSA_44,
  type SignatureSchemeKeyPair,
} from '@solana/web3.js-signature-schemes';

/** Domain separation: changing this label derives an unrelated key. */
export const DERIVATION_LABEL = 'vector-vault/ml-dsa-44/v1';

const ED25519_SEED_LENGTH = 32;

/** The 32-byte ML-DSA-44 seed for a 32-byte Ed25519 seed. */
export function deriveMlDsa44Seed(ed25519Seed: Uint8Array): Uint8Array {
  if (ed25519Seed.length !== ED25519_SEED_LENGTH) {
    throw new Error(
      `An Ed25519 seed is ${ED25519_SEED_LENGTH} bytes, got ${ed25519Seed.length}`,
    );
  }
  return hkdf(
    sha512,
    ed25519Seed,
    undefined,
    DERIVATION_LABEL,
    ML_DSA_44.seedLength,
  );
}

/** The ML-DSA-44 key pair for a 32-byte Ed25519 seed. */
export async function deriveMlDsa44KeyPair(
  ed25519Seed: Uint8Array,
): Promise<SignatureSchemeKeyPair> {
  return await ML_DSA_44.generateKeyPair(deriveMlDsa44Seed(ed25519Seed));
}

/**
 * The ML-DSA-44 key pair for a web3.js `Keypair`, whose 64-byte secret key is
 * the seed followed by the public key.
 */
export async function deriveMlDsa44KeyPairFromKeypair(
  keypair: Keypair,
): Promise<SignatureSchemeKeyPair> {
  return await deriveMlDsa44KeyPair(
    keypair.secretKey.slice(0, ED25519_SEED_LENGTH),
  );
}
