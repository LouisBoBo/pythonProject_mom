# 桌面壳构建期多租户 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 用项目内租户清单 + `.env` 的 `DSH_DESKTOP_TENANT` 在构建期锁定单一租户，打出「一包一家」的产品壳（标题、logo、企业编码、插件市场上游、数据目录、安装包名全部一致），登录接口保持不变。

> **实施更正（2026-12-09）：** 租户码为 `szzr|jxzr|jxdt`（鼎泰是 `jxdt` 不是 `jxdr`）。缺省 `jxzr`。首版 logo / `marketBase` / 更新 feed **三家暂共用**现网值，后续只改 `catalog.shared.mjs`。`jxzr` 数据目录保持 `%LOCALAPPDATA%\ZR_DSH\dsh-home`，`appId` 保持 `local.dsh.mom.desktop`。

**架构：** 租户配置是唯一真相源。开发时从项目 `.env` 读租户 id；打包时把同一配置烤进桌面壳生成文件与 electron-builder 元数据。运行时装好的安装包**不再**读仓库 `.env`。登录仍走现有 `loginWithGateway`，只是企业下拉取消，固定当前租户的 `enterpriseKey` / CID。插件市场本地桥不变，上游 `ZR_DSH_MARKET_BASE` 按租户烤死；每家租户由运维单独提供一套 `plugins.json` + npm 目录，互不混用。

**技术栈：** TypeScript、Vitest、Electron 桌面壳（`desktop/shell`）、PowerShell/Bash 打包脚本、公司插件市场桥 `scripts/company-market-bridge.mjs`

**不做（本计划明确排除）：**

- 运行时切换租户 / 一包多家皮肤
- 改登录 REST 路径或网关协议
- 改插件安装 / 卸载 / 更新生命周期（已冻结，见 `.cursor/rules/plugin-lifecycle-frozen.mdc`）
- 在本仓库改 `@zhongruan/*` 插件业务逻辑
- 服务端代建市场目录（客户端只约定 URL；运维按附录自建）

---

## 规格锁定（实现前先对齐）

| 项 | 约定 |
| --- | --- |
| 环境变量 | `DSH_DESKTOP_TENANT`，取值 `szzr` \| `jxzr` \| `jxdt` |
| 租户 | `szzr` 深圳中软；`jxzr` 江西中软；`jxdt` 龙南鼎泰 |
| 旧键迁移 | 删除登录卡上的 `jsry`（江苏软云）、`qhzr`（前海中软）；不再作为可选企业 |
| 一包一家 | 登录无企业下拉；企业编码固定为当前租户 |
| 登录 API | 仍 `loginWithGateway`；有 CID 时 body 带 `Enterprise` |
| 插件市场 | 每租户字段独立；**首版三家暂共用现网** `…/dsh-plugins/`，后续再改 catalog |
| logo | **首版三家暂共用**现有 `login-logo.svg` / `mom-logo.png`，后续再换 |
| 默认租户 | 未设置 `DSH_DESKTOP_TENANT` 时默认 `jxzr`；未知值仍抛错 |
| 江西兼容 | `jxzr` 的数据目录保持 `%LOCALAPPDATA%\ZR_DSH\dsh-home`；`appId` 保持 `local.dsh.mom.desktop` |
| 配置入口 | 开发读项目 `.env`；打包读同一变量（可用脚本参数覆盖）并烤进产物 |
| 壳正本 | 只改 `desktop/shell`；新文件写入 `desktop/shell-manifest.txt`；验证前 `shell-sync.ps1 -Mode apply` |
| 产物 | Windows / macOS 安装包最终落到本仓库 `dist/`，文件名带租户 id |

**`.env` 示例（写入 `.env.example`，真实值写 `.env`）：**

```env
# szzr=深圳中软  jxzr=江西中软  jxdt=龙南鼎泰；缺省=jxzr
DSH_DESKTOP_TENANT=jxzr
```

**非法：** 未知租户 id 抛错退出。**缺失：** 默认 `jxzr`（保证现有未配该键的环境行为不变）。

---

## 文件结构

