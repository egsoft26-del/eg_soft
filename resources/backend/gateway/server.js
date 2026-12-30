'use strict';

// ============================================================
// EG SOFT - بوابة محلية بديلة عن Supabase
// بتقدم على بورت واحد كل اللي التطبيق بيحتاجه:
//   /rest/v1/*        -> PostgREST (نفس الـAPI بالحرف)
//   /auth/v1/token    -> تسجيل الدخول باليوزر والباسورد
//   /auth/v1/user     -> بيانات المستخدم الحالي
//   /auth/v1/logout   -> خروج
//   /functions/v1/login-users
//   /functions/v1/user-admin
// ============================================================

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Pool } = require('pg');
const config = require('./config.json');

// البوابة بتخدم الأجهزة الفرعية من الشبكة، فعمرها ما تسمع على اللوكال هوست بس:
// إعداد قديم فيه 127.0.0.1 بيخلي الأجهزة التانية ما توصلهاش أبداً، وأي جهاز بياخد
// العنوان ده بيدوّر على نفسه. لو الإعداد فيه لوكال هوست بنسمع على كل واجهات الشبكة.
const bindHost = (() => {
  const wanted = String(config.bind || '').trim();
  if (!wanted || /^(127\.|localhost$|::1$)/i.test(wanted)) return '0.0.0.0';
  return wanted;
})();

const pool = new Pool({
  host: config.db.host,
  port: config.db.port,
  database: config.db.database,
  user: config.db.user,
  password: config.db.password,
  max: 10,
  idleTimeoutMillis: 30000,
});

// اتصال قاعدة بيانات بيسقط في الخلفية مش المفروض يوقّع البوابة كلها:
// بنسجّله وبنسيب الطلب اللي جاي يرد بخطأه هو.
pool.on('error', (error) => {
  console.error('database pool error: ' + error.message);
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization,apikey,content-type,accept,accept-profile,content-profile,prefer,range,x-client-info,x-supabase-api-version',
  'Access-Control-Expose-Headers': 'content-range,content-profile,preference-applied,location',
  'Access-Control-Max-Age': '86400',
};

// ---------- أدوات ----------

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...CORS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

// اسم الجهاز وعناوينه: الفرع بيدوّر على الرئيسي بيهم لما عنوان الـDHCP يتغيّر،
// وشاشة «اختبار الاتصال» بتعرضهم في التفاصيل.
function localAddresses() {
  const list = [];
  try {
    const interfaces = os.networkInterfaces();
    for (const [name, entries] of Object.entries(interfaces)) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal) list.push({ name, address: entry.address });
      }
    }
  } catch {
    // مفيش عناوين: البوابة شغالة برضه على اللوكال هوست.
  }
  return list;
}

function machineName() {
  try {
    return os.hostname();
  } catch {
    return '';
  }
}

// كود المحل اللي على موقع المالك: البرنامج الرئيسي بيكتبه في الملف ده بعد ما يسجّل المطعم،
// والجهاز الفرعي بياخده من هنا عشان يبقى معاه نفس الكود اللي الموقع عارفه بدل كود من المثبّت.
// الملف بيتقري مع كل طلب، فالكود بيوصل للفرع من غير إعادة تشغيل البوابة.
function shopCode() {
  try {
    const code = fs.readFileSync(path.join(__dirname, 'shop-code.txt'), 'utf8').trim().toUpperCase();
    return /^[A-Z0-9-]{4,32}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}

// كود الفرع: الفرع الواحد ليه كود واحد مهما كان فيه كام جهاز. الرئيسي بيقوله للفرع زي كود المحل،
// والفرع بياخده منه بدل الكود اللي ولّده على نفسه أول تشغيل (اللي بيفضل احتياطي لو الرئيسي مش سامع).
function branchCode() {
  try {
    const code = fs.readFileSync(path.join(__dirname, 'branch-code.txt'), 'utf8').trim().toUpperCase();
    return /^[A-Z0-9-]{4,32}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}

// أكواد طاولات الفرع زي ما الرئيسي جابها من الموقع: الاسم والرابط والحالة، ومعه اللي اتغيّر
// واللي لسه مالوش كود. الفرع بيرسم الورقة منها، فمافيش أي مفتاح رفع بيعدّي على الشبكة.
// الملف بيتقري مع كل طلب، فالورقة على الفرع بتتحدّث أول ما الرئيسي يحدّثها.
function tableQr() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'table-qr.json'), 'utf8'));
    return {
      rows: Array.isArray(raw.rows) ? raw.rows : [],
      changed: Array.isArray(raw.changed) ? raw.changed : [],
      missing: Array.isArray(raw.missing) ? raw.missing : [],
      at: String(raw.at || ''),
    };
  } catch {
    return { rows: [], changed: [], missing: [], at: '' };
  }
}

