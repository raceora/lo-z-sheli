/* Copyright (c) 2026 RACEORA. All rights reserved. Proprietary and confidential: no license is granted to copy, modify, distribute or create derivative works from this code, in whole or in part, without written permission.
   © 2026 RACEORA. כל הזכויות שמורות. אין להעתיק, לשכפל, לשנות, להפיץ או לעשות שימוש בקוד זה או בחלק ממנו ללא אישור בכתב. */
// העוזר שלי · service worker: shows reminder notifications (Web Push). It does not cache anything.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  const opts = {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    dir: d.lang === 'en' ? 'ltr' : 'rtl',
    lang: d.lang === 'en' ? 'en' : 'he',
    data: { url: d.url || './', doneUrl: d.doneUrl || '' }
  };
  // "did you finish?" notifications get a ✅ button (Android/computer; on iPhone tapping the notification does the same)
  if (d.doneUrl) opts.actions = d.lang === 'en' ? [{ action: 'done', title: '✅ Done' }, { action: 'open', title: 'Open' }] : [{ action: 'done', title: '✅ בוצע' }, { action: 'open', title: 'פתח' }];
  e.waitUntil(self.registration.showNotification(d.title || (d.lang === 'en' ? 'My Assistant' : 'העוזר שלי'), opts));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const data = e.notification.data || {};
  const target = (e.action === 'open' ? data.url : (data.doneUrl || data.url)) || './';
  const url = new URL(target, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    for (const w of ws) if ('navigate' in w && 'focus' in w) return w.navigate(url).then(c => (c || w).focus());
    return self.clients.openWindow(url);
  }));
});