| 文件 | 职责 |
| --- | --- |
| `desktop/shell/apps/desktop/src/tenants/types.ts` | 租户配置类型 |
| `desktop/shell/apps/desktop/src/tenants/catalog.ts` | 三家租户清单（标题、logo 路径、CID、marketBase、appId、数据目录段、更新 feed） |
| `desktop/shell/apps/desktop/src/tenants/resolve.ts` | 从 env / `.env` 解析 `DSH_DESKTOP_TENANT`，返回唯一租户 |
| `desktop/shell/apps/desktop/src/tenants/active.ts` | 运行时导出「当前烤进的租户」（由生成文件或 catalog+env 解析） |
| `desktop/shell/apps/desktop/src/tenants/active.generated.ts` | **构建生成**（可提交默认 `jxzr` 副本，打包前覆盖） |
| `desktop/shell/apps/desktop/scripts/apply-tenant.mjs` | 读租户 → 写 `active.generated.ts`、同步品牌资源、导出打包环境变量 |
| `desktop/shell/apps/desktop/src/login-enterprises.ts` | 改为单租户：列表长度 1，默认键来自 active tenant |
| `desktop/shell/apps/desktop/src/locale.ts` | `welcomeTitle` 等取自 active tenant |
| `desktop/shell/apps/desktop/src/client/WelcomePage.tsx` | 去掉企业下拉；logo 用租户资源；标题用 locale |
| `desktop/shell/apps/desktop/src/web-document.ts` | 启动 HTML 字标取自 active tenant |
| `desktop/shell/packages/client/web/src/boot-page.ts` | Host 启动字标：改为可读注入或与桌面生成资源一致（见任务 5） |
| `desktop/shell/apps/desktop/src/paths.ts` | `zrDesktopHome()` 按租户隔离数据目录 |
| `desktop/shell/apps/desktop/src/company-market.ts` / `main.ts` | 启动桥时注入租户 `ZR_DSH_MARKET_BASE` |
| `desktop/shell/apps/desktop/src/mom-update-feed.ts` | 默认 feed 基址可按租户覆盖 |
| `desktop/shell/apps/desktop/scripts/electron-builder-config.mjs` | `productName` / `appId` / `artifactName` 带租户 |
| `desktop/shell/apps/desktop/scripts/render-installer-brand.mjs` | 安装包品牌文案与 logo 取自租户 |
| `desktop/shell/apps/desktop/scripts/smoke-packaged-runtime.ts` | 冒烟产品名跟租户 |
| `desktop/package-windows.ps1` / `desktop/package-macos.sh` | 打包前 `apply-tenant`；产物名含租户 id |
| `desktop/update-feed.mjs` | 发布路径可按租户分子目录（可选，与 catalog 的 `updateFeedBase` 对齐） |
| `.env.example` | 文档化 `DSH_DESKTOP_TENANT` |
| `desktop/shell-manifest.txt` | 登记所有新增壳文件 |
| `desktop/shell/apps/desktop/tests/tenants*.spec.ts` 等 | 解析、单租户登录 UI、打包注入回归 |

**品牌资源目录（建议）：**

```text
desktop/shell/apps/desktop/tenants-assets/
  szzr/login-logo.svg  icon.png  …
  jxzr/…
  jxdt/…
```

当前缺的 logo 先用现有 `mom-logo` / `welcome-brand` 占位，清单里写清路径；换正式图只替换资源文件，不改代码。

---

## 租户清单字段（`catalog.ts` 契约）

```ts
export type TenantId = 'szzr' | 'jxzr' | 'jxdt'

export interface TenantConfig {
  readonly id: TenantId
  /** 登录卡 / 窗口 / 安装包显示名，如「江西中软工作助手」 */
  readonly title: string
  /** 短名，如「江西中软」——安装包侧栏两行文案可用 */
  readonly shortName: string
  /** 登录 Enterprise 键；与 id 相同 */
  readonly enterpriseKey: TenantId
  /** 十进制企业 CID；未知时 ''，可用 ZR_ENTERPRISE_CID_<ID大写> 覆盖 */
  readonly enterpriseCid: string
  /** 公司插件市场上游根，末尾无斜杠也可；桥会规范化 */
  readonly marketBase: string
  /** electron-builder appId，三家必须互不相同 */
  readonly appId: string
  /** %LOCALAPPDATA%\ZR_DSH\<dataDirSegment>\dsh-home */
  readonly dataDirSegment: string
  /** 安装包 / 更新 feed 建议基址；可与现网共主机但分路径 */
  readonly updateFeedBase: string
  /** 相对 tenants-assets 的登录 logo */
  readonly loginLogo: string
}
```