// رابط صفحة منيو الفرع اللي الرئيسي جابه من اللوحة. الملف بيتقري مع كل طلب، فالفرع
// بيطبع الكود أول ما الرئيسي ينشر الرابط.
function menuLink() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'menu-link.json'), 'utf8'));
    const url = String(raw.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return { url: '', slug: '', at: '' };
    return { url, slug: String(raw.slug || ''), at: String(raw.at || '') };
  } catch {
    return { url: '', slug: '', at: '' };
  }
}

function identity() {
  return {
    name: 'egsoft-gateway',
    shopId: config.shopId || '',
    shopCode: shopCode(),
    branchCode: branchCode(),
    hostname: machineName(),
    port: config.port,
    // الواجهة اللي البوابة سامعة عليها: 0.0.0.0 معناه كل واجهات الشبكة، والفرع بيقدر
    // يعرف منها إن الرئيسي سامع على الشبكة مش على اللوكال هوست بس.
    bind: bindHost,
    addresses: localAddresses(),
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  const text = raw.toString('utf8').trim();
  if (!text) return {};
  if (text.startsWith('{') || text.startsWith('[')) return JSON.parse(text);
  // نموذج HTML (form-urlencoded)
  return Object.fromEntries(new URLSearchParams(text));
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signToken(payload) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const data = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', config.jwtSecret).update(data).digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(parts[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

function bearer(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

function usernameEmail(username) {
  const normalized = String(username || '').trim().toLowerCase();
  const hash = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 40);
  return `u-${hash}@users.egsoft.local`;
}

// اسم المستخدم اللي اتاخد قبل كده: الرسالة لازم تقول كده بالعربي بدل خطأ قاعدة بيانات
// انجليزي (duplicate key value violates unique constraint) الشاشة بتحوّله لرسالة اتصال.
const USERNAME_TAKEN = 'اسم المستخدم ده مستخدم بالفعل. اختار اسم مستخدم تاني.';

const isDuplicateKeyError = (error) => {
  if (!error) return false;
  if (error.code === '23505') return true;
  return /duplicate key value violates unique constraint/i.test(String(error.message || ''));
};

// صف auth.users اللي مالوش بروفايل في app_users (زي «نادر» اللي كان بيتزرع مع بيانات العرض
// وبعدين البروفايل بتاعه اتمسح): بيمسك الإيميل المشتق من اسم المستخدم، فأي محاولة إنشاء
// بنفس الاسم كانت بتفشل للأبد. بنستخدم الصف ده بدل ما نعمل واحد جديد.
async function existingAuthUser(email) {
  const { rows } = await pool.query(
    `select u.id, exists (select 1 from public.app_users a where a.id = u.id) as has_profile
       from auth.users u where u.email = $1 limit 1`,
    [email],
  );
  return rows[0] || null;
}

function publicUser(row) {
  return {
    id: row.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: usernameEmail(row.username),
    email_confirmed_at: new Date().toISOString(),
    phone: '',
    confirmed_at: new Date().toISOString(),
    last_sign_in_at: new Date().toISOString(),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { username: row.username, display_name: row.display_name },
    identities: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    is_anonymous: false,
  };
}

function sessionFor(row) {
  const now = Math.floor(Date.now() / 1000);
  const expiresIn = config.jwtExpirySeconds || 3600;
  const accessToken = signToken({
    sub: row.id,
    role: 'authenticated',
    aud: 'authenticated',
    email: usernameEmail(row.username),
    iat: now,
    exp: now + expiresIn,
    iss: 'egsoft-local',
  });
  const refreshToken = signToken({
    sub: row.id,
    type: 'refresh',
    iat: now,
    exp: now + 60 * 60 * 24 * 30,
    iss: 'egsoft-local',
  });
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: now + expiresIn,
    refresh_token: refreshToken,
    user: publicUser(row),
  };
}

async function loadAppUser(userId) {
  const { rows } = await pool.query(
    'select id, username, display_name, is_owner, is_active from public.app_users where id = $1',
    [userId],
  );
  return rows[0] || null;
}

// ---------- /auth/v1 ----------

async function handleToken(req, res, url) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
  const grantType = url.searchParams.get('grant_type') || 'password';
  let body;
  try {
    body = await readJson(req);
  } catch {
    return sendJson(res, 400, { error: 'invalid_request', error_description: 'طلب غير صالح.' });
  }

  if (grantType === 'refresh_token') {
    const claims = verifyToken(body.refresh_token);
    if (!claims || claims.type !== 'refresh') {
      return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' });
    }
    const row = await loadAppUser(claims.sub);
    if (!row || !row.is_active) {
      return sendJson(res, 400, { error: 'invalid_grant', error_description: 'الحساب غير مفعل أو لا يملك صلاحية الدخول.' });
    }
    return sendJson(res, 200, sessionFor(row));
  }

  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || !password) {
    return sendJson(res, 400, { error: 'invalid_request', error_description: 'Missing email or password' });
  }

  const { rows: users } = await pool.query(
    'select id, username, display_name, is_owner, is_active from public.app_users',
  );
  const row = users.find((user) => usernameEmail(user.username) === email);
  if (!row) {
    return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
  }

  const { rows: creds } = await pool.query(
    `select (c.password_hash = extensions.crypt($2, c.password_hash)) as ok
       from private.app_credentials c
      where c.user_id = $1`,
    [row.id, password],
  );
  if (!creds[0] || creds[0].ok !== true) {
    return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
  }
  if (!row.is_active) {
    return sendJson(res, 400, { error: 'invalid_grant', error_description: 'الحساب غير مفعل أو لا يملك صلاحية الدخول.' });
  }

  return sendJson(res, 200, sessionFor(row));
}

