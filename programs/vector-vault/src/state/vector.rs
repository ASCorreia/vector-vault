//! A Vector account, as much of it as the vault reads. The Vector program
//! owns and writes it; the vault only checks who it answers to.

use anchor_lang::prelude::*;

use crate::{error::VaultError, MLDSA44_VERIFIER_ID, VECTOR_PROGRAM_ID};

/// Length of a Vector account's header:
/// `nonce[32] || seed[32] || verifier[32] || created[8] || bumps[2] ||
/// key_len[2] || pad[4]`. The key follows it.
pub const VECTOR_HEADER_LEN: usize = 112;

/// Where the header holds the nonce. It is zero until Vector has finished
/// creating the account (or migrating it), and nothing signs for it before.
pub const VECTOR_NONCE: core::ops::Range<usize> = 0..32;

/// Where the header holds the verifier's address.
pub const VECTOR_VERIFIER: core::ops::Range<usize> = 64..96;

/// `account` is a finished Vector account whose verifier is ML-DSA-44's.
pub fn require_mldsa44_vector(account: &AccountInfo) -> Result<()> {
    require_keys_eq!(
        *account.owner,
        VECTOR_PROGRAM_ID,
        VaultError::AuthorityNotVector
    );
    let data = account.try_borrow_data()?;
    let header = data
        .get(..VECTOR_HEADER_LEN)
        .ok_or(VaultError::AuthorityNotVector)?;
    require!(
        header[VECTOR_NONCE] != [0; 32],
        VaultError::AuthorityNotVector
    );
    require!(
        header[VECTOR_VERIFIER] == MLDSA44_VERIFIER_ID.to_bytes(),
        VaultError::AuthorityNotMlDsa44
    );
    Ok(())
}