**首版建议默认值（CID / 正式市场 URL 由运维填实后再改 catalog）：**

| id | title | marketBase（示例） | appId（示例） | dataDirSegment |
| --- | --- | --- | --- | --- |
| `szzr` | 深圳中软工作助手 | `https://175.178.238.31:8443/dsh-plugins-szzr` | `com.zhongruan.dsh.szzr` | `szzr` |
| `jxzr` | 江西中软工作助手 | `https://175.178.238.31:8443/dsh-plugins-jxzr` | `com.zhongruan.dsh.jxzr` | `jxzr` |
| `jxdt` | 龙南鼎泰工作助手 | `https://175.178.238.31:8443/dsh-plugins-jxdt` | `com.zhongruan.dsh.jxdt` | `jxdt` |

> 现网若仍只有 `…/dsh-plugins/`，江西包可暂指向旧地址；深圳 / 鼎泰必须等运维建好独立目录后再打正式包，否则会「皮是新的、市场还是江西的」。

---

### 任务 1：租户类型、清单与解析器

**文件：**
- 创建：`desktop/shell/apps/desktop/src/tenants/types.ts`
- 创建：`desktop/shell/apps/desktop/src/tenants/catalog.ts`
- 创建：`desktop/shell/apps/desktop/src/tenants/resolve.ts`
- 创建：`desktop/shell/apps/desktop/tests/tenants-resolve.spec.ts`
- 修改：`desktop/shell-manifest.txt`（登记新文件）

- [ ] **步骤 1：编写失败的解析测试**

```ts
import { resolveTenantId, resolveTenant, TENANT_ENV_KEY } from '../src/tenants/resolve.ts'
import { TENANTS } from '../src/tenants/catalog.ts'

it('reads DSH_DESKTOP_TENANT and returns catalog row', () => {
  expect(resolveTenant({ [TENANT_ENV_KEY]: 'jxzr' }).id).toBe('jxzr')
  expect(resolveTenant({ [TENANT_ENV_KEY]: ' szzr ' }).title).toContain('深圳')
})

it('rejects missing or unknown tenant', () => {
  expect(() => resolveTenant({})).toThrow(/DSH_DESKTOP_TENANT/)
  expect(() => resolveTenant({ [TENANT_ENV_KEY]: 'jsry' })).toThrow(/unknown/i)
})

it('catalog covers exactly szzr jxzr jxdt', () => {
  expect(Object.keys(TENANTS).sort()).toEqual(['jxdt', 'jxzr', 'szzr'])
})
```

- [ ] **步骤 2：运行测试确认失败**

```powershell
cd desktop/shell/apps/desktop
pnpm exec vitest run tests/tenants-resolve.spec.ts
```

预期：FAIL（模块不存在）

- [ ] **步骤 3：实现 types / catalog / resolve**

`resolve.ts` 要点：

- `TENANT_ENV_KEY = 'DSH_DESKTOP_TENANT'`
- `resolveTenantId(env)`：trim、小写；仅接受三枚 id
- `resolveTenant(env)`：返回 `TENANTS[id]`
- 可选：`readTenantIdFromDotEnv(body: string)` 复用 `model-gateway.ts` 里读单键的方式（或抽一小段只读该键），供 `apply-tenant.mjs` / 开发启动使用
- **禁止**默认 `jxzr` 回落

- [ ] **步骤 4：运行测试确认通过**

```powershell
pnpm exec vitest run tests/tenants-resolve.spec.ts
```

预期：PASS

- [ ] **步骤 5：登记 manifest 并 commit（仅当用户要求提交时）**

把新路径追加进 `desktop/shell-manifest.txt`。

---

### 任务 2：构建期 `apply-tenant` + `active.generated.ts`

**文件：**
- 创建：`desktop/shell/apps/desktop/src/tenants/active.generated.ts`（默认内容对应 `jxzr`，文件头注明「由 apply-tenant 覆盖」）
- 创建：`desktop/shell/apps/desktop/src/tenants/active.ts`（`export { activeTenant } from './active.generated.ts'`）
- 创建：`desktop/shell/apps/desktop/scripts/apply-tenant.mjs`
- 创建：`desktop/shell/apps/desktop/tests/apply-tenant.spec.mjs`（或对生成结果的节点脚本断言）
- 修改：`.env.example`

- [ ] **步骤 1：规定生成文件形状**