async function handleUser(req, res) {
  const claims = verifyToken(bearer(req));
  if (!claims || !claims.sub) {
    return sendJson(res, 401, { error: 'invalid_token', error_description: 'جلسة الدخول غير صالحة.' });
  }
  const row = await loadAppUser(claims.sub);
  if (!row) {
    return sendJson(res, 404, { error: 'user_not_found', error_description: 'User not found' });
  }
  return sendJson(res, 200, publicUser(row));
}

// ---------- /functions/v1 ----------

async function handleLoginUsers(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  try {
    const { rows } = await pool.query(
      `select username, display_name from public.app_users
        where is_active = true
        order by display_name asc`,
    );
    return sendJson(res, 200, {
      users: rows.map((user) => ({
        username: user.username,
        display_name: user.display_name || user.username,
      })),
    });
  } catch (error) {
    console.error('login-users error:', error.message);
    // كود واضح مع الرسالة: الفرع بيفرّق بين «الخدمة مش شغالة خالص» و«الخدمة شغالة بس
    // قاعدة البيانات واقعة» عشان يقول للكاشير السبب الحقيقي بدل رسالة عامة.
    return sendJson(res, 500, { error: 'تعذر تحميل قائمة المستخدمين من قاعدة البيانات على الجهاز الرئيسي.', code: 'database_down' });
  }
}

