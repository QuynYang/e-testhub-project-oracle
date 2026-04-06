// ===========================================
// E-TestHub Frontend — API base URL
// ===========================================
// Server (Razor) sets window.API_BASE_URL from appsettings "ApiBaseUrl".
// Fallback: Node e-testhub-api mặc định PORT 3000.

(function () {
    var fallback = 'http://localhost:3000/api';
    if (typeof window !== 'undefined' && (!window.API_BASE_URL || !String(window.API_BASE_URL).trim())) {
        window.API_BASE_URL = fallback;
    }
})();