```ts
/** GENERATED by scripts/apply-tenant.mjs — do not edit by hand. */
import type { TenantConfig } from './types.ts'

export const activeTenant = {
  id: 'jxzr',
  title: '江西中软工作助手',
  shortName: '江西中软',
  enterpriseKey: 'jxzr',
  enterpriseCid: '',
  marketBase: 'https://175.178.238.31:8443/dsh-plugins-jxzr',
  appId: 'com.zhongruan.dsh.jxzr',
  dataDirSegment: 'jxzr',
  updateFeedBase: 'https://175.178.238.31:8443/dsh-mom-desktop-jxzr/',
  loginLogo: 'tenants-assets/jxzr/login-logo.svg',
} as const satisfies TenantConfig
```

- [ ] **步骤 2：实现 `apply-tenant.mjs`**

行为：

1. 解析 CLI：`--tenant <id>` 优先；否则 `process.env.DSH_DESKTOP_TENANT`；否则读仓库根 `.env` 中该键
2. 查 catalog（可用 JSON 旁路或把 catalog 提成 `.mjs` 共享；**不要**在两处手写三份名单）
3. 写 `active.generated.ts`
4. 将 `tenants-assets/<id>/login-logo.svg` 复制到登录页实际引用路径（例如 `renderer/assets/login-logo.svg` 或 welcome 构建已用路径）
5. 向 stdout 打印 `TENANT=jxzr` 等，便于打包脚本 `Set-Item env:...`
6. 未知租户 → `process.exit(1)`

- [ ] **步骤 3：`.env.example` 增加注释与示例键**

- [ ] **步骤 4：本地验证**

```powershell
node desktop/shell/apps/desktop/scripts/apply-tenant.mjs --tenant szzr
# 检查 active.generated.ts 的 id 为 szzr
node desktop/shell/apps/desktop/scripts/apply-tenant.mjs --tenant nope
# 退出码非 0
```

- [ ] **步骤 5：开发启动约定**

在现有桌面开发入口（如 `scripts/dev.ts` 或 prepare 流程）最前调用 `apply-tenant`，保证改 `.env` 后重启即换皮。若开发入口不便改，则文档要求开发前手动执行一次。

---

### 任务 3：单租户登录（企业列表与 CID）

**文件：**
- 修改：`desktop/shell/apps/desktop/src/login-enterprises.ts`
- 修改：`desktop/shell/apps/desktop/tests/login-enterprises.spec.ts`
- 修改：`desktop/shell/apps/desktop/src/client/WelcomePage.tsx`
- 修改：`desktop/shell/apps/desktop/tests/welcome-renderer.client.spec.tsx`
- 修改：依赖 `jsry`/`qhzr` 的其它测试（`local-login.spec.ts`、`model-gateway.spec.ts`、`welcome-startup.spec.ts` 等）

- [ ] **步骤 1：改写 `login-enterprises.ts` 契约**

```ts
import { activeTenant } from './tenants/active.ts'

export const LOGIN_ENTERPRISES = [
  { key: activeTenant.enterpriseKey, label: activeTenant.shortName },
] as const

export type LoginEnterpriseKey = typeof activeTenant.enterpriseKey
export const DEFAULT_ENTERPRISE_KEY: LoginEnterpriseKey = activeTenant.enterpriseKey

const ENTERPRISE_CIDS: Readonly<Record<string, string>> = {
  [activeTenant.enterpriseKey]: activeTenant.enterpriseCid,
}

// env 覆盖名：ZR_ENTERPRISE_CID_JXZR / _SZZR / _jxdt
```

保留 `enterpriseCid(key, env)`：env 覆盖 > catalog 内嵌 CID。`normalizeEnterpriseKey`：非当前租户键一律落到 `DEFAULT_ENTERPRISE_KEY`（不再识别旧 `jsry`/`qhzr`）。

- [ ] **步骤 2：WelcomePage 去掉下拉**

- 删除 `enterpriseOpen` / `<ul className="ent-menu">` 及相关样式依赖（若仅此处使用可留 CSS 无妨）
- 「企业编码」展示为只读文本：`activeTenant.shortName`（或 disabled 单值）
- `submitLogin` 始终传 `enterpriseKey: DEFAULT_ENTERPRISE_KEY`
- logo：`<img src={租户 login logo 的打包路径} />`

