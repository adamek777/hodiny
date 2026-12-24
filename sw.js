// network first, so a new version shows up at once; the saved copy covers offline and weak signal
const CACHE = 'hodiny';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'calc.js', 'store.js', 'sync.js', 'firebase.js', 'firebase-config.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))));

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const network = fetch(e.request, { cache: 'no-cache' }).then(async res => {
    if (res.ok) await (await caches.open(CACHE)).put(e.request, res.clone());
    return res;
  });
  e.waitUntil(network.catch(() => {}));
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  const slow = new Promise(resolve => setTimeout(resolve, 3000));
  e.respondWith(Promise.race([network, slow])
    .then(async res => res ?? (await saved()) ?? network)
    .catch(saved));
});