async function handleUserAdmin(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });

  const claims = verifyToken(bearer(req));
  if (!claims || !claims.sub) return sendJson(res, 401, { error: 'يجب تسجيل الدخول أولاً.' });

  let body;
  try {
    body = await readJson(req);
  } catch {
    return sendJson(res, 400, { error: 'طلب غير صالح.' });
  }

  const actorId = claims.sub;

  try {
    const { rows: actorRows } = await pool.query(
      'select is_owner, is_active from public.app_users where id = $1',
      [actorId],
    );
    const actor = actorRows[0];
    if (!actor || !actor.is_active) {
      return sendJson(res, 403, { error: 'الحساب غير مفعل أو لا يملك صلاحية الدخول.' });
    }

    let canManage = actor.is_owner === true;
    if (!canManage) {
      const { rows: permissionRows } = await pool.query(
        `select 1 from public.app_user_permissions
          where user_id = $1 and permission_key = 'users.manage' limit 1`,
        [actorId],
      );
      canManage = permissionRows.length > 0;
    }
    if (!canManage) return sendJson(res, 403, { error: 'ليس لديك صلاحية إدارة المستخدمين.' });

    const { rows: actorPermissionRows } = await pool.query(
      'select permission_key from public.app_user_permissions where user_id = $1',
      [actorId],
    );
    const actorPermissionSet = new Set(actorPermissionRows.map((item) => item.permission_key));

    const ownerOnlyGuard = (permissions, targetUserId) => {
      if (actor.is_owner) return null;
      if (targetUserId === actorId) return 'لا يمكنك تعديل حسابك أو صلاحياتك بنفسك.';
      if (permissions.includes('users.manage')) return 'منح صلاحية إدارة المستخدمين متاح للمالك الرئيسي فقط.';
      if (permissions.some((permission) => !actorPermissionSet.has(permission))) return 'لا يمكنك منح صلاحية لا تملكها.';
      return null;
    };

    const action = String(body.action || '');

    if (action === 'list') {
      const { rows: users } = await pool.query(
        `select id, username, display_name, is_owner, is_active, created_at
           from public.app_users order by created_at asc`,
      );
      const { rows: permissions } = await pool.query(
        'select user_id, permission_key from public.app_user_permissions',
      );
      return sendJson(res, 200, {
        users: users.map((user) => ({
          ...user,
          permissions: permissions.filter((p) => p.user_id === user.id).map((p) => p.permission_key),
        })),
      });
    }

    if (action === 'create') {
      const username = String(body.username || '').trim().toLowerCase();
      const displayName = String(body.display_name || '').trim();
      const password = String(body.password || '');
      const permissions = Array.isArray(body.permissions)
        ? body.permissions.filter((p) => typeof p === 'string')
        : [];
      if (!/^[\p{L}\p{N}._-]{3,32}$/u.test(username)) {
        return sendJson(res, 400, { error: 'اسم المستخدم من 3 إلى 32 حرفًا أو رقمًا، ويسمح بالنقطة والشرطة فقط.' });
      }
      if (password.length < 8) return sendJson(res, 400, { error: 'كلمة المرور يجب ألا تقل عن 8 أحرف.' });
      if (!displayName) return sendJson(res, 400, { error: 'اكتب اسم المستخدم الظاهر.' });
      const guard = ownerOnlyGuard(permissions);
      if (guard) return sendJson(res, 403, { error: guard });

      const email = usernameEmail(username);
      const existing = await existingAuthUser(email);
      // الاسم متاخد بحساب شغال: رسالة مفهومة بدل خطأ قاعدة البيانات.
      if (existing && existing.has_profile) return sendJson(res, 400, { error: USERNAME_TAKEN });

      const client = await pool.connect();
      try {
        await client.query('begin');
        let newId = existing ? existing.id : null;
        if (newId) {
          // صف قديم من غير بروفايل: بنكمّل عليه بدل ما نعمل صف تاني بنفس الإيميل.
          await client.query(
            `update auth.users set raw_user_meta_data = $2::jsonb, updated_at = now() where id = $1`,
            [newId, JSON.stringify({ username, display_name: displayName })],
          );
        } else {
          const { rows: createdRows } = await client.query(
            `insert into auth.users (id, email, raw_user_meta_data)
             values (gen_random_uuid(), $1, $2::jsonb) returning id`,
            [email, JSON.stringify({ username, display_name: displayName })],
          );
          newId = createdRows[0].id;
        }
        await client.query(
          `insert into public.app_users (id, username, display_name, is_owner, is_active)
           values ($1, $2, $3, false, true)`,
          [newId, username, displayName],
        );
        await client.query(
          `insert into private.app_credentials (user_id, password_hash)
           values ($1, extensions.crypt($2, extensions.gen_salt('bf', 10)))`,
          [newId, password],
        );
        for (const permission of permissions) {
          await client.query(
            'insert into public.app_user_permissions (user_id, permission_key) values ($1, $2)',
            [newId, permission],
          );
        }
        await client.query('commit');
        return sendJson(res, 200, { ok: true, user_id: newId });
      } catch (error) {
        await client.query('rollback').catch(() => {});
        console.error('user-admin create error:', error.message);
        if (isDuplicateKeyError(error)) return sendJson(res, 400, { error: USERNAME_TAKEN });
        return sendJson(res, 400, { error: error.message });
      } finally {
        client.release();
      }
    }

    if (action === 'update') {
      const userId = String(body.user_id || '');
      const { rows: targetRows } = await pool.query(
        'select id, is_owner from public.app_users where id = $1',
        [userId],
      );
      const target = targetRows[0];
      if (!target) return sendJson(res, 404, { error: 'المستخدم غير موجود.' });
      if (target.is_owner) return sendJson(res, 403, { error: 'لا يمكن تعديل حساب المالك الرئيسي من هنا.' });

      const username = String(body.username || '').trim().toLowerCase();
      const displayName = String(body.display_name || '').trim();
      const password = String(body.password || '');
      const permissions = Array.isArray(body.permissions)
        ? body.permissions.filter((p) => typeof p === 'string')
        : [];
      if (!/^[\p{L}\p{N}._-]{3,32}$/u.test(username)) {
        return sendJson(res, 400, { error: 'اسم المستخدم من 3 إلى 32 حرفًا أو رقمًا، ويسمح بالنقطة والشرطة فقط.' });
      }
      if (!displayName) return sendJson(res, 400, { error: 'اكتب الاسم الظاهر.' });
      if (password && password.length < 8) {
        return sendJson(res, 400, { error: 'كلمة المرور يجب ألا تقل عن 8 أحرف.' });
      }
      const guard = ownerOnlyGuard(permissions, userId);
      if (guard) return sendJson(res, 403, { error: guard });

      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(
          `update auth.users
              set email = $2,
                  raw_user_meta_data = $3::jsonb,
                  updated_at = now()
            where id = $1`,
          [userId, usernameEmail(username), JSON.stringify({ username, display_name: displayName })],
        );
        await client.query(
          `update public.app_users
              set username = $2, display_name = $3, updated_at = now()
            where id = $1`,
          [userId, username, displayName],
        );
        if (password) {
          await client.query(
            `insert into private.app_credentials (user_id, password_hash)
             values ($1, extensions.crypt($2, extensions.gen_salt('bf', 10)))
             on conflict (user_id) do update
                set password_hash = excluded.password_hash, updated_at = now()`,
            [userId, password],
          );
        }
        await client.query('delete from public.app_user_permissions where user_id = $1', [userId]);
        for (const permission of permissions) {
          await client.query(
            'insert into public.app_user_permissions (user_id, permission_key) values ($1, $2)',
            [userId, permission],
          );
        }
        await client.query('commit');
        return sendJson(res, 200, { ok: true });
      } catch (error) {
        await client.query('rollback').catch(() => {});
        console.error('user-admin update error:', error.message);
        if (isDuplicateKeyError(error)) return sendJson(res, 400, { error: USERNAME_TAKEN });
        return sendJson(res, 400, { error: error.message });
      } finally {
        client.release();
      }
    }

    if (action === 'set_active') {
      const userId = String(body.user_id || '');
      const active = body.active === true;
      const { rows: targetRows } = await pool.query(
        'select id, is_owner from public.app_users where id = $1',
        [userId],
      );
      const target = targetRows[0];
      if (!target) return sendJson(res, 404, { error: 'المستخدم غير موجود.' });
      if (target.is_owner) return sendJson(res, 403, { error: 'لا يمكن إيقاف حساب المالك الرئيسي.' });
      const guard = ownerOnlyGuard([], userId);
      if (guard) return sendJson(res, 403, { error: guard });

      await pool.query(
        'update public.app_users set is_active = $2, updated_at = now() where id = $1',
        [userId, active],
      );
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 400, { error: 'طلب غير معروف.' });
  } catch (error) {
    console.error('user-admin error:', error.message);
    return sendJson(res, 500, { error: 'حدث خطأ غير متوقع.' });
  }
}

