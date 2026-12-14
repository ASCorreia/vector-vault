use anchor_lang::prelude::*;

use crate::{error::VaultError, require_mldsa44_vector, Vault, VAULT_SEED};

#[derive(Accounts)]
pub struct Withdraw<'info> {
    /// The vault's Vector account. Vector's `Passthrough` signs for it.
    pub authority: Signer<'info>,
    #[account(
        mut,
        has_one = authority @ VaultError::WrongAuthority,
        seeds = [VAULT_SEED, authority.key().as_ref()],
        bump = vault.bump,
    )]
    pub vault: Account<'info, Vault>,
    /// CHECK: any account can receive the lamports. The ML-DSA-44 signature
    /// covers the whole transaction, so it commits to this address.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
}

pub fn handler(ctx: Context<Withdraw>, lamports: u64) -> Result<()> {
    // Again, not only in `initialize`: the account may have migrated since.
    require_mldsa44_vector(&ctx.accounts.authority)?;

    let vault = ctx.accounts.vault.to_account_info();
    let destination = ctx.accounts.destination.to_account_info();

    // The vault keeps its rent-exempt minimum.
    let reserve = Rent::get()?.minimum_balance(vault.data_len());
    let available = vault.lamports().saturating_sub(reserve);
    require_gte!(available, lamports, VaultError::InsufficientFunds);

    **vault.try_borrow_mut_lamports()? -= lamports;
    **destination.try_borrow_mut_lamports()? = destination
        .lamports()
        .checked_add(lamports)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    Ok(())
}
