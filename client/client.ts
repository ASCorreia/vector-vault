import type {VectorSigner} from '@blueshift-gg/vector';
import {
  type Connection,
  type Keypair,
  type PublicKey,
  type TransactionInstruction,
} from '@solana/web3.js';
import type {SignatureSchemeKeyPair} from '@solana/web3.js-signature-schemes';

import {deriveMlDsa44KeyPair} from './keys.js';
import {
  type Vault,
  createDepositInstruction,
  createInitializeInstruction,
  createWithdrawInstruction,
  decodeVault,
  findVaultAddress,
} from './vault.js';
import {
  type AuthorizedInstructions,
  DEFAULT_VALIDITY_SLOTS,
  authorize,
  createMlDsa44Signer,
  createRegisterInstructions,
  fetchNonce,
  sendV1Transaction,
} from './vector.js';

/**
 * One ML-DSA-44 key and the vault it controls.
 *
 * Every transaction has two signatures with different jobs. The `payer`
 * passed to each method is an ordinary Ed25519 `Keypair`: it pays the fee and
 * has no authority over the vault. The ML-DSA-44 key held here authorises
 * what the vault does, and never pays for anything.
 */
export class VectorVaultClient {
  private constructor(
    readonly connection: Connection,
    /** The ML-DSA-44 key pair. Its secret key authorises withdrawals. */
    readonly keyPair: SignatureSchemeKeyPair,
    /** The key as Vector knows it: its account, its verifier, how it signs. */
    readonly signer: VectorSigner,
    /** The vault, which holds the lamports. */
    readonly vault: PublicKey,
  ) {}

  /** The client for an ML-DSA-44 key pair. */
  static async fromKeyPair(
    connection: Connection,
    keyPair: SignatureSchemeKeyPair,
  ): Promise<VectorVaultClient> {
    const signer = createMlDsa44Signer(keyPair);
    const vault = await findVaultAddress(signer.address);
    return new VectorVaultClient(connection, keyPair, signer, vault);
  }

  /** The Vector account of the key: the vault's authority. */
  get vector(): PublicKey {
    return this.signer.address;
  }

  /** The client for the ML-DSA-44 key derived from a 32-byte Ed25519 seed. */
  static async fromEd25519Seed(
    connection: Connection,
    ed25519Seed: Uint8Array,
  ): Promise<VectorVaultClient> {
    return await VectorVaultClient.fromKeyPair(
      connection,
      await deriveMlDsa44KeyPair(ed25519Seed),
    );
  }

  /**
   * Register the ML-DSA-44 public key with Vector, once. This creates the
   * 21,968-byte Vector account, for which `payer` pays the rent.
   */
  async register(payer: Keypair): Promise<string> {
    return await sendV1Transaction(
      this.connection,
      createRegisterInstructions(payer.publicKey, this.signer),
      [payer],
    );
  }

  /**
   * Create the vault, once. The ML-DSA-44 key signs, which proves it is
   * live before anyone deposits.
   */
  async initializeVault(payer: Keypair): Promise<string> {
    return await this.sendAuthorized(payer, [
      createInitializeInstruction({
        payer: payer.publicKey,
        authority: this.vector,
        vault: this.vault,
      }),
    ]);
  }

  /** Move `lamports` from `depositor` into the vault. Needs no ML-DSA-44 signature. */
  async deposit(depositor: Keypair, lamports: bigint): Promise<string> {
    return await sendV1Transaction(
      this.connection,
      [
        createDepositInstruction(
          {depositor: depositor.publicKey, vault: this.vault},
          lamports,
        ),
      ],
      [depositor],
    );
  }

  /** Move `lamports` from the vault to `destination`, signed by the ML-DSA-44 key. */
  async withdraw(
    payer: Keypair,
    destination: PublicKey,
    lamports: bigint,
  ): Promise<string> {
    return await this.sendAuthorized(payer, [
      this.withdrawInstruction(destination, lamports),
    ]);
  }

  /** The `withdraw` instruction, to sign with {@link authorize}. */
  withdrawInstruction(
    destination: PublicKey,
    lamports: bigint,
  ): TransactionInstruction {
    return createWithdrawInstruction(
      {authority: this.vector, vault: this.vault, destination},
      lamports,
    );
  }

  /** The vault account, or `null` before {@link initializeVault}. */
  async fetchVault(): Promise<Vault | null> {
    const info = await this.connection.getAccountInfo(this.vault);
    return info ? decodeVault(info.data) : null;
  }

  /**
   * Sign `instructions` with the ML-DSA-44 key over the Vector account's
   * current nonce, without sending them. The result is valid for
   * `validitySlots` slots, for `feePayer` only, and only once.
   */
  async authorize(
    feePayer: PublicKey,
    instructions: TransactionInstruction[],
    validitySlots: bigint = DEFAULT_VALIDITY_SLOTS,
  ): Promise<AuthorizedInstructions> {
    const [nonce, slot] = await Promise.all([
      fetchNonce(this.connection, this.signer),
      this.connection.getSlot('confirmed'),
    ]);
    return await authorize({
      signer: this.signer,
      nonce,
      instructions,
      feePayer,
      validUntil: BigInt(slot) + validitySlots,
    });
  }

  private async sendAuthorized(
    payer: Keypair,
    instructions: TransactionInstruction[],
  ): Promise<string> {
    const authorized = await this.authorize(payer.publicKey, instructions);
    return await sendV1Transaction(this.connection, authorized.instructions, [
      payer,
    ]);
  }
}
