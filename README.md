# vector-vault

A SOL vault on Solana that only an ML-DSA-44 (post-quantum) key can spend from.

The vault program never verifies a signature. Its authority is a [Vector](https://github.com/blueshift-gg/vector) account: a PDA that names a key and a *verifier*, the program that checks that key's signatures. The PDA can only sign after the verifier has accepted the key's signature over the whole transaction. The vault checks that this PDA signed and that its verifier is the ML-DSA-44 one, and nothing else.

- `programs/vector-vault`: the vault, an Anchor program.
- `client`: a TypeScript client on `@solana/web3.js` v3. It signs with `ML_DSA_44` from `@solana/web3.js-signature-schemes`, the experimental package on the [`feat/pq-signature-schemes`](https://github.com/solana-foundation/solana-web3.js/tree/feat/pq-signature-schemes) branch of web3.js.
- `tests`: the whole flow, and everything that must be refused.

## Status

Nothing here is audited, and none of it is ready for real funds. The programs are on devnet only.

- **Vector is at a release candidate (`0.2.0-rc.1`) that Blueshift has not deployed**, and its audit is not complete. This repo is pinned to one commit of it (`cb3e3f0`), and runs its own deployment of it.
- **`@solana/web3.js-signature-schemes` is private and unpublished.** It may change or be removed.

## What is deployed

Four programs, on devnet. One deployment serves every user: each key gets its own Vector account and its own vault, at addresses derived from the key.

| Program | Address |
|---|---|
| vault (`programs/vector-vault`) | `8PC7Z1SQLfjiCFd6CUo6dnW9jRZJgk6bE3HZ64FA6YTa` |
| Vector | `Adohrbe451wYmLKFWYjwZEoWwHrS8jqMkEk9tUJj2Zt3` |
| ML-DSA-44 verifier | `KmknXjnHQLqvjj95G3EFsibyo1mjMfyaX5zDvcd19gz` |
| Ed25519 verifier (tests only) | `52qi2NTXW1gEWVSvVBNK3NHoHuexGjyuqrvbLpPENdqL` |

- **Not the canonical addresses.** Vector and the verifiers are this repo's own deployments, because nothing is deployed at Blueshift's addresses. Vector derives its accounts from its own address, so the program and the SDK here are built for the address above.
- **Upgradeable.** All four can be upgraded by the wallet that deployed them. Whoever uses them trusts that wallet.
- **Not in the repository.** The builds of Vector and the verifiers are not committed, and neither are the address keypairs: only the deployer can deploy or upgrade these programs.
- **IDLs.** `idl/` holds the IDL of each program, with the address it is deployed at: the vault's in Anchor's format, and Vector's and the verifiers' in Codama's, from their own repositories. All four are published on devnet, in each program's [Program Metadata](https://github.com/solana-program/program-metadata) account, where explorers read them.

The two unpublished npm packages are in the repository, as tarballs in `vendor/`: the signature schemes from commit `6a01e33` of that web3.js branch, and Vector's SDK from the Vector commit above, built for the Vector address in the table. `@solana/web3.js` itself is 3.2.1 from npm, the version that branch carries.

The vault names Vector and the ML-DSA-44 verifier in `programs/vector-vault/src/constants.rs`, and the client names the verifier in `client/vector.ts`. The Vector address is also built into the SDK tarball, so moving to the canonical addresses once Blueshift deploys means replacing that tarball as well.

## How a withdrawal works

Every transaction has two signatures with different jobs: an Ed25519 signature from a fee payer, which gets the transaction on chain and has no authority over the vault, and an ML-DSA-44 signature in instruction data, which authorises what the vault does.

```text
transaction (V1, signed by the fee payer)
├─ ML-DSA-44 verifier  Verify       carries the ML-DSA-44 signature
├─ Vector              Advance      ties that signature to this transaction
└─ Vector              Passthrough  calls the vault as the Vector account
   └─ vault            withdraw     requires the Vector account as signer
```

1. The client reads the Vector account's nonce and builds the three instructions around `withdraw`.
2. It hashes the transaction's instructions with the nonce and an expiry slot into a 32-byte message, and signs `"vector:" || message` with the ML-DSA-44 key.
3. On chain, `Verify` checks the signature over the message against the key in the Vector account.
4. `Advance` recomputes the message from the instructions sysvar and checks that the `Verify` before it was over the same one. The message becomes the next nonce.
5. `Passthrough` checks that an earlier `Advance` listed the account, then calls the vault with the Vector account as signer.
6. The vault checks that its authority signed and is an ML-DSA-44 Vector account, and moves the lamports.

A relayer cannot change the amount or the destination, submit the transaction twice, or submit it after it expires: each is a test in `tests/vault.test.ts`.

## The ML-DSA-44 key

The key is derived from an Ed25519 seed (`client/keys.ts`): the 32-byte seed goes through HKDF-SHA-512 with the label `vector-vault/ml-dsa-44/v1`, and the output is the ML-DSA-44 key generation seed. One backup recovers both keys.

Nothing on chain checks this derivation. To the chain the two keys are unrelated, and the vault only ever sees the ML-DSA-44 key.

## The program

| Instruction | Who can call it | What it does |
|---|---|---|
| `initialize` | the Vector account, through `Passthrough` | Creates the vault at `["vault", authority]`. Refuses an authority that is not a finished ML-DSA-44 Vector account. |
| `deposit(lamports)` | anyone | Moves lamports into the vault. |
| `withdraw(lamports)` | the vault's Vector account, through `Passthrough` | Moves lamports out. The vault keeps its rent-exempt minimum. |

`initialize` requires the signature too, so a vault cannot be created for a key nobody controls.

`withdraw` checks the verifier again. A Vector account can migrate to a key of another verifier and keep its address, and an account that has left ML-DSA-44 cannot withdraw until it migrates back. Migrating to another ML-DSA-44 key is allowed: that is how the key is rotated.

The vault trusts the ML-DSA-44 verifier program, and whoever holds its upgrade authority, to accept only valid signatures.

## Running it

Needs Node.js 22 or later. Against the deployed programs, nothing else:

```sh
npm install
npm run demo:devnet   # the flow once, with its transaction signatures
npm run test:devnet   # everything, and everything that must be refused
```

Both are paid for by your Solana CLI wallet (`~/.config/solana/id.json`), which needs devnet SOL: about 0.18 SOL for the demo and 0.36 SOL for the tests, nearly all of it the rent of the Vector accounts they create.

- **Another payer:** `PAYER=/path/to/keypair.json npm run test:devnet`.
- **Your own key:** `npm run demo:devnet ~/.config/solana/id.json` derives the ML-DSA-44 key from that keypair's seed, and uses the same vault every time.
- **Rate limits:** the public devnet endpoint answers `429 Too Many Requests` partway through the tests. web3.js retries those, so the run is slow but finishes. To avoid them, point `RPC_URL` at a devnet endpoint of your own: `RPC_URL=https://... npm run test:devnet`.

### On a local validator

Needs the Solana CLI as well (Agave 4.4 or later).

```sh
npm run validator   # leave running
npm test            # in another terminal
npm run demo
```

The validator runs your local build of each program if there is one, and otherwise a copy of the one on devnet. So with nothing built it runs the deployed programs, for free and without rate limits. `npm run validator` prints which it took for each.

### Changing the vault

Needs Rust and Anchor 1.2.2.

```sh
anchor build        # the local validator now runs your build of the vault
npm run validator
npm test
```

If the change touches the vault's instructions or accounts, update `client/vault.ts`, which encodes them by hand, and `idl/vector_vault.json`.

`anchor test` starts Surfpool by default. `anchor test --validator legacy` uses `solana-test-validator` and copies Vector and its verifiers from devnet, as `Anchor.toml` says; it has not been run for this repo, so prefer the commands above.

## Using the client

```ts
import {Connection, Keypair} from '@solana/web3.js';
import {VectorVaultClient} from './client/index.js';

const connection = new Connection('https://api.devnet.solana.com', 'confirmed');
const payer = await Keypair.generate(); // pays fees; fund it first

const client = await VectorVaultClient.fromEd25519Seed(connection, ed25519Seed);

await client.register(payer);         // once: create the Vector account
await client.initializeVault(payer);  // once: create the vault
await client.deposit(payer, 2_000_000_000n);
await client.withdraw(payer, destination, 1_000_000_000n);
```

To have someone else submit a withdrawal, sign without sending:

```ts
const {instructions} = await client.authorize(relayer, [
  client.withdrawInstruction(destination, 1_000_000_000n),
]);
// Hand `instructions` to the relayer, who sends them unchanged in a V1
// transaction it pays for.
```

## Costs and limits

- **Compute:** a withdrawal uses about 266,000 compute units, nearly all of it the ML-DSA-44 verification.
- **One at a time:** a Vector account has one nonce, so its signed transactions land in order. Vector's nonce accounts lift this; this client does not use them.
- **Expiry:** signatures are valid for 150 slots by default (`DEFAULT_VALIDITY_SLOTS`).
