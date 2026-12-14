/**
 * The whole flow, once:
 *
 *   Ed25519 seed -> ML-DSA-44 key -> Vector account -> vault -> withdrawal
 *
 * Usage: npm run demo [path to an Ed25519 keypair file]
 *
 * With a keypair file (as `solana-keygen new` writes), the ML-DSA-44 key is
 * derived from its seed and the run uses the same vault every time. Without
 * one, a random seed is used.
 *
 * Runs against a local validator (`npm run validator`) by default, or
 * against the cluster at RPC_URL, paid for by the keypair file at PAYER.
 */
import {readFile} from 'node:fs/promises';

import {Keypair, LAMPORTS_PER_SOL} from '@solana/web3.js';

import {VectorVaultClient} from '../client/index.js';
import {connect, disconnect, loadPayer, sol} from '../tests/support.js';

const DEPOSIT = BigInt(LAMPORTS_PER_SOL) / 50n;
const WITHDRAWAL = BigInt(LAMPORTS_PER_SOL) / 100n;

async function ed25519Seed(path: string | undefined): Promise<Uint8Array> {
  if (!path) return crypto.getRandomValues(new Uint8Array(32));
  const secretKey = Uint8Array.from(JSON.parse(await readFile(path, 'utf8')));
  return secretKey.slice(0, 32);
}

const connection = await connect();

// An ordinary wallet that pays the fees. It has no authority over the vault.
const payer = await loadPayer(connection);
console.log(`fee payer        ${payer.publicKey.toBase58()}`);

// 1. Derive the ML-DSA-44 key from the Ed25519 seed. All of this is off chain.
const client = await VectorVaultClient.fromEd25519Seed(
  connection,
  await ed25519Seed(process.argv[2]),
);
console.log(`ML-DSA-44 key    ${client.keyPair.publicKey.length} bytes`);
console.log(`Vector account   ${client.vector.toBase58()}`);
console.log(`vault            ${client.vault.toBase58()}`);

// 2. Register the key with Vector. No ML-DSA-44 signature yet.
if (!(await connection.getAccountInfo(client.vector))) {
  console.log(`\nregister         ${await client.register(payer)}`);
}

// 3. Create the vault: the first ML-DSA-44 signature.
if (!(await client.fetchVault())) {
  console.log(`initialize       ${await client.initializeVault(payer)}`);
}

// 4. Anyone deposits.
console.log(`deposit          ${await client.deposit(payer, DEPOSIT)}`);
console.log(`vault balance    ${sol(await connection.getBalance(client.vault))}`);

// 5. Only the ML-DSA-44 key withdraws.
const destination = (await Keypair.generate()).publicKey;
const signature = await client.withdraw(payer, destination, WITHDRAWAL);
console.log(`withdraw         ${signature}`);
console.log(`vault balance    ${sol(await connection.getBalance(client.vault))}`);
console.log(`destination      ${sol(await connection.getBalance(destination))}`);

const transaction = await connection.getTransaction(signature, {
  commitment: 'confirmed',
  maxSupportedTransactionVersion: 1,
});
console.log(`compute units    ${transaction?.meta?.computeUnitsConsumed}`);

disconnect(connection);