- [ ] **步骤 3：更新测试**

- `welcome-renderer`：断言标题为当前 `activeTenant.title`；**不**再断言三家下拉选项
- `login-enterprises.spec.ts`：去掉 `qhzr`/`jsry` 用例；改为「未知键 → 当前租户」「CID env 覆盖」
- 全库把测试里的 `qhzr`/`jsry` 登录键改为当前默认租户键

- [ ] **步骤 4：跑相关测试**

```powershell
pnpm exec vitest run tests/login-enterprises.spec.ts tests/welcome-renderer.client.spec.tsx tests/local-login.spec.ts
```

预期：PASS

---

### 任务 4：文案与启动品牌接线

**文件：**
- 修改：`desktop/shell/apps/desktop/src/locale.ts`（`welcomeTitle` / `welcomeBrand` / `welcomeTaglineBrand` ← `activeTenant.title`）
- 修改：`desktop/shell/apps/desktop/src/web-document.ts`（`STARTUP_MARKUP` 字标）
- 修改：`desktop/shell/packages/client/web/src/boot-page.ts`（见下）
- 修改：对应 client web 测试 `boot-page.client.spec.ts`

- [ ] **步骤 1：locale / web-document 改读 `activeTenant.title`**

不要再写死「江西中软工作助手」字符串（测试夹具除外）。

- [ ] **步骤 2：处理 `boot-page.ts`**

优先顺序（选一种，写进 PR 说明）：

1. **推荐：** `BootPage` 构造接受可选 `wordmark: string`，桌面/Host 启动处传入 `activeTenant.title`；默认参数仍为现标题以免其它调用方崩。
2. 若启动路径无法传参：由 `apply-tenant.mjs` 用简单替换写入该文件中的字面量（丑，但与「烤进包」一致）。优先试方案 1。

- [ ] **步骤 3：跑测试**

```powershell
pnpm exec vitest run tests/welcome-renderer.client.spec.tsx
# 以及 packages/client/web 下 boot-page 测试
```

---

### 任务 5：数据目录与 appId 隔离

**文件：**
- 修改：`desktop/shell/apps/desktop/src/paths.ts`
- 修改：`desktop/shell/apps/desktop/scripts/electron-builder-config.mjs`
- 修改：`desktop/shell/apps/desktop/scripts/desktop-release-environment.mjs`（若在壳清单内；否则在 overlay 能改到的 resolve 点注入 `DSH_DESKTOP_APP_ID`）
- 测试：为 `zrDesktopHome` 增加单测或扩展现有 paths 测试

- [ ] **步骤 1：隔离 profile 根**

```ts
import { activeTenant } from './tenants/active.ts'

export function zrDesktopHome(): string {
  const local = process.env.LOCALAPPDATA
  const root = local !== undefined && local.trim().length > 0 ? local : join(homedir(), 'AppData', 'Local')
  return join(root, 'ZR_DSH', activeTenant.dataDirSegment, 'dsh-home')
}
```

这样同一台机器可并行安装深圳 / 江西包而不共用 profile、插件与登录态。

- [ ] **步骤 2：appId / productName**

- `electron-builder-config.mjs`：`productName: activeTenant.title`（打包前已 `apply-tenant`，或从 env `DSH_DESKTOP_PRODUCT_NAME` 读）
- `artifactName` 建议：`zr-dsh-${tenant}-\${version}-\${os}-\${arch}${suffix}.\${ext}`（tenant 在 apply 时写入 env `DSH_DESKTOP_TENANT`）
- `resolveDesktopAppId`：优先 `activeTenant.appId` / env，保证三家不同

- [ ] **步骤 3：冒烟常量**

`smoke-packaged-runtime.ts` 的 `PRODUCT_NAME` 改为读生成配置或 env，避免写死江西。

---

### 任务 6：插件市场按租户烤上游

**文件：**
- 修改：`desktop/shell/apps/desktop/src/company-market.ts`
- 修改：`desktop/shell/apps/desktop/src/main.ts`（`startCompanyMarketBridge` 调用处）
- 修改：`scripts/company-market-bridge.mjs`（已支持 `ZR_DSH_MARKET_BASE`，一般**只需传 env**）
- 测试：`desktop/shell/apps/desktop/tests/company-market.spec.ts`（若有桥启动相关断言则补「会带上 MARKET_BASE」）

- [ ] **步骤 1：启动桥时注入**

