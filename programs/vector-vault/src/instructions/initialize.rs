use anchor_lang::prelude::*;

use crate::{require_mldsa44_vector, Vault, VAULT_SEED};

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// The ML-DSA-44 Vector account. Vector's `Passthrough` signs for it.
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Vault::INIT_SPACE,
        seeds = [VAULT_SEED, authority.key().as_ref()],
        bump,
    )]
    pub vault: Account<'info, Vault>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Initialize>) -> Result<()> {
    require_mldsa44_vector(&ctx.accounts.authority)?;

    ctx.accounts.vault.set_inner(Vault {
        authority: ctx.accounts.authority.key(),
        bump: ctx.bumps.vault,
    });
    Ok(())
}
