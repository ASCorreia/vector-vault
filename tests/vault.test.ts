/**
 * The whole flow: register the key, create the vault, deposit, withdraw, and
 * everything that must be refused.
 *
 * Runs against a local validator (`npm run validator`) by default, or
 * against the cluster at RPC_URL, paid for by the keypair file at PAYER
 * (`npm run test:devnet`). A run costs its payer about 0.36 SOL, nearly all
 * of it the rent of the two ML-DSA-44 Vector accounts it registers.
 */
import assert from 'node:assert/strict';
import {after, before, describe, test} from 'node:test';

import {
  PROGRAM_ID as VECTOR_PROGRAM_ID,
  VECTOR_HEADER_LEN,
  type VectorSigner,
  atAddress,
  execute,
  fetchVectorAccount,
  initialize,
  migrate,
  prepare,
  signed,
  vectorSigner,
} from '@blueshift-gg/vector';
import {MLDSA44_IDENTITY_LEN} from '@blueshift-gg/vector/mldsa44';
import {
  type Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  type PublicKey,
  type TransactionInstruction,
} from '@solana/web3.js';
import {ED25519, ML_DSA_44} from '@solana/web3.js-signature-schemes';

import {
  DEFAULT_VALIDITY_SLOTS,
  MLDSA44_VERIFIER_ID,
  VectorVaultClient,
  createInitializeInstruction,
  createWithdrawInstruction,
  fetchNonce,
  findVaultAddress,
  sendV1Transaction,
} from '../client/index.js';
import {
  ED25519_VERIFIER_ID,
  connect,
  disconnect,
  fund,
  loadPayer,
} from './support.js';

// Small enough to run against devnet, where the payer's SOL is scarce. A
// withdrawal still leaves its destination, a new account, rent exempt.
const DEPOSIT = BigInt(LAMPORTS_PER_SOL) / 50n;
const WITHDRAWAL = BigInt(LAMPORTS_PER_SOL) / 500n;

/** Everything a failed transaction says: its message and its program logs. */
function failureText(error: unknown): string {
  const logs = (error as {logs?: string[]}).logs ?? [];
  return [String((error as Error)?.message ?? error), ...logs].join('\n');
}

async function assertFails(
  transaction: Promise<unknown>,
  expected: RegExp,
): Promise<void> {
  await assert.rejects(transaction, error => {
    assert.match(failureText(error), expected);
    return true;
  });
}

/** What the logs say when `program` fails an instruction for `reason`. */
const refusedBy = (program: PublicKey, reason: string) =>
  new RegExp(`Program ${program.toBase58()} failed: ${reason}`);

// The message is not the transaction's at the account's nonce, or no
// `Verify` of it came first: Vector's `Advance` reports both this way.
const NOT_SIGNED = 'missing required signature';

/** A Vector signer of a new Ed25519 key, for this repo's Ed25519 verifier. */
async function createEd25519Signer(): Promise<VectorSigner> {
  const {publicKey, secretKey} = await ED25519.generateKeyPair();
  return vectorSigner({
    verifier: ED25519_VERIFIER_ID,
    identity: publicKey,
    sign: message => ED25519.sign(signed(message), secretKey),
  });
}

