/** One desktop package is built for exactly one of these companies. */
export type TenantId = 'szzr' | 'jxzr' | 'jxdt'

/** Brand, market, and install identity baked into that package. */
export interface TenantConfig {
  readonly id: TenantId
  /** Window, login card, and installer title, e.g. 江西中软工作助手. */
  readonly title: string
  /** Short company name, e.g. 江西中软. */
  readonly shortName: string
  /** Login enterprise key. Same as {@link id}. */
  readonly enterpriseKey: TenantId
  /** Decimal enterprise CID. Empty until operations provides one. */
  readonly enterpriseCid: string
  /** Company plugin market root. */
  readonly marketBase: string
  /** electron-builder application id. `jxzr` must stay `local.dsh.mom.desktop`. */
  readonly appId: string
  /**
   * Directory segment under `%LOCALAPPDATA%\ZR_DSH`.
   * Empty keeps the legacy `ZR_DSH\dsh-home` path used by `jxzr`.
   */
  readonly dataDirSegment: string
  /** Installer and update feed base URL. */
  readonly updateFeedBase: string
  /** Login logo path. Shared across tenants until branded assets exist. */
  readonly loginLogo: string
}