在 `startCompanyMarketBridge` 的 `spawn` env 中增加：

```js
ZR_DSH_MARKET_BASE: activeTenant.marketBase,
```

不要改本地 `COMPANY_MARKET_INDEX`（仍 `http://127.0.0.1:13090/index.json`）。Host / Discover 仍只认本地 index。

- [ ] **步骤 2：锁文件 rewrite 主机**

现有 `COMPANY_LOCK_TARBALL` 只匹配 `175.178.238.31` 旧路径。确认按租户分目录后 tarball URL 仍落在同一主机或扩展正则，避免卸载/更新时锁文件指回错误市场。若新市场 path 仅是 `/dsh-plugins-jxzr/npm/`，扩展替换规则覆盖 `dsh-plugins(?:-[a-z0-9]+)?`。

- [ ] **步骤 3：文档约定**

在本计划附录中写清运维必须为每个租户提供：

- `GET {marketBase}/plugins.json`
- `GET {marketBase}/npm/**`

与 [`2026-11-11-mom-server-phase2-api.md`](./2026-11-11-mom-server-phase2-api.md) 第二期契约一致，仅根路径不同。

---

### 任务 7：安装包品牌图与打包脚本

**文件：**
- 修改：`desktop/shell/apps/desktop/scripts/render-installer-brand.mjs`
- 修改：`desktop/package-windows.ps1`
- 修改：`desktop/package-macos.sh`
- 修改：`desktop/update-feed.mjs`（若 feed 按租户分目录）
- 资源：`desktop/shell/apps/desktop/tenants-assets/{szzr,jxzr,jxdt}/…`

- [ ] **步骤 1：`render-installer-brand.mjs` 读 active 租户**

- `name` ← `activeTenant.title`
- 侧栏两行 ← 拆 `shortName` 或固定「短名」+「工作助手」
- logo ← 租户 png/svg（经 sharp）

- [ ] **步骤 2：`package-windows.ps1`**

在 `prepare-windows.ps1` / 正式 `pnpm run package:…` 之前：

```powershell
param(
  [string]$Tenant = $env:DSH_DESKTOP_TENANT
)
# 若仍空，apply-tenant 自己读仓库 .env
$apply = Join-Path $DesktopRoot 'shell\apps\desktop\scripts\apply-tenant.mjs'
if ($Tenant) { & node $apply --tenant $Tenant } else { & node $apply }
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:DSH_DESKTOP_TENANT = ... # 与生成文件一致
```

产物复制到 `dist/` 后，文件名必须能区分租户，例如：

`zr-dsh-jxzr-0.2.1-win-x64-unsigned.exe`

（若 electron-builder `artifactName` 已含租户，则 `Copy-Item` 保持原名即可。）

- [ ] **步骤 3：`package-macos.sh` 同等处理**

- [ ] **步骤 4：更新 feed（建议）**

每租户独立 `updateFeedBase`，避免江西包升级拉到深圳包。`mom-update-feed.ts` 默认值改为 `activeTenant.updateFeedBase`；`update-feed.mjs` 上传目录与之对应。

- [ ] **步骤 5：冻结区检查**

改动 diff 不得触碰插件安装/卸载/更新弹框与 `applyInstalledPlugins` 时序（见 workspace rule）。本任务只动品牌与打包入口。

---

### 任务 8：全量回归与验收清单

- [ ] **步骤 1：单元 / 组件测试**

```powershell
cd C:\dsh-src   # 或 shell 测试实际工作目录；先 shell-sync apply
# 至少：
pnpm exec vitest run apps/desktop/tests/tenants-resolve.spec.ts
pnpm exec vitest run apps/desktop/tests/login-enterprises.spec.ts
pnpm exec vitest run apps/desktop/tests/welcome-renderer.client.spec.tsx
pnpm exec vitest run apps/desktop/tests/company-market.spec.ts
pnpm exec vitest run apps/desktop/tests/model-gateway.spec.ts
```

- [ ] **步骤 2：开发态换租户手测**

1. `.env` 设 `DSH_DESKTOP_TENANT=szzr` → 执行 apply-tenant → 启动桌面  
2. 登录页标题 / logo / 企业只读为深圳；无三家下拉  
3. 改为 `jxdt` 重复一次  
4. 登录仍打同一网关；网络面板可见 `Enterprise`（CID 已配置时）

