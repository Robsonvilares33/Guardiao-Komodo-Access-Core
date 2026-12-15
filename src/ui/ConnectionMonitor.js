/**
 * Indicador de disponibilidade da API.
 * Mantém o operador informado quando a conexão local é interrompida.
 */
(function () {
    const healthUrl = () => (window.KacNative ? window.KacNative.apiBase() : '/api') + '/health';
    let pending = 0, lastState = 'checking';

    function updateStatus(state, message) {
        lastState = state;
        const indicator = document.getElementById('apiStatus');
        if (!indicator) return;
        const full = pending > 0 ? message + ' · ' + pending + ' pendente(s) p/ sincronizar' : message;
        indicator.className = `api-status ${state}`;
        indicator.textContent = full;
        indicator.setAttribute('aria-label', full);
    }
    async function refreshPending() {
        try { pending = window.kacSync ? await window.kacSync.pendingCount() : 0; } catch (_) { pending = 0; }
        const indicator = document.getElementById('apiStatus');
        if (indicator && lastState !== 'checking') updateStatus(lastState, lastState === 'online' ? 'Sistema online' : 'Sem conexão');
    }

    async function checkConnection() {
        if (!navigator.onLine) {
            updateStatus('offline', 'Sem conexão');
            return false;
        }
        try {
            const response = await fetch(healthUrl(), { cache: 'no-store', credentials: window.KacNative && window.KacNative.isNative() ? 'omit' : 'same-origin' });
            const payload = await response.json();
            if (!response.ok || !payload.success || payload.data.status !== 'online') throw new Error('API indisponível');
            updateStatus('online', 'Sistema online');
            return true;
        } catch (error) {
            updateStatus('offline', 'Servidor indisponível');
            return false;
        }
    }

    window.komodoConnection = { check: checkConnection, refreshPending };
    window.addEventListener('online', checkConnection);
    window.addEventListener('offline', checkConnection);
    window.addEventListener('kac:sync-changed', refreshPending);
    window.addEventListener('kac:offline-queued', refreshPending);
    window.addEventListener('kac:offline-synced', refreshPending);
    document.addEventListener('DOMContentLoaded', () => {
        checkConnection(); refreshPending();
        window.setInterval(checkConnection, 30000);
    });
})();
