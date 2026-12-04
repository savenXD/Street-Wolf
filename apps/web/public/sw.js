const offlinePage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Offline | Street Wolf</title>
  <style>
    :root { color: #171717; background: #fafafa; font: 1rem system-ui, sans-serif; }
    body { max-width: 30rem; margin: 12vh auto; padding: 0 1.25rem; }
    h1 { margin-top: .5rem; font-size: 2rem; line-height: 1.1; }
    p { line-height: 1.5; }
    a { display: inline-block; padding: .75rem 1rem; border-radius: 2rem; background: #171717; color: white; }
  </style>
</head>
<body>
  <main>
    <strong>Street Wolf</strong>
    <h1>You’re offline</h1>
    <p>Reconnect to open your campaigns and lead sheets.</p>
    <a href="">Try again</a>
  </main>
</body>
</html>`;

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.mode !== "navigate" || request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // Campaign pages and personal or team data always come from the network.
  event.respondWith(fetch(request).catch(() => new Response(offlinePage, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })));
});
