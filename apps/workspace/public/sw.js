/**
 * Skriuw browser service worker.
 *
 * The renderer owns its own data: SQLite runs in a worker over OPFS and cloud
 * sync talks to another origin, so the worker never sees a durable write. It
 * shows calendar reminders the cloud pushes while no tab is open, and focuses
 * or opens the app on the event when one is clicked. Otherwise it only makes
 * the shell start without a network:
 *   1. hashed build assets are precached at install and served cache-first,
 *      immutable by contract, so a lazy chunk never first loads offline. The
 *      shell core must cache for the install to succeed; lazy chunks are
 *      cached best effort and otherwise fill in on first use,
 *   2. the shell document is served stale-while-revalidate so a cold launch
 *      paints from disk and picks up a new build in the background,
 *   3. everything else, including every request outside the registration
 *      scope, is left to the network untouched.
 *
 * A revalidated shell is never swapped under a running session: the waiting
 * worker announces itself and the page decides when to reload, so a cached
 * shell can never pair with a database the newer build already migrated.
 */
const CACHE_NAME = "skriuw-shell-v1";
const SHELL_URL = new URL("./", self.registration.scope).pathname;
// Replaced at build time: the files the shell needs to start, and every other emitted asset.
const PRECACHE_REQUIRED = [];
const PRECACHE_OPTIONAL = [];

function isAsset(pathname) {
  return pathname.startsWith(`${SHELL_URL}assets/`);
}

function inScope(url) {
  return url.origin === self.location.origin && url.pathname.startsWith(SHELL_URL);
}

function precacheRequest(url) {
  return new Request(url, { cache: "reload" });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      const required = [SHELL_URL, ...PRECACHE_REQUIRED.map((asset) => `${SHELL_URL}${asset}`)];
      return cache.addAll(required.map(precacheRequest)).then(() => {
        return Promise.allSettled(
          PRECACHE_OPTIONAL.map((asset) => {
            return cache.add(precacheRequest(`${SHELL_URL}${asset}`));
          }),
        );
      });
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        return Promise.all(
          keys
            .filter((key) => {
              return key !== CACHE_NAME;
            })
            .map((key) => {
              return caches.delete(key);
            }),
        );
      })
      .then(() => {
        return self.clients.claim();
      }),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skriuw:activate-update") {
    void self.skipWaiting();
  }
});

function cacheFirst(request) {
  return caches.open(CACHE_NAME).then((cache) => {
    return cache.match(request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request).then((response) => {
        if (response.ok && response.type === "basic") {
          void cache.put(request, response.clone());
        }
        return response;
      });
    });
  });
}

function shellResponse() {
  const request = new Request(SHELL_URL);
  return caches.open(CACHE_NAME).then((cache) => {
    return cache.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok && response.type === "basic") {
            void cache.put(request, response.clone());
          }
          return response;
        })
        .catch((error) => {
          if (cached) {
            return cached;
          }
          throw error;
        });
      return cached ?? network;
    });
  });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) {
    return;
  }
  const url = new URL(request.url);
  if (!inScope(url)) {
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(shellResponse());
    return;
  }
  if (isAsset(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});

const REMINDER_HASH_PREFIXES = ["#/calendar/", "#/tasks/"];

function readReminder(data) {
  if (!data) {
    return null;
  }
  try {
    const message = data.json();
    if (typeof message.title !== "string") {
      return null;
    }
    return {
      title: message.title,
      body: typeof message.body === "string" ? message.body : "",
      tag: typeof message.tag === "string" ? message.tag : undefined,
      url: typeof message.url === "string" ? message.url : "",
    };
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  const reminder = readReminder(event.data);
  if (!reminder) {
    return;
  }
  event.waitUntil(
    self.registration.showNotification(reminder.title, {
      body: reminder.body,
      tag: reminder.tag,
      icon: `${SHELL_URL}icon-192.png`,
      data: { url: reminder.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url;
  const openable =
    typeof url === "string" && REMINDER_HASH_PREFIXES.some((prefix) => url.startsWith(prefix));
  const hash = openable ? url : "";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => {
        return inScope(new URL(client.url));
      });
      if (open) {
        if (hash) {
          open.postMessage({ type: "skriuw:open-hash", hash });
        }
        return open.focus();
      }
      return self.clients.openWindow(`${SHELL_URL}${hash}`);
    }),
  );
});
