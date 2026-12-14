use anchor_lang::prelude::*;

#[error_code]
pub enum VaultError {
    #[msg("The authority is not a finished account of the Vector program")]
    AuthorityNotVector,
    #[msg("The authority's verifier is not the ML-DSA-44 verifier")]
    AuthorityNotMlDsa44,
    #[msg("The authority is not this vault's authority")]
    WrongAuthority,
    #[msg("The vault does not hold that many lamports above its rent-exempt minimum")]
    InsufficientFunds,
}