// ---------- /rest/v1 (بروكسي لـ PostgREST) ----------

const PASS_HEADERS = [
  'authorization',
  'apikey',
  'content-type',
  'accept',
  'accept-profile',
  'content-profile',
  'prefer',
  'range',
  'x-client-info',
];

const RETURN_HEADERS = [
  'content-type',
  'content-range',
  'content-profile',
  'preference-applied',
  'location',
];

async function proxyRest(req, res, url) {
  const target = new URL(config.postgrestUrl);
  
// مجلد النسخ على الرئيسي: نفس مكان نسخ البرنامج (dataRoot/backups).
const BACKUP_NAME = /^(?:egsoft|final)-\d{4}-\d{2}-\d{2}(?:-\d{1,6})?\.dump$|^.+?-\d{4}-\d{2}-\d{2}-\d{4}\.dump$/;
const backupsDirPath = () => path.join(__dirname, '..', 'backups');
const backupList = () => {
  try {
    const dir = backupsDirPath();
    return fs.readdirSync(dir)
      .filter((name) => BACKUP_NAME.test(name))
      .map((name) => {
        const stat = fs.statSync(path.join(dir, name));
        return { name, size: stat.size, at: stat.mtime.toISOString() };
      })
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  } catch { return []; }
};
const sendBackupFile = (req, res, name) => {
  if (req.method !== 'GET' || !BACKUP_NAME.test(name)) return sendJson(res, 400, { error: 'bad_name' });
  const file = path.join(backupsDirPath(), name);
  if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'not_found' });
  const stat = fs.statSync(file);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': stat.size });
  fs.createReadStream(file).pipe(res);
};

