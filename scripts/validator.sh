#!/usr/bin/env bash
# Start a local validator with Vector, its verifiers and the vault. Leave it
# running and run `npm test` or `npm run demo` in another terminal.
#
# Each program is your local build if there is one (`anchor build` for the
# vault, tests/fixtures/ for the rest), and otherwise a copy of the program
# deployed on devnet, or on the cluster CLONE_URL names. So with nothing
# built, this runs the deployed programs locally.
#
# V1 transactions need Agave 4.2.2 or later.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

clone_url=${CLONE_URL:-https://api.devnet.solana.com}

args=()
cloning=
while IFS='|' read -r name address program _; do
  if [[ -f "$program" ]]; then
    echo "$name: ${program#"$root/"}"
    args+=(--bpf-program "$address" "$program")
  else
    echo "$name: $address, from $clone_url"
    args+=(--clone-upgradeable-program "$address")
    cloning=1
  fi
done < <(programs)
[[ -z "$cloning" ]] || args+=(--url "$clone_url")

exec solana-test-validator --reset --ledger "$root/test-ledger" "${args[@]}" "$@"
