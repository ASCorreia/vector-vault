use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Vault {
    /// The Vector account that authorises withdrawals.
    pub authority: Pubkey,
    pub bump: u8,
}