const restPath = url.pathname.replace(/^\/rest\/v1/, '') || '/';
  target.pathname = restPath;
  target.search = url.search;

  const headers = {};
  for (const name of PASS_HEADERS) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }

  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const raw = await readBody(req);
    if (raw.length) body = raw;
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: 'manual',
    });
  } catch (error) {
    console.error('postgrest unreachable:', error.message);
    return sendJson(res, 502, {
      message: 'تعذر الوصول لخدمة قاعدة البيانات (PostgREST). اتأكد إنها شغالة على البورت 3001.',
    });
  }

  const buffer = Buffer.from(await upstream.arrayBuffer());
  const outHeaders = { ...CORS };
  for (const name of RETURN_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) outHeaders[name] = value;
  }
  outHeaders['Content-Length'] = buffer.length;
  res.writeHead(upstream.status, outHeaders);
  res.end(buffer);
}

// ---------- السيرفر ----------

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  res.on('finish', () => {
    console.log(`${req.method} ${url.pathname} -> ${res.statusCode} (${Date.now() - started}ms)`);
  });

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    return res.end();
  }

  try {
    if (url.pathname.startsWith('/rest/v1')) return await proxyRest(req, res, url);
    if (url.pathname === '/auth/v1/token') return await handleToken(req, res, url);
    if (url.pathname === '/auth/v1/user') return await handleUser(req, res);
    if (url.pathname === '/auth/v1/logout') {
      res.writeHead(204, CORS);
      return res.end();
    }
    if (url.pathname === '/auth/v1/health') return sendJson(res, 200, { name: 'egsoft-auth', ok: true });
    if (url.pathname === '/functions/v1/login-users') return await handleLoginUsers(req, res);
    if (url.pathname === '/functions/v1/user-admin') return await handleUserAdmin(req, res);
    // هوية الجهاز: الفرع بيسأل عنها وهو بيدوّر على الرئيسي في الشبكة.
    if (url.pathname === '/gateway/announce') return sendJson(res, 200, identity());
    // أكواد طاولات الفرع اللي الرئيسي جابها من الموقع: الفرع بيرسم ورقة QR منها،
    // من غير أي مفتاح ولا طلب للموقع من جهاز الفرع.
    if (url.pathname === '/gateway/table-qr') return sendJson(res, 200, tableQr());
    // رابط صفحة المنيو: الفرع بيطبعه من غير مفتاح رفع ولا طلب للموقع من جهازه.
    if (url.pathname === '/gateway/menu-link') return sendJson(res, 200, menuLink());

    // نسخ قاعدة البيانات: الجهاز الفرعي بياخد أحدث نسخة من هنا، عشان يبقى عنده
    // نسخة على قرصه لو الرئيسي باظ. القراءة بس، والأسماء محدودة بنمط النسخ.
    if (url.pathname === '/gateway/backups') return sendJson(res, 200, backupList());
    if (url.pathname.startsWith('/gateway/backups/')) return sendBackupFile(req, res, decodeURIComponent(url.pathname.slice('/gateway/backups/'.length)));
    // صفحة بسيطة على العنوان نفسه: صاحب المحل لما يكتب عنوان الجهاز الرئيسي في المتصفح
    // كان بيشوف صفحة فاضية ويحسب إن الاتصال واقع. الصفحة دي بتقول إن الخدمة شغالة وبتعرض
    // اسم الجهاز وكود المحل، فالتأكد مابقتش محتاجة مسار طويل.
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const info = identity();
      const rows = [
        ['الخدمة', 'EG SOFT gateway'],
        ['حالة الخدمة', 'شغالة'],
        ['اسم الجهاز', info.hostname || '-'],
        ['كود المحل', info.shopCode || info.shopId || '-'],
        ['كود الفرع', info.branchCode || '-'],
        ['المنفذ', String(info.port)],
        ['العناوين', info.addresses.map((entry) => entry.address).join(', ') || '-']
      ];
      const body = '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">'
        + '<title>EG SOFT gateway</title>'
        + '<style>body{font-family:Segoe UI,Tahoma,sans-serif;background:#f4f6f9;color:#263244;margin:0;padding:32px}'
        + 'main{max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:24px;box-shadow:0 2px 12px rgba(0,0,0,.08)}'
        + 'h1{font-size:18px;margin:0 0 4px}p{color:#5b6878;font-size:13px;margin:0 0 16px}'
        + 'table{width:100%;border-collapse:collapse;font-size:13px}td{padding:6px 0;border-bottom:1px solid #eef1f5}'
        + 'td:first-child{color:#7b8798;width:40%}.ok{color:#1d9a53;font-weight:700}</style>'
        + '<main><h1>EG SOFT gateway</h1><p>خدمة الاتصال بين أجهزة الكاشير شغالة على الجهاز ده.</p><table>'
        + rows.map(([key, value]) => '<tr><td>' + key + '</td><td>' + (key === 'حالة الخدمة' ? '<span class="ok">' + value + '</span>' : value) + '</td></tr>').join('')
        + '</table></main></html>';
      res.writeHead(200, { ...CORS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
      return res.end(body);
    }
    if (url.pathname === '/health') {
      // الاختبار الحقيقي اللي الكاشير بيعمله: الجهاز بيرد؟ الخدمة هي خدمة البرنامج؟
      // المفتاح مقبول؟ قاعدة البيانات شغالة؟ الخدمة بترد 200 حتى لو القاعدة واقعة،
      // عشان الشاشة تقول «القاعدة مش شغالة» بدل ما تقول «مفيش اتصال».
      const supplied = bearer(req) || String(req.headers.apikey || '');
      const keyState = !supplied ? 'missing' : verifyToken(supplied) ? 'accepted' : 'rejected';
      let database = 'down';
      try {
        await pool.query('select 1');
        database = 'up';
      } catch {
        database = 'down';
      }
      return sendJson(res, 200, { ...identity(), ok: true, key: keyState, database, postgrest: config.postgrestUrl, time: new Date().toISOString() });
    }
    return sendJson(res, 404, { error: 'not_found', path: url.pathname });
  } catch (error) {
    console.error('gateway error:', error);
    return sendJson(res, 500, { error: 'internal_error', message: error.message });
  }
});

