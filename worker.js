const ADMIN_UID = "VTcB2q87PpXrow5RjBPD1y7Vs7e2";
const FIREBASE_WEB_API_KEY = "AIzaSyCVtI_t7svlOXRCV3wAXW96QHQw-D3ETXs";

async function verifyAdminIdToken(idToken) {
  if (!idToken) return false;
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken })
    }
  );
  if (!res.ok) return false;
  const data = await res.json();
  const user = Array.isArray(data.users) ? data.users[0] : null;
  return Boolean(user && user.localId === ADMIN_UID);
}

async function handleGeminiProxy(request, env) {
  if (!env.GEMINI_API_KEY) {
    return new Response(
      JSON.stringify({
        error: {
          code: "PROXY_NOT_CONFIGURED",
          message: "Cloudflare Worker GEMINI_API_KEY secret is not configured."
        }
      }),
      { status: 501, headers: { "Content-Type": "application/json" } }
    );
  }

  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match ? match[1].trim() : "";

  const isAdmin = await verifyAdminIdToken(idToken);
  if (!isAdmin) {
    return new Response(
      JSON.stringify({
        error: { code: "UNAUTHORIZED", message: "관리자 인증이 필요합니다." }
      }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(
      JSON.stringify({ error: { message: "Invalid JSON body" } }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const model = String(body.model || "gemini-2.5-flash").replace(/^models\//, "");
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
    return new Response(
      JSON.stringify({ error: { message: "Invalid model name" } }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const upstreamUrl =
    body.action === "listModels"
      ? `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(env.GEMINI_API_KEY)}`
      : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

  const upstreamRes = await fetch(
    upstreamUrl,
    body.action === "listModels"
      ? { method: "GET" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body.payload || {})
        }
  );

  const responseText = await upstreamRes.text();
  return new Response(responseText, {
    status: upstreamRes.status,
    headers: { "Content-Type": "application/json" }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/gemini") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204 });
      }
      if (request.method !== "POST") {
        return new Response(
          JSON.stringify({ error: { message: "Method Not Allowed" } }),
          { status: 405, headers: { "Content-Type": "application/json" } }
        );
      }
      return handleGeminiProxy(request, env);
    }

    if (url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({
          ok: true,
          geminiProxyConfigured: Boolean(env.GEMINI_API_KEY)
        }),
        { headers: { "Content-Type": "application/json" } }
      );
    }

    return env.ASSETS.fetch(request);
  }
};
