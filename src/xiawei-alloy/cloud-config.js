/* 夏伟合金业务 — 云服务接入配置（2026-12-09 开通）
 * 取值来源：workbuddy_cloud_service activate 返回的 publicConfig（可公开、随前端发布）。
 * 说明：endpoint 必须是本应用已发布的 https 域名；数据面按 Origin 精确校验，
 *       本地/内网地址不会命中云端，本地调试仍可用「账号登录」走本机账套。
 * 与纬坤寰宸进销平台不共用公钥、不共用数据表。 */
window.WB_CLOUD_CONFIG = {
  endpoint: 'https://xiawei-alloy-jxc.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_j9aRDY3GsJFzN02oIwxtEn_aDlgsc1Vj2ORw1wu5opRazc5GIYmfEEN',
  shareUrl: 'https://xiawei-alloy-jxc.app.workbuddy.host/?sharecode=UT3M6AYRCK'
};
