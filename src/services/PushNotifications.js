/**
 * Push FCM — ATRÁS DE FLAG DESLIGADA (KacNative.config.pushEnabled).
 * Só registra se: flag ligada + app nativo + plugin PushNotifications presente +
 * sessão ativa. Contrato assumido: POST /push/register {token, platform:'android'}.
 * Para ligar: google-services.json no android/, plugin @capacitor/push-notifications
 * e a rota no servidor — nenhum dos três é feito aqui.
 */
(function (root) {
  'use strict';
  var started = false;
  async function registerIfEnabled() {
    var N = root.KacNative;
    if (!N || !N.config.pushEnabled || !N.isNative() || started) return { registered: false, reason: 'flag-off-or-web' };
    var push = N.plugin('PushNotifications');
    if (!push || !push.requestPermissions || !push.register) return { registered: false, reason: 'plugin-absent' };
    started = true;
    try {
      var perm = await push.requestPermissions();
      if (!perm || perm.receive !== 'granted') return { registered: false, reason: 'permission-denied' };
      if (push.addListener) {
        push.addListener('registration', function (t) {
          if (root.apiService && t && t.value) root.apiService.post('/push/register', { token: t.value, platform: 'android' }).catch(function () {});
        });
        push.addListener('pushNotificationReceived', function () { try { root.dispatchEvent(new root.CustomEvent('kac:push-received')); } catch (_) {} });
      }
      await push.register();
      return { registered: true };
    } catch (e) { started = false; return { registered: false, reason: String(e && e.message || e) }; }
  }
  root.KacPush = { registerIfEnabled: registerIfEnabled };
  if (root.addEventListener) root.addEventListener('load', function () { setTimeout(registerIfEnabled, 2000); });
})(typeof window !== 'undefined' ? window : globalThis);