- [ ] **步骤 3：打包手测（至少一家完整包）**

```powershell
# 仓库根
$env:DSH_DESKTOP_TENANT='jxzr'
powershell -File desktop\package-windows.ps1
```

验收：

- [ ] `dist/` 下安装包文件名含 `jxzr`
- [ ] 安装后窗口标题与登录品牌为江西
- [ ] `%LOCALAPPDATA%\ZR_DSH\jxzr\dsh-home` 存在（或文档所写路径）
- [ ] 插件市场 Discover 拉的是江西 `marketBase`（桥日志或上游抓包）
- [ ] 不出现自动重启 / 系统「服务版本变化」框（生命周期冻结回归）

- [ ] **步骤 4：换租户再打一包冒烟（建议 `szzr`）**

确认 `appId` / 数据目录不同，可与江西包共存。

- [ ] **步骤 5：sync 纪律**

改动只在 `desktop/shell`；结束后若在 `C:\dsh-src` 验证过，以 MOM 仓为准，必要时 `shell-sync.ps1 -Mode capture` 收回误改。

---

## 附录 A：服务端 / 运维前置（客户端不代替做）

每租户单独市场，推荐静态布局：

```text
https://<host>:8443/dsh-plugins-szzr/plugins.json
https://<host>:8443/dsh-plugins-szzr/npm/...
https://<host>:8443/dsh-plugins-jxzr/plugins.json
https://<host>:8443/dsh-plugins-jxzr/npm/...
https://<host>:8443/dsh-plugins-jxdt/plugins.json
https://<host>:8443/dsh-plugins-jxdt/npm/...
```

升级 feed（若启用）：

```text
https://<host>:8443/dsh-mom-desktop-szzr/latest-windows.json
https://<host>:8443/dsh-mom-desktop-jxzr/...
https://<host>:8443/dsh-mom-desktop-jxdt/...
```

企业 CID：把真实十进制值写入 `catalog.ts` 的 `enterpriseCid`，或在构建环境提供 `ZR_ENTERPRISE_CID_SZZR` 等。

---

## 附录 B：风险与决策

| 风险 | 处理 |
| --- | --- |
| 装好的包读不到仓库 `.env` | 必须 `apply-tenant` 烤进 `active.generated.ts` 与 builder 元数据 |
| 三家共用 `%LOCALAPPDATA%\ZR_DSH\dsh-home` | 用 `dataDirSegment` 隔离 |
| 三家共用同一 `appId` | catalog 强制不同 `appId` |
| 市场 URL 未建好就打包 | 允许 catalog 占位，但正式交付前必须换成真实可访问根 |
| 旧用户已装「江西」且数据在旧路径 | 江西首版可做一次性迁移：若新路径空且旧 `ZR_DSH\dsh-home` 存在则读旧路径（**可选**，默认不做，避免隐式串租户；若做，仅 `jxzr` 且写进任务 5 附加步骤） |
| 误改插件生命周期 | Code review 对照 frozen rule；本计划文件列表不含那些路径 |

---

## 附录 C：建议实现顺序（依赖）

```text
任务1 清单+解析
  → 任务2 apply-tenant + generated
    → 任务3 登录单租户
    → 任务4 文案/启动品牌
    → 任务5 路径/appId
    → 任务6 市场上游
    → 任务7 安装品牌+打包脚本
      → 任务8 回归验收
```

任务 3–6 在任务 2 完成后可部分并行，但 PR 建议按上序合并，便于回滚。

---

## 自检（写计划后）

| 规格点 | 对应任务 |
| --- | --- |
| `.env` 的 `DSH_DESKTOP_TENANT` | 1、2、`.env.example` |
| 三家编码 szzr/jxzr/jxdt | 1 catalog |
| 标题/logo 主题 | 2 资源复制、3 Welcome、4 locale、7 installer |
| 登录接口不变 | 3 仅锁 enterpriseKey；不改 gateway URL |
| 一包一家 | 3 无下拉；2 烤进包 |
| 插件市场一一对应 | 6 + 附录 A |
| 打包选择租户 | 7 package-*.ps1/sh |
| 不碰插件装卸更新冻结区 | 不做 / 附录 B |

无「TODO / 待定」步骤占位；CID 与正式 `marketBase` 以 catalog 可编辑字段交付，首版允许空 CID + 示例 URL，并在附录标明运维填实责任。
