/* Cliente falso con la misma forma que @supabase/supabase-js (solo lo que usa la agenda). Solo para tests. */
(function () {
  function Client(url) {
    const KEY = "fake-sb-session";
    let session = null; try { session = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
    const subs = new Set();
    const emit = (ev) => subs.forEach((cb) => cb(ev, session));
    const auth = (o) => (session ? { ...o, Authorization: "Bearer " + session.access_token } : o);
    const call = async (path, opt) => {
      try {
        const r = await fetch(url + path, opt);
        const j = await r.json().catch(() => null);
        return r.ok ? { data: j, error: null } : { data: null, error: j || { message: "HTTP " + r.status } };
      } catch (e) { return { data: null, error: { message: "Failed to fetch" } }; }
    };
    this.auth = {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: (cb) => { subs.add(cb); setTimeout(() => cb("INITIAL_SESSION", session), 0); return { data: { subscription: { unsubscribe: () => subs.delete(cb) } } }; },
      signInWithOtp: async ({ email }) => { const r = await call("/auth/otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) }); return { data: {}, error: r.error }; },
      verifyOtp: async ({ email, token }) => {
        const r = await call("/auth/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, token }) });
        if (r.error) return { data: {}, error: r.error };
        session = r.data; localStorage.setItem(KEY, JSON.stringify(session)); emit("SIGNED_IN");
        return { data: { session }, error: null };
      },
      signInWithPassword: async ({ email, password }) => {
        const r = await call("/auth/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
        if (r.error) return { data: {}, error: r.error };
        session = r.data; localStorage.setItem(KEY, JSON.stringify(session)); emit("SIGNED_IN");
        return { data: { session }, error: null };
      },
      updateUser: async ({ password }) => { const r = await call("/auth/user", { method: "PUT", headers: auth({ "Content-Type": "application/json" }), body: JSON.stringify({ password }) }); return { data: r.data, error: r.error }; },
      signInWithOAuth: async () => ({ error: { message: "no disponible en pruebas" } }),
      signOut: async () => { session = null; localStorage.removeItem(KEY); emit("SIGNED_OUT"); return { error: null }; }
    };
    this.rpc = (fn, args) => call("/rpc/" + fn, { method: "POST", headers: auth({ "Content-Type": "application/json" }), body: JSON.stringify(args || {}) });
    this.from = (table) => {
      const q = new URLSearchParams();
      const b = {
        select: () => b, order: (c, o) => (q.set("order", `${c}.${o && o.ascending === false ? "desc" : "asc"}`), b),
        limit: (n) => (q.set("limit", n), b), eq: (c, v) => (q.append("eq." + c, v), b),
        then: (res, rej) => call(`/rest/${table}?${q}`, { headers: auth({}) }).then(res, rej)
      };
      return b;
    };
    const chans = new Set();
    this.channel = (name, opts) => {
      const key = opts && opts.config && opts.config.presence && opts.config.presence.key;
      const hs = []; let es = null, state = {};
      const ch = {
        on: (type, filter, cb) => (hs.push({ type, filter, cb }), ch),
        subscribe: (cb) => {
          es = new EventSource(`${url}/realtime?token=${encodeURIComponent(session ? session.access_token : "")}&key=${encodeURIComponent(key || "")}`);
          es.onmessage = (m) => {
            const d = JSON.parse(m.data); (window.__sse = window.__sse || []).push([d.type, d.table, d.eventType, d.new && d.new.e].join(":"));
            if (d.type === "status") cb && cb(d.status);
            if (d.type === "presence") { state = d.state; hs.filter((x) => x.type === "presence").forEach((x) => x.cb()); }
            if (d.type === "postgres_changes") hs.filter((x) => x.type === "postgres_changes" && x.filter.table === d.table).forEach((x) => x.cb(d));
          };
          es.onerror = () => cb && cb("CHANNEL_ERROR");
          return ch;
        },
        track: (meta) => fetch(url + "/presence", { method: "POST", headers: auth({ "Content-Type": "application/json" }), body: JSON.stringify({ key, meta }) }),
        presenceState: () => state,
        _close: () => es && es.close()
      };
      chans.add(ch); return ch;
    };
    this.removeChannel = (ch) => { ch._close(); chans.delete(ch); };
  }
  window.supabase = { createClient: (url) => new Client(url) };
})();
