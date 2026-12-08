/* 夏伟合金业务 - 独立账号模式配置
 * 本平台仅使用本地账号登录，业务数据落盘于本应用独立 data 目录，
 * 与纬坤寰宸进销平台不共用云端应用公钥、不共用数据表。
 * 云端 OAuth / 手机验证码通道已停用。 */
window.WB_CLOUD_CONFIG = {
  endpoint: '',
  oauthRelayBaseUrl: '',
  publishableKey: '',
  shareUrl: ''
};
