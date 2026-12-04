(() => {
  'use strict';
  window.syncBeatyReminders = () => {};
  window.stopBeatyNotifications = async () => {};
  function disableReminders() {
    const menu = document.getElementById('notification-settings');
    if (menu) {
      menu.open = false;
      menu.hidden = true;
      menu.style.display = 'none';
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration('/').then(async registration => {
        if (!registration || ![registration.active, registration.waiting, registration.installing].some(worker => worker && new URL(worker.scriptURL).pathname === '/notification-worker.js')) return;
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) await subscription.unsubscribe();
        for (const notification of await registration.getNotifications()) notification.close();
      }).catch(() => {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', disableReminders);
  else disableReminders();
})();
