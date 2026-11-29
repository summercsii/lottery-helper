const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
});

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': origin === env.ALLOWED_ORIGIN ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function reply(request, env, body, status = 200) {
  return json(body, status, corsHeaders(request, env));
}

async function authenticate(request, env) {
  const match = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error('需要公司 Google 帳號登入');
  const tokenInfoUrl = new URL('https://oauth2.googleapis.com/tokeninfo');
  tokenInfoUrl.searchParams.set('id_token', match[1]);
  const resp = await fetch(tokenInfoUrl);
  if (!resp.ok) throw new Error('Google 登入憑證失效，請重新登入');
  const claims = await resp.json();
  const allowedAud = env.GOOGLE_CLIENT_ID;
  const domains = (env.GOOGLE_ALLOWED_DOMAINS || '').split(',').map(x => x.trim().toLowerCase());
  const email = (claims.email || '').toLowerCase();
  const domain = email.split('@')[1];
  if (!allowedAud || claims.aud !== allowedAud || claims.email_verified !== 'true' || !domains.includes(domain)) {
    throw new Error('此公司帳號沒有社群管理權限');
  }
  const admins = (env.ADMIN_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  return { email, name: claims.name || email.split('@')[0], isAdmin: admins.includes(email) };
}

async function writeAudit(env, actor, module, action, targetType = '', targetId = '', details = {}) {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO audit_logs(id,actor_email,actor_name,module,action,target_type,target_id,details_json) VALUES(?,?,?,?,?,?,?,?)')
    .bind(id, actor.email, String(actor.name || actor.email).slice(0, 120), module, action, String(targetType).slice(0, 80), String(targetId).slice(0, 200), JSON.stringify(details).slice(0, 1500)).run();
  return id;
}

async function encryptToken(token, env) {
  const rawKey = Uint8Array.from(atob(env.TOKEN_ENCRYPTION_KEY), c => c.charCodeAt(0));
  if (rawKey.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY 必須是 Base64 編碼的 32-byte 金鑰');
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
  const bytes = new Uint8Array(iv.length + cipher.byteLength);
  bytes.set(iv); bytes.set(new Uint8Array(cipher), iv.length);
  return btoa(String.fromCharCode(...bytes));
}

async function decryptToken(encoded, env) {
  const rawKey = Uint8Array.from(atob(env.TOKEN_ENCRYPTION_KEY), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return new TextDecoder().decode(clear);
}

async function graph(path, token, env, body) {
  const url = new URL(`https://graph.facebook.com/${env.META_GRAPH_VERSION || 'v27.0'}/${path.replace(/^\//, '')}`);
  const options = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  url.searchParams.set('access_token', token);
  const resp = await fetch(url, options);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) throw new Error(data.error?.message || `Meta API error ${resp.status}`);
  return data;
}

async function verifyMetaSignature(rawBody, signature, secret) {
  if (!signature || !signature.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)));
  const expected = 'sha256=' + Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

async function processMetaEvent(event, env) {
  const entries = event.entry || [];
  for (const entry of entries) {
    const isPage = event.object === 'page';
    let pageId = String(entry.id || '');
    if (event.object === 'instagram') {
      const linked = await env.DB.prepare('SELECT page_id FROM connected_pages WHERE ig_account_id=?').bind(pageId).first();
      if (!linked) continue;
      pageId = linked.page_id;
    }
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const isFbComment = isPage && change.field === 'feed' && value.item === 'comment' && value.verb === 'add';
      const isIgComment = event.object === 'instagram' && change.field === 'comments' && value.id;
      if (!isFbComment && !isIgComment) continue;
      const postId = String(isFbComment ? value.post_id || '' : value.media?.id || '');
      const commentId = String(isFbComment ? value.comment_id || '' : value.id || '');
      const message = String(isFbComment ? value.message || '' : value.text || '');
      if (!postId || !commentId || !message) continue;
      const rules = await env.DB.prepare('SELECT * FROM automation_rules WHERE enabled=1 AND platform=? AND post_id=? AND page_id=?').bind(isPage ? 'facebook' : 'instagram', postId, pageId).all();
      for (const rule of rules.results || []) {
        let keywords = [];
        try { keywords = JSON.parse(rule.keywords_json); } catch (_) {}
        if (!keywords.some(k => k && message.toLocaleLowerCase().includes(String(k).toLocaleLowerCase()))) continue;
        // One automated response per comment, even if multiple rules overlap.
        const key = `${pageId}:${commentId}`;
        const inserted = await env.DB.prepare("INSERT OR IGNORE INTO webhook_events(event_key,rule_id,page_id,comment_id,result) VALUES(?,?,?,?,'processing')").bind(key, rule.id, pageId, commentId).run();
        if (!inserted.meta?.changes) continue;
        try {
          const page = await env.DB.prepare('SELECT encrypted_token FROM connected_pages WHERE page_id=?').bind(pageId).first();
          if (!page) throw new Error('粉專尚未連結');
          const token = await decryptToken(page.encrypted_token, env);
          let endpoint;
          if (rule.platform === 'instagram') {
            endpoint = rule.action === 'private_reply' ? `${commentId}/private_replies` : `${commentId}/replies`;
          } else {
            endpoint = rule.action === 'private_reply' ? `${commentId}/private_replies` : `${commentId}/comments`;
          }
          await graph(endpoint, token, env, { message: rule.reply_text });
          await env.DB.prepare("UPDATE webhook_events SET result='sent' WHERE event_key=?").bind(key).run();
          try {
            await writeAudit(env, { email: 'system', name: '自動回覆系統' }, 'system', 'auto_reply_sent', rule.platform, commentId, { ruleId: rule.id, pageId });
          } catch (auditError) { console.error('自動回覆已送出，但操作紀錄寫入失敗', auditError); }
        } catch (err) {
          await env.DB.prepare("UPDATE webhook_events SET result='failed',error_message=? WHERE event_key=?").bind(String(err.message).slice(0, 500), key).run();
          try {
            await writeAudit(env, { email: 'system', name: '自動回覆系統' }, 'system', 'auto_reply_failed', rule.platform, commentId, { ruleId: rule.id, pageId, error: String(err.message).slice(0, 200) });
          } catch (auditError) { console.error('自動回覆失敗紀錄寫入失敗', auditError); }
        }
        break;
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });

    if (url.pathname === '/webhooks/meta' && request.method === 'GET') {
      const valid = url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === env.META_WEBHOOK_VERIFY_TOKEN;
      return new Response(valid ? url.searchParams.get('hub.challenge') : 'Forbidden', { status: valid ? 200 : 403 });
    }
    if (url.pathname === '/webhooks/meta' && request.method === 'POST') {
      const raw = await request.text();
      if (!await verifyMetaSignature(raw, request.headers.get('X-Hub-Signature-256'), env.META_APP_SECRET)) return new Response('Invalid signature', { status: 401 });
      const event = JSON.parse(raw);
      await processMetaEvent(event, env);
      return new Response('EVENT_RECEIVED', { status: 200 });
    }

    if (!url.pathname.startsWith('/api/')) return reply(request, env, { error: 'Not found' }, 404);
    let user;
    try { user = await authenticate(request, env); }
    catch (err) { return reply(request, env, { error: err.message }, 401); }

    try {
      if (url.pathname === '/api/health' && request.method === 'GET') return reply(request, env, { ok: true });
      if (url.pathname === '/api/me' && request.method === 'GET') return reply(request, env, { email: user.email, name: user.name, isAdmin: user.isAdmin });
      if (url.pathname === '/api/audit' && request.method === 'GET') {
        const query = user.isAdmin
          ? await env.DB.prepare('SELECT id,actor_email AS email,actor_name AS name,module,action,target_type AS targetType,target_id AS targetId,details_json AS details,created_at AS createdAt FROM audit_logs ORDER BY created_at DESC LIMIT 300').all()
          : await env.DB.prepare('SELECT id,actor_email AS email,actor_name AS name,module,action,target_type AS targetType,target_id AS targetId,details_json AS details,created_at AS createdAt FROM audit_logs WHERE actor_email=? ORDER BY created_at DESC LIMIT 100').bind(user.email).all();
        const logs = (query.results || []).map(row => {
          let details = {};
          try { details = JSON.parse(row.details || '{}'); } catch (_) {}
          return { ...row, details };
        });
        return reply(request, env, { logs, isAdmin: user.isAdmin });
      }
      if (url.pathname === '/api/audit' && request.method === 'POST') {
        const data = await request.json();
        const raffleActions = new Set(['comments_fetched','reactions_fetched','draw_completed','csv_exported','image_exported','manual_list_imported']);
        const systemActions = new Set(['login','logout']);
        if (!((data.module === 'raffle' && raffleActions.has(data.action)) || (data.module === 'system' && systemActions.has(data.action)))) return reply(request, env, { error: '不支援的操作紀錄類型' }, 400);
        const safeDetails = {};
        for (const key of ['platform','participantCount','winnerCount','postId']) {
          if (data.details && data.details[key] != null) safeDetails[key] = String(data.details[key]).slice(0, 200);
        }
        const id = await writeAudit(env, user, data.module, data.action, String(data.targetType || '').slice(0, 80), String(data.targetId || '').slice(0, 200), safeDetails);
        return reply(request, env, { id }, 201);
      }
      if (url.pathname === '/api/pages' && request.method === 'GET') {
        const pages = await env.DB.prepare('SELECT page_id AS pageId,page_name AS pageName,ig_account_id AS igAccountId,fb_webhook_subscribed AS fbWebhookSubscribed,ig_webhook_subscribed AS igWebhookSubscribed FROM connected_pages ORDER BY page_name').all();
        for (const page of pages.results || []) {
          page.igAccountId = page.igAccountId || '';
          page.fbWebhookSubscribed = !!page.fbWebhookSubscribed;
          page.igWebhookSubscribed = !!page.igWebhookSubscribed;
        }
        return reply(request, env, { pages: pages.results || [] });
      }
      if (url.pathname === '/api/events' && request.method === 'GET') {
        const events = await env.DB.prepare('SELECT e.rule_id AS ruleId,e.page_id AS pageId,p.page_name AS pageName,e.comment_id AS commentId,e.result,e.error_message AS errorMessage,e.created_at AS createdAt FROM webhook_events e LEFT JOIN connected_pages p ON p.page_id=e.page_id ORDER BY e.created_at DESC LIMIT 100').all();
        return reply(request, env, { events: events.results || [] });
      }
      if (url.pathname === '/api/pages/connect' && request.method === 'POST') {
        const data = await request.json();
        if (!/^\d+$/.test(String(data.pageId || '')) || !data.pageToken || !data.pageName) return reply(request, env, { error: '粉專資訊不完整' }, 400);
        const verified = await graph(`${data.pageId}?fields=id,name`, data.pageToken, env);
        if (String(verified.id) !== String(data.pageId)) return reply(request, env, { error: 'Token 不屬於所選粉專' }, 403);
        const encrypted = await encryptToken(data.pageToken, env);
        let igAccountId = '';
        try {
          const ig = await graph(`${data.pageId}?fields=instagram_business_account`, data.pageToken, env);
          igAccountId = String(ig.instagram_business_account?.id || '');
        } catch (_) {}
        await env.DB.prepare("INSERT INTO connected_pages(page_id,ig_account_id,page_name,encrypted_token,connected_by) VALUES(?,?,?,?,?) ON CONFLICT(page_id) DO UPDATE SET ig_account_id=excluded.ig_account_id,page_name=excluded.page_name,encrypted_token=excluded.encrypted_token,connected_by=excluded.connected_by,updated_at=datetime('now')").bind(data.pageId, igAccountId, verified.name || String(data.pageName).slice(0,200), encrypted, user.email).run();
        let subscribed = false;
        let subscribeMessage = '';
        try {
          await graph(`${data.pageId}/subscribed_apps?subscribed_fields=feed`, data.pageToken, env, {});
          subscribed = true;
        } catch (err) { subscribeMessage = err.message; }
        let igSubscribed = false;
        let igSubscribeMessage = '';
        if (igAccountId) {
          try {
            await graph(`${igAccountId}/subscribed_apps?subscribed_fields=comments`, data.pageToken, env, {});
            igSubscribed = true;
          } catch (err) { igSubscribeMessage = err.message; }
        }
        await env.DB.prepare('UPDATE connected_pages SET fb_webhook_subscribed=?,ig_webhook_subscribed=?,updated_at=datetime(\'now\') WHERE page_id=?').bind(subscribed ? 1 : 0, igSubscribed ? 1 : 0, data.pageId).run();
        await writeAudit(env, user, 'community', 'page_connected', 'page', data.pageId, { pageName: verified.name || String(data.pageName).slice(0, 120), fbSubscribed: subscribed, igLinked: !!igAccountId, igSubscribed });
        return reply(request, env, { ok: true, subscribed, subscribeMessage, igLinked: !!igAccountId, igSubscribed, igSubscribeMessage }, 201);
      }
      if (url.pathname === '/api/rules' && request.method === 'GET') {
        const rules = await env.DB.prepare('SELECT id,page_id AS pageId,platform,post_id AS postId,post_url AS postUrl,action,keywords_json,reply_text AS reply,enabled,created_at AS createdAt FROM automation_rules ORDER BY created_at DESC').all();
        return reply(request, env, { rules: (rules.results || []).map(r => ({ ...r, keywords: JSON.parse(r.keywords_json || '[]'), enabled: !!r.enabled })) });
      }
      if (url.pathname === '/api/rules' && request.method === 'POST') {
        const data = await request.json();
        if (!['facebook','instagram'].includes(data.platform) || !['public_reply','private_reply'].includes(data.action) || !data.pageId || !data.postId || !/^https:\/\//i.test(data.postUrl || '') || !Array.isArray(data.keywords) || !data.keywords.length || !String(data.reply || '').trim()) return reply(request, env, { error: '請完整填寫粉專、貼文 ID／網址、關鍵字和回覆內容' }, 400);
        const page = await env.DB.prepare('SELECT page_id,fb_webhook_subscribed,ig_webhook_subscribed FROM connected_pages WHERE page_id=?').bind(data.pageId).first();
        if (!page) return reply(request, env, { error: '請先連結該粉專' }, 400);
        if (data.enabled && !(data.platform === 'facebook' ? page.fb_webhook_subscribed : page.ig_webhook_subscribed)) return reply(request, env, { error: '這個平台的留言 Webhook 尚未完成訂閱；請先確認 Meta 權限與 Webhook 設定，再連結粉專。' }, 400);
        const id = crypto.randomUUID();
        await env.DB.prepare('INSERT INTO automation_rules(id,created_by,page_id,platform,post_id,post_url,action,keywords_json,reply_text,enabled) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id, user.email, data.pageId, data.platform, String(data.postId).slice(0,200), data.postUrl.slice(0,500), data.action, JSON.stringify(data.keywords.slice(0,20).map(k => String(k).slice(0,80))), String(data.reply).slice(0,1000), data.enabled ? 1 : 0).run();
        await writeAudit(env, user, 'community', 'rule_created', 'rule', id, { platform: data.platform, action: data.action, enabled: !!data.enabled, pageId: data.pageId });
        return reply(request, env, { id }, 201);
      }
      const ruleMatch = url.pathname.match(/^\/api\/rules\/([\w-]+)$/);
      if (ruleMatch && request.method === 'PATCH') {
        const { enabled } = await request.json();
        await env.DB.prepare("UPDATE automation_rules SET enabled=?,updated_at=datetime('now') WHERE id=?").bind(enabled ? 1 : 0, ruleMatch[1]).run();
        await writeAudit(env, user, 'community', enabled ? 'rule_enabled' : 'rule_disabled', 'rule', ruleMatch[1]);
        return reply(request, env, { ok: true });
      }
      if (ruleMatch && request.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM automation_rules WHERE id=?').bind(ruleMatch[1]).run();
        await writeAudit(env, user, 'community', 'rule_deleted', 'rule', ruleMatch[1]);
        return reply(request, env, { ok: true });
      }
      return reply(request, env, { error: 'Not found' }, 404);
    } catch (err) {
      return reply(request, env, { error: err.message || '伺服器錯誤' }, 500);
    }
  },
};