// البوابة شغالة لوحدها (عملية مستقلة أو مهمة ويندوز) ولا جوه البرنامج؟
// لو جوه البرنامج، ممنوع نخرج من العملية عند أي خطأ: ده هيقفل البرنامج كله.
const standalone = require.main === module;

// البوابة بتتشغّل من البرنامج كعملية مستقلة، أو من مهمة الويندوز بوضع «البوابة بس».
// start() بترجع لما السيرفر يسمع فعلاً، وبترفض لو المنفذ واخده برنامج تاني —
// من غير كده كان الخطأ بيعدي صامت والفرع بيقول «مفيش اتصال» من غير سبب.
let started = null;

function start() {
  if (started) return started;
  started = new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening);
      started = null;
      console.error('EG SOFT gateway could not open port ' + config.port + ': ' + error.message);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addresses = localAddresses();
      console.log('EG SOFT gateway شغالة على ' + bindHost + ':' + config.port);
      console.log('عناوين الجهاز على الشبكة: ' + (addresses.map((entry) => entry.address + ':' + config.port).join(', ') || 'مفيش واجهة شبكة'));
      console.log('PostgREST: ' + config.postgrestUrl);
      console.log('قاعدة البيانات: ' + config.db.host + ':' + config.db.port + '/' + config.db.database);
      resolve({ port: config.port, bind: bindHost, addresses });
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(config.port, bindHost);
  });
  return started;
}

// خطأ بعد ما السيرفر قام: بيتكتب في اللوج والعملية تخرج، والبرنامج (أو مهمة الويندوز)
// بيشغّلها تاني بدل ما تفضل ميتة والفرع مش عارف ليه.
server.on('error', (error) => {
  console.error('gateway error: ' + error.message);
});
process.on('uncaughtException', (error) => {
  console.error('gateway crashed: ' + (error && error.stack ? error.stack : String(error)));
  if (standalone) process.exit(1);
});
process.on('unhandledRejection', (error) => {
  console.error('gateway rejected: ' + (error && error.stack ? error.stack : String(error)));
  if (standalone) process.exit(1);
});

process.on('SIGINT', async () => {
  await pool.end().catch(() => {});
  process.exit(0);
});

module.exports = { start, server };

if (standalone) {
  start().catch((error) => {
    // المنفذ واخده بوابة شغالة بالفعل: مفيش مشكلة، والعملية بتقفل بهدوء.
    process.exit(error && error.code === 'EADDRINUSE' ? 3 : 1);
  });
}
