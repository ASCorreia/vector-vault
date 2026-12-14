/** Where the tests and the demo run, and who pays for them. */
import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
} from '@solana/web3.js';

import {confirmTransaction, sendV1Transaction} from '../client/index.js';

/**
 * Vector's Ed25519 verifier, as this repo deploys it. Only the tests use it,
 * for Vector accounts that the vault must refuse.
 */
export const ED25519_VERIFIER_ID = new PublicKey(
  '52qi2NTXW1gEWVSvVBNK3NHoHuexGjyuqrvbLpPENdqL',
);

export const RPC_URL = process.env.RPC_URL ?? 'http://127.0.0.1:8899';

const IS_LOCAL = /\/\/(127\.0\.0\.1|localhost)[:/]/.test(RPC_URL + '/');

export async function connect(): Promise<Connection> {
  // Nothing here subscribes, so no WebSocket is ever opened: the client
  // confirms transactions over HTTP (see `confirmTransaction`).
  const connection = new Connection(RPC_URL, 'confirmed');
  try {
    await connection.getVersion();
  } catch {
    throw new Error(
      IS_LOCAL
        ? `No validator at ${RPC_URL}: start one with \`npm run validator\``
        : `Cannot reach ${RPC_URL}`,
    );
  }
  return connection;
}

export function disconnect(connection: Connection): void {
  (
    connection as unknown as {_rpcWebSocket?: {close(): void}}
  )._rpcWebSocket?.close();
}

/**
 * The wallet that pays every fee and deposit. It has no authority over any
 * vault.
 *
 * `PAYER` is the path of a funded keypair file, as `solana-keygen new`
 * writes. Without it, a new wallet takes an airdrop, which only a local
 * validator gives reliably.
 */
export async function loadPayer(connection: Connection): Promise<Keypair> {
  const path = process.env.PAYER;
  if (path) {
    const file = path.replace(/^~(?=\/)/, homedir());
    const secretKey = Uint8Array.from(JSON.parse(await readFile(file, 'utf8')));
    return await Keypair.fromSecretKey(secretKey);
  }
  if (!IS_LOCAL) {
    throw new Error(
      `Set PAYER to a funded keypair file to run against ${RPC_URL}`,
    );
  }
  const payer = await Keypair.generate();
  await confirmTransaction(
    connection,
    await connection.requestAirdrop(payer.publicKey, 20 * LAMPORTS_PER_SOL),
  );
  return payer;
}

/** Move `lamports` from `payer` to `destination`. */
export async function fund(
  connection: Connection,
  payer: Keypair,
  destination: PublicKey,
  lamports: bigint,
): Promise<void> {
  await sendV1Transaction(
    connection,
    [
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: destination,
        lamports,
      }),
    ],
    [payer],
  );
}

export const sol = (lamports: bigint | number) =>
  `${Number(lamports) / LAMPORTS_PER_SOL} SOL`;
