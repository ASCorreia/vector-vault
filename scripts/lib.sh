# Shared by the scripts in this directory. Source it, do not run it.
#
# Every program address is read from the source that uses it, so each is
# written down once: Vector, its ML-DSA-44 verifier and the vault in the
# vault's source, and the Ed25519 verifier (which only the tests use) in
# tests/support.ts.

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
vault_source="$root/programs/vector-vault/src"

# Vector's address as its own source declares it. A build for any other
# address has to be patched.
VECTOR_CANONICAL_ID=vectorcLBXJ2TuoKuUygkEi6FWqvBnbHDEDWoYamfjV

# The first quoted address at or just after the first line matching `name`.
constant() { # name file
  grep -A 2 -m 1 -e "$1" "$2" |
    sed -n "s/.*[\"']\([1-9A-HJ-NP-Za-km-z]\{32,44\}\)[\"'].*/\1/p" |
    head -n 1
}

VECTOR_PROGRAM_ID=$(constant 'VECTOR_PROGRAM_ID: Pubkey' "$vault_source/constants.rs")
MLDSA44_VERIFIER_ID=$(constant 'MLDSA44_VERIFIER_ID: Pubkey' "$vault_source/constants.rs")
VAULT_PROGRAM_ID=$(constant '^declare_id!' "$vault_source/lib.rs")
ED25519_VERIFIER_ID=$(constant 'ED25519_VERIFIER_ID = ' "$root/tests/support.ts")

for id in "$VECTOR_PROGRAM_ID" "$MLDSA44_VERIFIER_ID" "$VAULT_PROGRAM_ID" "$ED25519_VERIFIER_ID"; do
  [[ -n "$id" ]] || { echo "Could not read every program address from the source" >&2; exit 1; }
done

# name | address | program | address keypair | IDL
programs() {
  cat <<LIST
Vector|$VECTOR_PROGRAM_ID|$root/tests/fixtures/vector.so|$root/target/deploy/vector-keypair.json|$root/idl/vector.json
ML-DSA-44 verifier|$MLDSA44_VERIFIER_ID|$root/tests/fixtures/vector_mldsa44.so|$root/target/deploy/vector_mldsa44-keypair.json|$root/idl/vector_mldsa44.json
Ed25519 verifier|$ED25519_VERIFIER_ID|$root/tests/fixtures/vector_ed25519.so|$root/target/deploy/vector_ed25519-keypair.json|$root/idl/vector_ed25519.json
vault|$VAULT_PROGRAM_ID|$root/target/deploy/vector_vault.so|$root/target/deploy/vector_vault-keypair.json|$root/idl/vector_vault.json
LIST
}
