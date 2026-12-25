#!/usr/bin/env bash
# Unsigned macOS DMG. Mirrors desktop/package-windows.ps1:
# clone the pinned upstream tag, apply desktop/shell, run the official
# package:desktop:mac:*:unsigned command, and copy the DMG into dist/.
set -euo pipefail

DesktopRoot="$(cd "$(dirname "$0")" && pwd)"
RepoRoot="$(cd "$DesktopRoot/.." && pwd)"
BuildRoot="${DSH_BUILD_ROOT:-$HOME/dsh-src}"
export DSH_BUILD_ROOT="$BuildRoot"

# First argument may select the tenant. A blank value lets apply-tenant read
# DSH_DESKTOP_TENANT, then the repo .env, then default jxzr.
Tenant="${DSH_DESKTOP_TENANT:-}"
if [[ "${1:-}" == --tenant=* ]]; then
  Tenant="${1#--tenant=}"
elif [[ "${1:-}" == --tenant ]]; then
  if [[ -z "${2:-}" ]]; then
    echo "missing value for --tenant" >&2
    exit 1
  fi
  Tenant="$2"
fi

PinFile="$DesktopRoot/upstream-pin.txt"
if [[ ! -f "$PinFile" ]]; then
  echo "missing $PinFile" >&2
  exit 1
fi

tag=""
commit=""
url=""
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line#$'\ufeff'}"
  key="${line%%=*}"
  value="${line#*=}"
  case "$key" in
    tag) tag="$value" ;;
    commit) commit="$value" ;;
    url) url="$value" ;;
  esac
done < "$PinFile"
if [[ -z "$tag" || -z "$commit" || -z "$url" ]]; then
  echo "upstream-pin.txt has no tag, commit, or url" >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "git is required." >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required (^22.19.0 or >=24)." >&2
  exit 1
fi

node_version="$(node -v | sed 's/^v//')"
node_major="${node_version%%.*}"
node_rest="${node_version#*.}"
node_minor="${node_rest%%.*}"
node_ok=0
if [[ "$node_major" -ge 24 ]]; then
  node_ok=1
elif [[ "$node_major" -eq 22 && "$node_minor" -ge 19 ]]; then
  node_ok=1
fi
if [[ "$node_ok" -ne 1 ]]; then
  echo "Node.js $(node -v) is too old. Install ^22.19.0 or >=24, then run this script again." >&2
  exit 1
fi
echo "node $(node -v)"

# Bake the tenant before shell sync. DMG and zip names are
# zr-dsh-<tenant>-${version}-... Unsigned macOS keeps DSH_DESKTOP_APP_ID from
# apply-tenant (see desktop-package-environment.mjs) so tenants do not share
# one Electron bundle id / userData.
apply_script="$DesktopRoot/shell/apps/desktop/scripts/apply-tenant.mjs"
if [[ -n "$Tenant" ]]; then
  apply_out="$(node "$apply_script" --tenant "$Tenant")"
else
  apply_out="$(node "$apply_script")"
fi
while IFS= read -r line || [[ -n "${line:-}" ]]; do
  case "$line" in
    DSH_DESKTOP_TENANT=*|DSH_DESKTOP_APP_ID=*|DSH_DESKTOP_PRODUCT_NAME=*|ZR_DSH_MARKET_BASE=*|ZR_MOM_UPDATE_FEED_BASE=*)
      export "$line"
      ;;
  esac
done <<< "$apply_out"
for key in DSH_DESKTOP_TENANT DSH_DESKTOP_APP_ID DSH_DESKTOP_PRODUCT_NAME ZR_DSH_MARKET_BASE ZR_MOM_UPDATE_FEED_BASE; do
  if [[ -z "${!key:-}" ]]; then
    echo "apply-tenant did not print $key" >&2
    exit 1
  fi
done
echo "tenant: $DSH_DESKTOP_TENANT"
echo "product: $DSH_DESKTOP_PRODUCT_NAME"

node "$RepoRoot/scripts/check-skill-sync.mjs"

if [[ ! -d "$BuildRoot/.git" ]]; then
  if [[ -e "$BuildRoot" ]]; then
    echo "$BuildRoot exists but is not a git checkout. Move that folder aside, then run this script again." >&2
    exit 1
  fi
  echo "cloning $tag into $BuildRoot"
  git clone --depth 1 --branch "$tag" "$url" "$BuildRoot"
fi

head="$(git -C "$BuildRoot" rev-parse HEAD)"
if [[ "$head" != "$commit" ]]; then
  echo "$BuildRoot HEAD is $head, expected $commit (tag $tag)." >&2
  exit 1
fi

printf '%s\n' "$RepoRoot" > "$BuildRoot/.dsh-mom-root"

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}"
export ELECTRON_BUILDER_BINARIES_MIRROR="${ELECTRON_BUILDER_BINARIES_MIRROR:-https://npmmirror.com/mirrors/electron-builder-binaries/}"
export DSH_DESKTOP_NPM_REGISTRY="${DSH_DESKTOP_NPM_REGISTRY:-https://registry.npmmirror.com}"
export DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS="${DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS:-1800000}"

