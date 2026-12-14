/**
 * The vault program: its address, its account and its three instructions.
 *
 * The instructions are encoded by hand from the program's IDL
 * (`target/idl/vector_vault.json`). Anchor's TypeScript client is built on
 * `@solana/web3.js` v1, and this client is on v3.
 */
import {sha256} from '@noble/hashes/sha2';
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from '@solana/web3.js';

export const VAULT_PROGRAM_ID = new PublicKey(
  '8PC7Z1SQLfjiCFd6CUo6dnW9jRZJgk6bE3HZ64FA6YTa',
);

const VAULT_SEED = new TextEncoder().encode('vault');

/** Anchor's discriminator: the first 8 bytes of `sha256("<namespace>:<name>")`. */
function discriminator(namespace: string, name: string): Uint8Array {
  return sha256(new TextEncoder().encode(`${namespace}:${name}`)).slice(0, 8);
}

const INITIALIZE = discriminator('global', 'initialize');
const DEPOSIT = discriminator('global', 'deposit');
const WITHDRAW = discriminator('global', 'withdraw');
const VAULT_ACCOUNT = discriminator('account', 'Vault');

function u64(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** The vault of a Vector account: `["vault", authority]`. */
export async function findVaultAddress(
  authority: PublicKey,
): Promise<PublicKey> {
  const [vault] = await PublicKey.findProgramAddress(
    [VAULT_SEED, authority.toBytes()],
    VAULT_PROGRAM_ID,
  );
  return vault;
}

/** The vault account. */
export type Vault = {
  /** The Vector account that authorises withdrawals. */
  authority: PublicKey;
  bump: number;
};

export function decodeVault(data: Uint8Array): Vault {
  const expected = 8 + 32 + 1;
  if (data.length < expected) {
    throw new Error(
      `A vault account is ${expected} bytes, got ${data.length}`,
    );
  }
  if (!VAULT_ACCOUNT.every((byte, index) => data[index] === byte)) {
    throw new Error('Not a vault account');
  }
  return {
    authority: new PublicKey(data.slice(8, 40)),
    bump: data[40]!,
  };
}

/**
 * `initialize`: create the vault of `authority`. The authority signs, so
 * this only runs through Vector (see `authorize`).
 */
export function createInitializeInstruction(accounts: {
  payer: PublicKey;
  authority: PublicKey;
  vault: PublicKey;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: VAULT_PROGRAM_ID,
    keys: [
      {pubkey: accounts.payer, isSigner: true, isWritable: true},
      {pubkey: accounts.authority, isSigner: true, isWritable: false},
      {pubkey: accounts.vault, isSigner: false, isWritable: true},
      {pubkey: SystemProgram.programId, isSigner: false, isWritable: false},
    ],
    data: INITIALIZE,
  });
}

/** `deposit`: move `lamports` from `depositor` into the vault. */
export function createDepositInstruction(
  accounts: {depositor: PublicKey; vault: PublicKey},
  lamports: bigint,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: VAULT_PROGRAM_ID,
    keys: [
      {pubkey: accounts.depositor, isSigner: true, isWritable: true},
      {pubkey: accounts.vault, isSigner: false, isWritable: true},
      {pubkey: SystemProgram.programId, isSigner: false, isWritable: false},
    ],
    data: concat(DEPOSIT, u64(lamports)),
  });
}

/**
 * `withdraw`: move `lamports` from the vault to `destination`. The authority
 * signs, so this only runs through Vector (see `authorize`).
 */
export function createWithdrawInstruction(
  accounts: {authority: PublicKey; vault: PublicKey; destination: PublicKey},
  lamports: bigint,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: VAULT_PROGRAM_ID,
    keys: [
      {pubkey: accounts.authority, isSigner: true, isWritable: false},
      {pubkey: accounts.vault, isSigner: false, isWritable: true},
      {pubkey: accounts.destination, isSigner: false, isWritable: true},
    ],
    data: concat(WITHDRAW, u64(lamports)),
  });
}
