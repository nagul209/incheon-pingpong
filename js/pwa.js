// PWA Service Worker 등록 및 앱 설치 프롬프트 제어
(function initPWA() {
    let deferredInstallPrompt = null;

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js').catch((err) => {
                console.warn('Service Worker 등록 건너뜀:', err);
            });
        });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        const btn = document.getElementById('btn-pwa-install');
        if (btn) btn.classList.remove('hidden');
    });

    window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        const btn = document.getElementById('btn-pwa-install');
        if (btn) btn.classList.add('hidden');
    });

    window.installPwaApp = async function () {
        if (!deferredInstallPrompt) {
            alert('브라우저 메뉴에서 "홈 화면에 추가"를 선택해 앱처럼 설치할 수 있습니다.');
            return;
        }
        deferredInstallPrompt.prompt();
        try {
            await deferredInstallPrompt.userChoice;
        } catch (e) {}
        deferredInstallPrompt = null;
        const btn = document.getElementById('btn-pwa-install');
        if (btn) btn.classList.add('hidden');
    };
})();
