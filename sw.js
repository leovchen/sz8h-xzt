const BUILD = 'v20261216audit1';
const CACHE_PREFIX = 'sz8hxzt-';
const CORE_CACHE = CACHE_PREFIX + 'core-' + BUILD;
const DATA_CACHE = CACHE_PREFIX + 'data-' + BUILD;
const IMG_CACHE  = CACHE_PREFIX + 'img-'  + BUILD;

/* install 绝不预缓存网络资源：只建缓存 + 秒激活。
   旧版在 install 里 c.add('./') / 预缓存 meta+cover，会把慢源站的文件拉完才激活，
   于是二次访问缓存长期不生效。导航壳改由 fetch 拦截时后台回填。 */
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CORE_CACHE).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(k => k.startsWith(CACHE_PREFIX) && ![CORE_CACHE, DATA_CACHE, IMG_CACHE].includes(k))
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

function normReq(req){
  const u=new URL(req.url); u.search='';
  return new Request(u.toString(),{method:'GET'});
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);

  /* ① 跨域 CDN 图片：cache-first。此前 if(u.origin!==location.origin) return
     直接放行，跨域图片永远进不了缓存，二次访问/重复做题每次都要走网络。 */
  if ((u.hostname === 'gcore.jsdelivr.net' || u.hostname === 'fastly.jsdelivr.net')
      && /\.(webp|png|jpe?g|gif)$/i.test(u.pathname)) {
    e.respondWith(caches.open(IMG_CACHE).then(c => c.match(req, {ignoreVary:true})).then(hit => {
      if (hit) return hit;
      return fetch(req).then(r => {
        /* 跨域 <img> 是 no-cors，response.type 为 opaque，同样可缓存 */
        if (r && (r.ok || r.type === 'opaque')) {
          const cp = r.clone();
          caches.open(IMG_CACHE).then(c => c.put(req, cp)).catch(() => {});
        }
        return r;
      }).catch(() => hit || Response.error());
    }));
    return;
  }
  /* 跨域 CDN 数据：交给浏览器 HTTP 缓存（jsDelivr 自身缓存很好） */
  if (u.origin !== location.origin) return;

  /* ② 页面导航：network-first，成功即回填，离线回落缓存 */
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => {
      if (r && r.ok) {
        const cp = r.clone();
        caches.open(CORE_CACHE).then(c => {
          c.put('./', cp); c.put('index.html', cp.clone());
        }).catch(() => {});
      }
      return r;
    }).catch(() => caches.match('index.html').then(h => h || caches.match('./'))));
    return;
  }

  /* ③ 代码：网络优先 + 后台回填，避免旧脚本被长期缓存 */
  if (/\.(js|html)$/.test(u.pathname)) {
    e.respondWith(fetch(req).then(r => {
      if (r && r.ok) {
        const cp = r.clone();
        caches.open(CORE_CACHE).then(c => c.put(normReq(req), cp)).catch(() => {});
      }
      return r;
    }).catch(() => caches.match(normReq(req))));
    return;
  }

  /* ④ 同源图片等：缓存优先 + 后台刷新 */
  e.respondWith(caches.open(IMG_CACHE).then(c => c.match(normReq(req))).then(hit => {
    if (hit) {
      fetch(req).then(r => { if (r && r.ok) c.put(normReq(req), r.clone()); }).catch(() => {});
      return hit;
    }
    return fetch(req).then(r => {
      if (r && r.ok && /\.(webp|png|jpe?g|gif)$/i.test(u.pathname)) {
        const cp = r.clone();
        caches.open(IMG_CACHE).then(c => c.put(normReq(req), cp)).catch(() => {});
      }
      return r;
    }).catch(() => Response.error());
  }));
});
