const CACHE = 'majlis-games-v65';
// الأساسيات فقط عند التثبيت — صور التصنيفات (أكثر من 1MB) تُخزّن عند أول عرض،
// لا تُحمّل كلها عند أول فتح فتثقل البداية على الجوال.
const ASSETS = ["./", "index.html", "styles.css?v=65", "app.js?v=65", "data.js?v=65", "config.js?v=65",
  "manifest.webmanifest?v=65", "icons/icon-192.png?v=65", "icons/icon-512.png?v=65",
  "icons/apple-touch-icon.png?v=65", "icons/favicon.png?v=65", "images/category-fallback.svg",
  "avatars/panda.webp?v=65", "avatars/dino.webp?v=65", "avatars/cat.webp?v=65", "avatars/owl.webp?v=65", "avatars/fox.webp?v=65", "avatars/robot.webp?v=65", "avatars/star.webp?v=65", "avatars/octopus.webp?v=65", "avatars/boy-blue.webp?v=65", "avatars/boy-yellow.webp?v=65", "avatars/grandpa.webp?v=65", "avatars/grandma.webp?v=65", "avatars/gamer.webp?v=65", "avatars/girl-braids.webp?v=65", "avatars/woman-glasses.webp?v=65", "avatars/girl-gamer.webp?v=65",
  "icons/tab-lobby.webp?v=65", "icons/tab-games.webp?v=65", "icons/tab-standings.webp?v=65", "icons/tab-reactions.webp?v=65", "icons/tab-more.webp?v=65",
  "games/majority.webp?v=65", "games/out.webp?v=65", "games/photo.webp?v=65", "games/draw.webp?v=65", "games/who.webp?v=65", "games/truthlie.webp?v=65", "games/five.webp?v=65", "games/closest.webp?v=65", "games/forbidden.webp?v=65", "games/auction.webp?v=65", "games/emoji.webp?v=65", "games/letters.webp?v=65", "games/lettertrap.webp?v=65", "games/spotlie.webp?v=65", "games/hotpotato.webp?v=65", "games/hivemind.webp?v=65", "games/board.webp?v=65",
  "icons/cat-all.webp?v=65", "icons/cat-words.webp?v=65", "icons/cat-draw.webp?v=65", "icons/cat-questions.webp?v=65", "icons/cat-deception.webp?v=65", "icons/cat-speed.webp?v=65", "icons/cat-majlis.webp?v=65"];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// سباق مهلة: شبكة سريعة = نسخة جديدة فورًا، شبكة بطيئة = كاش فوري والتحديث بالخلفية.
// قبلها كان كل فتح ينتظر الشبكة كاملة حتى مع وجود كاش.
function raceFetch(request, timeoutMs) {
  return caches.open(CACHE).then(cache => cache.match(request).then(cached => {
    const network = fetch(request).then(res => {
      if (res && res.ok) cache.put(request, res.clone());
      return res;
    });
    if (!cached) return network;
    return Promise.race([
      network.catch(() => cached),
      new Promise(resolve => setTimeout(() => resolve(cached), timeoutMs)),
    ]);
  }));
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/auth/callback')) return; // لا كاش لروابط التأكيد
  const isImage = /\.(jpg|png|svg|ico|webp)$/i.test(url.pathname);
  if (isImage) { // صور: كاش أولًا، والشبكة تحدّث بالخلفية
    e.respondWith(caches.open(CACHE).then(cache => cache.match(e.request).then(cached => {
      const network = fetch(e.request).then(res => {
        if (res && res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => cached);
      // fallback فوري: صورة تصنيف مفقودة/شبكة مقطوعة لا تترك فراغًا مكسورًا
      return cached || network.then(r => (r && r.ok) ? r : caches.match('images/category-fallback.svg')).catch(() => caches.match('images/category-fallback.svg'));
    })));
    return;
  }
  // الأساسية (index/app/config/data/styles): Network-First بمهلة سباق —
  // شبكة سريعة تجلب الجديد، وبطيئة لا تحبس الفتح فيُعرض الكاش ويُحدّث بالخلفية.
  e.respondWith(raceFetch(e.request, e.request.mode === 'navigate' ? 2500 : 700)
    .catch(() => caches.match(e.request).then(r => r ||
      (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
