//! A SOL vault that only an ML-DSA-44 key can spend from.
//!
//! The vault never verifies a signature itself. Its authority is a
//! [Vector](https://github.com/blueshift-gg/vector) account: a PDA of the
//! Vector program that names a key and a *verifier*, the program that checks
//! that key's signatures. The PDA is only ever a signer inside Vector's
//! `Passthrough`, which runs only after the verifier's `Verify` and Vector's
//! `Advance` accepted the key's signature over the whole transaction.
//!
//! So an `authority: Signer` means "the account's key signed exactly this
//! transaction", and the vault's own check is that the account's verifier is
//! the ML-DSA-44 one.

// Every instruction module names its entry point `handler`, and the glob
// re-exports below carry all of them to the crate root, where none is used.
#![allow(ambiguous_glob_reexports)]

pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use error::*;
pub use instructions::*;
pub use state::*;

declare_id!("8PC7Z1SQLfjiCFd6CUo6dnW9jRZJgk6bE3HZ64FA6YTa");

#[program]
pub mod vector_vault {
    use super::*;

    /// Create the vault of one ML-DSA-44 Vector account.
    ///
    /// The Vector account must sign, so this runs inside a Vector
    /// `Passthrough`: creating a vault proves the key holder is live, and a
    /// vault can never be pointed at a key nobody controls.
    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        initialize::handler(ctx)
    }

    /// Move lamports into the vault. Anyone can deposit.
    pub fn deposit(ctx: Context<Deposit>, lamports: u64) -> Result<()> {
        deposit::handler(ctx, lamports)
    }

    /// Move lamports out of the vault. Only the vault's Vector account can
    /// authorise it, and the vault keeps its rent-exempt minimum.
    ///
    /// The verifier is checked again here, not only in `initialize`: a Vector
    /// account can migrate to a key of another verifier and keep its address.
    /// One that has left ML-DSA-44 cannot withdraw until it migrates back.
    pub fn withdraw(ctx: Context<Withdraw>, lamports: u64) -> Result<()> {
        withdraw::handler(ctx, lamports)
    }
}
