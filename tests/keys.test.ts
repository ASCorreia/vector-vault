/** Key derivation, and the addresses the source repeats. Needs no validator. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {describe, test} from 'node:test';

import {PROGRAM_ID} from '@blueshift-gg/vector';
import {Keypair} from '@solana/web3.js';
import {ML_DSA_44} from '@solana/web3.js-signature-schemes';

import {
  MLDSA44_VERIFIER_ID,
  VAULT_PROGRAM_ID,
  createMlDsa44Signer,
  deriveMlDsa44KeyPair,
  deriveMlDsa44KeyPairFromKeypair,
  deriveMlDsa44Seed,
} from '../client/index.js';
import {ED25519_VERIFIER_ID} from './support.js';

const ED25519_SEED = new Uint8Array(32).fill(7);

describe('ML-DSA-44 key derivation', () => {
  test('is deterministic', async () => {
    const first = await deriveMlDsa44KeyPair(ED25519_SEED);
    const second = await deriveMlDsa44KeyPair(ED25519_SEED);
    assert.deepEqual(first.publicKey, second.publicKey);
    assert.deepEqual(first.secretKey, second.secretKey);
  });

  test('yields an ML-DSA-44 key pair', async () => {
    const {publicKey, secretKey} = await deriveMlDsa44KeyPair(ED25519_SEED);
    assert.equal(publicKey.length, 1312);
    assert.equal(secretKey.length, 2560);
  });

  test('differs for another Ed25519 seed, and from the seed itself', () => {
    const other = new Uint8Array(32).fill(8);
    assert.notDeepEqual(
      deriveMlDsa44Seed(ED25519_SEED),
      deriveMlDsa44Seed(other),
    );
    assert.notDeepEqual(deriveMlDsa44Seed(ED25519_SEED), ED25519_SEED);
  });

  test('takes the seed half of a web3.js Keypair', async () => {
    const keypair = await Keypair.fromSeed(ED25519_SEED);
    const fromKeypair = await deriveMlDsa44KeyPairFromKeypair(keypair);
    const fromSeed = await deriveMlDsa44KeyPair(ED25519_SEED);
    assert.deepEqual(fromKeypair.publicKey, fromSeed.publicKey);
  });

  test('rejects a seed that is not 32 bytes', () => {
    assert.throws(() => deriveMlDsa44Seed(new Uint8Array(64)), /32 bytes/);
  });

  test('gives one Vector account per key', async () => {
    const first = createMlDsa44Signer(await deriveMlDsa44KeyPair(ED25519_SEED));
    const again = createMlDsa44Signer(await deriveMlDsa44KeyPair(ED25519_SEED));
    const other = createMlDsa44Signer(
      await ML_DSA_44.generateKeyPair(new Uint8Array(32).fill(9)),
    );
    assert.ok(first.address.equals(again.address));
    assert.ok(!first.address.equals(other.address));
  });
});

// The program addresses are written in the vault program, and again in the
// client and in the vendored SDK. A client that disagreed with the program
// would derive accounts the program refuses.
describe('program addresses', () => {
  const declared = async (file: string, pattern: RegExp) => {
    const source = await readFile(
      new URL(`../programs/vector-vault/src/${file}`, import.meta.url),
      'utf8',
    );
    return pattern.exec(source)?.[1];
  };

  test('the vault', async () => {
    assert.equal(
      await declared('lib.rs', /^declare_id!\("(\w+)"\)/m),
      VAULT_PROGRAM_ID.toBase58(),
    );
  });

  test('Vector, as the vendored SDK is built for it', async () => {
    assert.equal(
      await declared(
        'constants.rs',
        /VECTOR_PROGRAM_ID: Pubkey = pubkey!\("(\w+)"\)/,
      ),
      PROGRAM_ID.toBase58(),
    );
  });

  test('the ML-DSA-44 verifier', async () => {
    assert.equal(
      await declared(
        'constants.rs',
        /MLDSA44_VERIFIER_ID: Pubkey = pubkey!\("(\w+)"\)/,
      ),
      MLDSA44_VERIFIER_ID.toBase58(),
    );
  });

  // The IDL of each program, as it is published on devnet.
  test('the IDLs', async () => {
    const idl = async (name: string) =>
      JSON.parse(
        await readFile(new URL(`../idl/${name}.json`, import.meta.url), 'utf8'),
      );
    assert.equal(
      (await idl('vector_vault')).address,
      VAULT_PROGRAM_ID.toBase58(),
    );
    assert.equal(
      (await idl('vector')).program.publicKey,
      PROGRAM_ID.toBase58(),
    );
    assert.equal(
      (await idl('vector_mldsa44')).program.publicKey,
      MLDSA44_VERIFIER_ID.toBase58(),
    );
    assert.equal(
      (await idl('vector_ed25519')).program.publicKey,
      ED25519_VERIFIER_ID.toBase58(),
    );
  });
});