node "$DesktopRoot/shell/apps/desktop/scripts/apply-product-overlay.mjs"

if [[ ! -f "$BuildRoot/node_modules/.modules.yaml" ]]; then
  echo "installing desktop dependencies"
  corepack enable
  corepack prepare pnpm@11.28.5 --activate
  (
    cd "$BuildRoot"
    corepack pnpm install --frozen-lockfile \
      --registry "$DSH_DESKTOP_NPM_REGISTRY" \
      --fetch-timeout 300000 \
      --fetch-retries 5 \
      --network-concurrency 16
  )
fi

# 公司插件（@zhongruan/*）一律由插件市场装进 profile，不随应用打包。
# 安装目录里的旧副本会先于 profile 被解析，导致市场把已是最新的插件永远显示为“可更新”。
# 这里只打上游桌面端；插件依赖由 profile 自己的 .npmrc + pnpm 负责。

case "$(uname -m)" in
  x86_64) script_target="mac:x64"; artifact_target="mac-x64" ;;
  arm64) script_target="mac:arm64"; artifact_target="mac-arm64" ;;
  *)
    echo "unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

python3 "$DesktopRoot/prefetch-macos-runtime.py" "$BuildRoot" "$artifact_target"

# Installer PNGs land in the product shell. The package command syncs that
# shell again, so the build tree picks up this tenant's title.
node "$DesktopRoot/shell/apps/desktop/scripts/render-installer-brand.mjs"

# 未签名 macOS 构建只认 --build-version 参数；环境变量会被打包进程回退成产品版本。
# macOS 自带 bash 3.2：空数组 "${arr[@]}" 在 set -u 下会报 unbound variable，所以按条件分开调用。
(
  cd "$BuildRoot"
  if [[ -n "${DSH_DESKTOP_BUILD_VERSION:-}" ]]; then
    corepack pnpm run "package:desktop:${script_target}:unsigned" -- --build-version "$DSH_DESKTOP_BUILD_VERSION"
  else
    corepack pnpm run "package:desktop:${script_target}:unsigned"
  fi
)

artifact_dir="$BuildRoot/apps/desktop/.desktop-build/targets/${artifact_target}/unsigned-artifacts"
tenant_id="$(printf '%s' "${DSH_DESKTOP_TENANT}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
dmg="$(find "$artifact_dir" -maxdepth 1 -type f -name "zr-dsh-${tenant_id}-*-${artifact_target}-unsigned.dmg" | sort | tail -n 1)"
if [[ -z "$dmg" ]]; then
  echo "unsigned DMG was not produced in $artifact_dir for tenant $tenant_id" >&2
  exit 1
fi

# The DMG is for manual installs; the ZIP is what the in-app updater downloads.
# Derive the published version from the artifact name so the feed can never claim
# a version the installer does not carry. Tenant stays outside the version.
dmg_base="$(basename "$dmg" .dmg)"
prefix="zr-dsh-${tenant_id}-"
suffix="-${artifact_target}-unsigned"
if [[ "$dmg_base" != "${prefix}"*"${suffix}" ]]; then
  echo "cannot derive version from $dmg_base" >&2
  exit 1
fi
version="${dmg_base#"$prefix"}"
version="${version%"$suffix"}"
if [[ -z "$version" || "zr-dsh-${tenant_id}-${version}-${artifact_target}-unsigned" != "$dmg_base" ]]; then
  echo "cannot derive version from $dmg_base" >&2
  exit 1
fi

app="$(find "$artifact_dir" -maxdepth 3 -type d -name '*.app' -exec ls -td {} + 2>/dev/null | head -n 1)"
if [[ -z "$app" ]]; then
  echo "unsigned .app bundle was not produced in $artifact_dir" >&2
  exit 1
fi

mkdir -p "$RepoRoot/dist"
cp -f "$dmg" "$RepoRoot/dist/"
echo "installer: $RepoRoot/dist/$(basename "$dmg")"

zip="$RepoRoot/dist/$dmg_base.zip"
rm -f "$zip"
ditto -c -k --sequesterRsrc --keepParent "$app" "$zip"
echo "update package: $zip"

node "$DesktopRoot/update-feed.mjs" \
  --platform macos \
  --version "$version" \
  --artifact "$zip" \
  --out "$RepoRoot/dist"

# Leave the product shell on the default jxzr bake so CI and later edits do not
# inherit a one-off package tenant. The just-built installer already embeds its tenant.
node "$apply_script" --tenant jxzr >/dev/null
# apply-tenant does not redraw installer PNGs; restore the default jxzr sidebar.
DSH_DESKTOP_TENANT=jxzr node "$DesktopRoot/shell/apps/desktop/scripts/render-installer-brand.mjs"
node "$DesktopRoot/shell/apps/desktop/scripts/apply-product-overlay.mjs"
echo "restored default tenant bake: jxzr"
