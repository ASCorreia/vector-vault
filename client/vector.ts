/**
 * Authorising a transaction with an ML-DSA-44 key through Vector.
 *
 * Three programs take part, in this order in the transaction:
 *
 *   1. the ML-DSA-44 verifier's `Verify` checks the key's signature over a
 *      32-byte message;
 *   2. Vector's `Advance` checks that the message is this transaction at the
 *      account's nonce;
 *   3. Vector's `Passthrough` runs the instructions as the account.
 *
 * `@blueshift-gg/vector` builds all three and computes the message. The
 * signature is made by `ML_DSA_44` from `@solana/web3.js-signature-schemes`,
 * which stops at bytes: it signs a message and says nothing about
 * transactions. The SDK never sees the secret key.
 */
import {
  type VectorSigner,
  createV1Transaction,
  execute,
  fetchVectorAccount,
  initialize,
  signed,
  vectorSigner,
  type V1Limits,
} from '@blueshift-gg/vector';
import {MLDSA44_IDENTITY_LEN} from '@blueshift-gg/vector/mldsa44';
import {
  type Connection,
  type Keypair,
  PublicKey,
  type TransactionInstruction,
} from '@solana/web3.js';
import {
  ML_DSA_44,
  type SignatureSchemeKeyPair,
} from '@solana/web3.js-signature-schemes';

/**
 * Vector's ML-DSA-44 verifier, as this repo deploys it. It is the same as
 * `MLDSA44_VERIFIER_ID` in the vault program, which accepts no other.
 */
export const MLDSA44_VERIFIER_ID = new PublicKey(
  'KmknXjnHQLqvjj95G3EFsibyo1mjMfyaX5zDvcd19gz',
);

/**
 * How many slots a signed transaction stays valid for by default: the
 * lifetime of a blockhash. A signed transaction that fails on chain does not
 * move the nonce, so without an expiry anyone who saw it could land it later.
 */
export const DEFAULT_VALIDITY_SLOTS = 150n;

/**
 * The Vector signer of an ML-DSA-44 key pair: its Vector account, and how it
 * signs. The key signs `"vector:" || message`, pure ML-DSA-44 with an empty
 * context, which is what the verifier checks.
 *
 * This is the SDK's `mldsa44Signer`, but for this repo's deployment of the
 * verifier instead of the canonical address, which nothing is deployed at.
 */
export function createMlDsa44Signer(
  keyPair: SignatureSchemeKeyPair,
): VectorSigner {
  return vectorSigner({
    verifier: MLDSA44_VERIFIER_ID,
    identity: keyPair.publicKey,
    // The account stores the public key and then the verifier's expansion
    // of it, which makes verification affordable.
    identityLength: MLDSA44_IDENTITY_LEN,
    sign: message => ML_DSA_44.sign(signed(message), keyPair.secretKey),
  });
}

/**
 * The `Initialize` instructions that create a signer's Vector account. For
 * ML-DSA-44 they are three, which fit one transaction, and they need no
 * ML-DSA-44 signature: anyone can register any key.
 */
export function createRegisterInstructions(
  payer: PublicKey,
  signer: VectorSigner,
): TransactionInstruction[] {
  return initialize(payer, signer);
}

/** The Vector account's current nonce, which the next signature covers. */
export async function fetchNonce(
  connection: Connection,
  signer: VectorSigner,
): Promise<Uint8Array> {
  return (await fetchVectorAccount(connection, signer.address)).nonce;
}

export type AuthorizedInstructions = {
  /**
   * `[Verify, Advance, Passthrough]`, in the order they must be sent. Any
   * change to them, or any instruction added beside them, invalidates the
   * signature.
   */
  instructions: TransactionInstruction[];
  /** The Vector account's nonce once the transaction lands. */
  nextNonce: Uint8Array;
};

/**
 * Sign `instructions` with the signer's key so that Vector runs them with
 * the Vector account as their signer.
 *
 * `nonce` is the account's current nonce and `validUntil` the last slot the
 * transaction may land in. `feePayer` must be the key that pays for the
 * transaction: the signature covers its role in it.
 */
export async function authorize(params: {
  signer: VectorSigner;
  nonce: Uint8Array;
  instructions: TransactionInstruction[];
  feePayer: PublicKey;
  validUntil: bigint;
}): Promise<AuthorizedInstructions> {
  const {signer, nonce, instructions, feePayer, validUntil} = params;
  return await execute({
    signers: [{signer, nonce}],
    feePayer,
    instructions,
    validUntil,
  });
}

/** How long {@link confirmTransaction} waits: about a blockhash's lifetime. */
const CONFIRMATION_TIMEOUT_MS = 90_000;

/**
 * Wait until the cluster has confirmed the transaction `signature`, and throw
 * if it failed.
 *
 * This asks for the status over HTTP once a second. web3.js confirms over a
 * WebSocket subscription, which public RPC endpoints refuse under load: the
 * transaction lands and the client never hears of it.
 */
export async function confirmTransaction(
  connection: Connection,
  signature: string,
): Promise<void> {
  const deadline = Date.now() + CONFIRMATION_TIMEOUT_MS;
  for (;;) {
    const {
      value: [status],
    } = await connection.getSignatureStatuses([signature]);
    if (status?.err) {
      throw new Error(`${signature} failed: ${JSON.stringify(status.err)}`);
    }
    if (
      status?.confirmationStatus === 'confirmed' ||
      status?.confirmationStatus === 'finalized'
    ) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `${signature} was not confirmed in ${CONFIRMATION_TIMEOUT_MS / 1000} s. It may still land: check it before sending again`,
      );
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

/**
 * Send `instructions` as one V1 transaction and wait until it is confirmed.
 * The first signer pays. ML-DSA-44's 2,420-byte signature only fits a V1
 * transaction (4,096 bytes).
 */
export async function sendV1Transaction(
  connection: Connection,
  instructions: TransactionInstruction[],
  signers: Keypair[],
  limits?: V1Limits,
): Promise<string> {
  const [feePayer] = signers;
  if (!feePayer) throw new Error('A transaction needs a fee payer');

  const {blockhash} = await connection.getLatestBlockhash();
  const transaction = createV1Transaction({
    feePayer: feePayer.publicKey,
    instructions,
    recentBlockhash: blockhash,
    limits,
  });
  await transaction.sign(signers);
  const signature = await connection.sendTransaction(transaction);
  await confirmTransaction(connection, signature);
  return signature;
}
