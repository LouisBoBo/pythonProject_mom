#!/usr/bin/env bash
# Sync shared plugin bytes from the canonical jxzr market into szzr / jxdt.
# Rule: shared plugins keep one version everywhere — never fork per tenant.
# Exclusive listings: edit only that tenant's plugins.json (not hardlinked).
set -euo pipefail

SRC=/www/wwwroot/dsh-plugins
TENANTS=(szzr jxdt)

if [[ ! -d "$SRC" ]]; then
  echo "missing canonical market: $SRC" >&2
  exit 1
fi

for tenant in "${TENANTS[@]}"; do
  dest=/www/wwwroot/dsh-plugins-$tenant
  mkdir -p "$dest"
  # Preserve an independent catalog if it already exists.
  catalog=""
  if [[ -f "$dest/plugins.json" ]]; then
    catalog=$(mktemp)
    cp -a "$dest/plugins.json" "$catalog"
  fi
  # No --delete: exclusive packages that exist only under a tenant market
  # must survive a shared-plugin sync. Catalog stays independent below.
  rsync -a --link-dest="$SRC/" "$SRC/" "$dest/"
  if [[ -n "$catalog" ]]; then
    cp -a "$catalog" "$dest/plugins.json"
    rm -f "$catalog"
  elif [[ -f "$dest/plugins.json" ]]; then
    rm -f "$dest/plugins.json"
    cp -a "$SRC/plugins.json" "$dest/plugins.json"
  fi
  echo "synced $dest (plugins.json kept independent; exclusive npm kept)"
done