describe('vector-vault', () => {
  let connection: Connection;
  /** Pays every fee. Has no authority over the vault. */
  let payer: Keypair;
  let client: VectorVaultClient;

  const balance = async (address: PublicKey) =>
    BigInt(await connection.getBalance(address));

  const newAddress = async () => (await Keypair.generate()).publicKey;

  /** Where a signature of `signer` over its current nonce stands. */
  const now = async (signer: VectorSigner) => {
    const [{nonce}, slot] = await Promise.all([
      fetchVectorAccount(connection, signer.address),
      connection.getSlot('confirmed'),
    ]);
    return {nonce, validUntil: BigInt(slot) + DEFAULT_VALIDITY_SLOTS};
  };

  /**
   * `[Verify, Advance, Passthrough]` as the client's key signs them, and the
   * same three for `forged`, which the key never saw: its `Verify` carries
   * no signature. A relayer can only ever mix the two.
   */
  const signedAndForged = async (
    signedInstructions: TransactionInstruction[],
    forged: TransactionInstruction[],
  ) => {
    const {nonce, validUntil} = await now(client.signer);
    const params = {
      signers: [{signer: client.signer, nonce}],
      feePayer: payer.publicKey,
      validUntil,
    };
    const signed = await execute({...params, instructions: signedInstructions});
    const unsigned = prepare({...params, instructions: forged}).finish([
      new Uint8Array(ML_DSA_44.signatureLength),
    ]);
    return {signed: signed.instructions, forged: unsigned};
  };

  before(async () => {
    connection = await connect();
    payer = await loadPayer(connection);

    // A fresh Ed25519 seed for every run, so the tests can run again
    // against the same cluster.
    const ed25519Seed = crypto.getRandomValues(new Uint8Array(32));
    client = await VectorVaultClient.fromEd25519Seed(connection, ed25519Seed);
  });

  after(() => disconnect(connection));

  test('registers the ML-DSA-44 key with Vector', async () => {
    await client.register(payer);

    const info = await connection.getAccountInfo(client.vector);
    assert.equal(info?.data.length, VECTOR_HEADER_LEN + MLDSA44_IDENTITY_LEN);
    const account = await fetchVectorAccount(connection, client.vector);
    assert.ok(account.verifier.equals(MLDSA44_VERIFIER_ID));
  });

  test('cannot create the vault without the ML-DSA-44 signature', async () => {
    const initialize = createInitializeInstruction({
      payer: payer.publicKey,
      authority: client.vector,
      vault: client.vault,
    });
    // Sent on its own, nothing can sign for the Vector account.
    initialize.keys[1]!.isSigner = false;

    await assertFails(
      sendV1Transaction(connection, [initialize], [payer]),
      /AccountNotSigner/,
    );
    assert.equal(await client.fetchVault(), null);
  });

  test('creates the vault, signed by the ML-DSA-44 key', async () => {
    const nonce = await fetchNonce(connection, client.signer);

    await client.initializeVault(payer);

    const vault = await client.fetchVault();
    assert.ok(vault);
    assert.ok(vault.authority.equals(client.vector));
    // The signature moved the Vector account's nonce.
    assert.notDeepEqual(await fetchNonce(connection, client.signer), nonce);
  });

  test('takes a deposit from anyone', async () => {
    const before = await balance(client.vault);
    await client.deposit(payer, DEPOSIT);
    assert.equal(await balance(client.vault), before + DEPOSIT);
  });

  test('withdraws, signed by the ML-DSA-44 key', async () => {
    const destination = await newAddress();
    const before = await balance(client.vault);

    await client.withdraw(payer, destination, WITHDRAWAL);

    assert.equal(await balance(client.vault), before - WITHDRAWAL);
    assert.equal(await balance(destination), WITHDRAWAL);
  });

  test('cannot withdraw without the ML-DSA-44 signature', async () => {
    const destination = await newAddress();
    const withdraw = createWithdrawInstruction(
      {authority: client.vector, vault: client.vault, destination},
      WITHDRAWAL,
    );
    withdraw.keys[0]!.isSigner = false;

    await assertFails(
      sendV1Transaction(connection, [withdraw], [payer]),
      /AccountNotSigner/,
    );
    assert.equal(await balance(destination), 0n);
  });

  test('cannot run a Passthrough without an Advance', async () => {
    const destination = await newAddress();
    const withdraw = client.withdrawInstruction(destination, WITHDRAWAL);
    const {signed} = await signedAndForged([withdraw], [withdraw]);
    const [, , passthrough] = signed;

    // Vector's NotAdvanced.
    await assertFails(
      sendV1Transaction(connection, [passthrough!], [payer]),
      refusedBy(VECTOR_PROGRAM_ID, 'custom program error: 0x1\\b'),
    );
    assert.equal(await balance(destination), 0n);
  });

  test('cannot run an Advance without a Verify', async () => {
    const destination = await newAddress();
    const withdraw = client.withdrawInstruction(destination, WITHDRAWAL);
    const {signed} = await signedAndForged([withdraw], [withdraw]);
    const [, advance, passthrough] = signed;

    await assertFails(
      sendV1Transaction(connection, [advance!, passthrough!], [payer]),
      refusedBy(VECTOR_PROGRAM_ID, NOT_SIGNED),
    );
    assert.equal(await balance(destination), 0n);
  });

  test('cannot withdraw with a signature the key did not make', async () => {
    const destination = await newAddress();
    const withdraw = client.withdrawInstruction(destination, WITHDRAWAL);
    const {forged} = await signedAndForged([withdraw], [withdraw]);

    // The verifier refuses it: nothing after its `Verify` runs.
    await assertFails(
      sendV1Transaction(connection, forged, [payer]),
      refusedBy(MLDSA44_VERIFIER_ID, NOT_SIGNED),
    );
    assert.equal(await balance(destination), 0n);
  });

  test('a relayer cannot redirect a signed withdrawal', async () => {
    const destination = await newAddress();
    const thief = await newAddress();
    const {signed, forged} = await signedAndForged(
      [client.withdrawInstruction(destination, WITHDRAWAL)],
      [client.withdrawInstruction(thief, WITHDRAWAL)],
    );
    // The key's signature, in front of instructions it did not sign.
    const [verify] = signed;
    const [, advance, passthrough] = forged;

    await assertFails(
      sendV1Transaction(connection, [verify!, advance!, passthrough!], [payer]),
      refusedBy(VECTOR_PROGRAM_ID, NOT_SIGNED),
    );
    assert.equal(await balance(thief), 0n);
  });

  test('a relayer cannot change the amount of a signed withdrawal', async () => {
    const destination = await newAddress();
    const {signed, forged} = await signedAndForged(
      [client.withdrawInstruction(destination, 1n)],
      [client.withdrawInstruction(destination, WITHDRAWAL)],
    );
    const [verify] = signed;
    const [, advance, passthrough] = forged;

    await assertFails(
      sendV1Transaction(connection, [verify!, advance!, passthrough!], [payer]),
      refusedBy(VECTOR_PROGRAM_ID, NOT_SIGNED),
    );
    assert.equal(await balance(destination), 0n);
  });

  test('another fee payer cannot submit a withdrawal signed for this one', async () => {
    const other = await Keypair.generate();
    await fund(connection, payer, other.publicKey, DEPOSIT);
    // The destination is the fee payer here, so the signature covers the
    // fee payer's role in the transaction.
    const signed = await client.authorize(payer.publicKey, [
      client.withdrawInstruction(payer.publicKey, WITHDRAWAL),
    ]);

    await assertFails(
      sendV1Transaction(connection, signed.instructions, [other]),
      refusedBy(VECTOR_PROGRAM_ID, NOT_SIGNED),
    );
  });

  test('a signed withdrawal lands once', async () => {
    const destination = await newAddress();
    const signed = await client.authorize(payer.publicKey, [
      client.withdrawInstruction(destination, WITHDRAWAL),
    ]);

    await sendV1Transaction(connection, signed.instructions, [payer]);
    assert.deepEqual(
      await fetchNonce(connection, client.signer),
      signed.nextNonce,
    );

    // The same bytes again: the nonce they were signed over is gone.
    await assertFails(
      sendV1Transaction(connection, signed.instructions, [payer]),
      refusedBy(VECTOR_PROGRAM_ID, NOT_SIGNED),
    );
    assert.equal(await balance(destination), WITHDRAWAL);
  });

  test('a signed withdrawal expires', async () => {
    const destination = await newAddress();
    const signed = await client.authorize(
      payer.publicKey,
      [client.withdrawInstruction(destination, WITHDRAWAL)],
      // Valid until a slot that has already passed.
      -1n,
    );

    // Vector's Expired.
    await assertFails(
      sendV1Transaction(connection, signed.instructions, [payer]),
      refusedBy(VECTOR_PROGRAM_ID, 'custom program error: 0x5\\b'),
    );
    assert.equal(await balance(destination), 0n);
  });

  test('cannot withdraw more than the vault holds above its rent', async () => {
    const destination = await newAddress();
    const everything = await balance(client.vault);

    await assertFails(
      client.withdraw(payer, destination, everything),
      /InsufficientFunds/,
    );
    assert.equal(await balance(client.vault), everything);
  });

  test('another ML-DSA-44 key cannot withdraw from this vault', async () => {
    const intruder = await VectorVaultClient.fromEd25519Seed(
      connection,
      crypto.getRandomValues(new Uint8Array(32)),
    );
    await intruder.register(payer);
    const destination = await newAddress();

    // Signed by the intruder's key, as the intruder's Vector account, but
    // against the first vault.
    const withdraw = createWithdrawInstruction(
      {authority: intruder.vector, vault: client.vault, destination},
      WITHDRAWAL,
    );
    const signed = await intruder.authorize(payer.publicKey, [withdraw]);

    await assertFails(
      sendV1Transaction(connection, signed.instructions, [payer]),
      /WrongAuthority|ConstraintSeeds/,
    );
    assert.equal(await balance(destination), 0n);
  });

  test('a Vector account of another verifier cannot own a vault', async () => {
    const signer = await createEd25519Signer();
    await sendV1Transaction(
      connection,
      initialize(payer.publicKey, signer),
      [payer],
    );
    const vault = await findVaultAddress(signer.address);

    // A valid Ed25519 signature through Vector, which the vault refuses.
    const {instructions} = await execute({
      signers: [{signer, ...(await now(signer))}],
      feePayer: payer.publicKey,
      instructions: [
        createInitializeInstruction({
          payer: payer.publicKey,
          authority: signer.address,
          vault,
        }),
      ],
      validUntil: (await now(signer)).validUntil,
    });

    await assertFails(
      sendV1Transaction(connection, instructions, [payer]),
      /AuthorityNotMlDsa44/,
    );
    assert.equal(await connection.getAccountInfo(vault), null);
  });

  // Last: it leaves the client's Vector account under another key.
  test('a Vector account that migrates to another verifier cannot withdraw', async () => {
    // Vector lets an account move to a key of any verifier and keep its
    // address, so the vault's authority is now an Ed25519 key's account.
    const ed25519 = atAddress(client.vector, await createEd25519Signer());
    const [first, ...later] = migrate(payer.publicKey, ed25519);
    const migration = await execute({
      signers: [{signer: client.signer, ...(await now(client.signer))}],
      feePayer: payer.publicKey,
      instructions: [first!],
      after: later,
      validUntil: (await now(client.signer)).validUntil,
    });
    await sendV1Transaction(connection, migration.instructions, [payer]);
    const account = await fetchVectorAccount(connection, client.vector);
    assert.ok(account.verifier.equals(ED25519_VERIFIER_ID));

    const destination = await newAddress();
    const {instructions} = await execute({
      signers: [{signer: ed25519, ...(await now(ed25519))}],
      feePayer: payer.publicKey,
      instructions: [client.withdrawInstruction(destination, WITHDRAWAL)],
      validUntil: (await now(ed25519)).validUntil,
    });

    await assertFails(
      sendV1Transaction(connection, instructions, [payer]),
      /AuthorityNotMlDsa44/,
    );
    assert.equal(await balance(destination), 0n);
  });
});
