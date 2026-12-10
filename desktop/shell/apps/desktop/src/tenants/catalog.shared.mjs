/** Build-time tenant list. Logo stays shared until branded files land. */

/**
 * One plugin market root per tenant. jxzr keeps the legacy path so existing
 * clients keep working. Shared plugins must be published at the same version
 * to every market; do not fork versions per tenant.
 */
const JXZR_MARKET_BASE = 'https://175.178.238.31:8443/dsh-plugins'
const SZZR_MARKET_BASE = 'https://175.178.238.31:8443/dsh-plugins-szzr'
const JXDT_MARKET_BASE = 'https://175.178.238.31:8443/dsh-plugins-jxdt'

/**
 * Legacy jxzr feed root. szzr / jxdt publish under a sibling path so upgrades
 * cannot cross tenants even when the same host serves every package.
 */
const JXZR_UPDATE_FEED_BASE = 'https://175.178.238.31:8443/dsh-mom-desktop/'

/** Existing login mark. All tenants share it until branded files land. */
const SHARED_LOGIN_LOGO = 'assets/login-logo.svg'

export const TENANTS = {
  szzr: {
    id: 'szzr',
    title: '深圳中软工作助手',
    shortName: '深圳中软',
    enterpriseKey: 'szzr',
    enterpriseCid: '',
    marketBase: SZZR_MARKET_BASE,
    appId: 'local.dsh.mom.desktop.szzr',
    dataDirSegment: 'szzr',
    updateFeedBase: 'https://175.178.238.31:8443/dsh-mom-desktop-szzr/',
    loginLogo: SHARED_LOGIN_LOGO,
  },
  /** Legacy install: `%LOCALAPPDATA%\ZR_DSH\dsh-home`, app id used by `desktop/windows.env`. */
  jxzr: {
    id: 'jxzr',
    title: '江西中软工作助手',
    shortName: '江西中软',
    enterpriseKey: 'jxzr',
    enterpriseCid: '',
    marketBase: JXZR_MARKET_BASE,
    appId: 'local.dsh.mom.desktop',
    dataDirSegment: '',
    updateFeedBase: JXZR_UPDATE_FEED_BASE,
    loginLogo: SHARED_LOGIN_LOGO,
  },
  jxdt: {
    id: 'jxdt',
    title: '江西鼎泰工作助手',
    shortName: '江西鼎泰',
    enterpriseKey: 'jxdt',
    enterpriseCid: '',
    marketBase: JXDT_MARKET_BASE,
    appId: 'local.dsh.mom.desktop.jxdt',
    dataDirSegment: 'jxdt',
    updateFeedBase: 'https://175.178.238.31:8443/dsh-mom-desktop-jxdt/',
    loginLogo: SHARED_LOGIN_LOGO,
  },
}
