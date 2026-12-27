import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function usernameEmail(username: string) {
  const normalized = username.trim().toLowerCase();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
  return `u-${hash}@users.egsoft.local`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "الطلب لازم يتبعت بطريقة POST." }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization) return json({ error: "يجب تسجيل الدخول أولاً." }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "إعدادات خدمة المستخدمين غير مكتملة." }, 500);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const accessToken = authorization.replace(/^Bearer\s+/i, '');
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  if (authError || !authData.user) return json({ error: "جلسة الدخول غير صالحة." }, 401);

  const { data: actor, error: actorError } = await admin
    .from("app_users")
    .select("is_owner,is_active")
    .eq("id", authData.user.id)
    .maybeSingle();

  if (actorError || !actor?.is_active) return json({ error: "الحساب غير مفعل أو لا يملك صلاحية الدخول." }, 403);

  let canManage = actor.is_owner === true;
  if (!canManage) {
    const { data: permission } = await admin
      .from("app_user_permissions")
      .select("permission_key")
      .eq("user_id", authData.user.id)
      .eq("permission_key", "users.manage")
      .maybeSingle();
    canManage = Boolean(permission);
  }
  if (!canManage) return json({ error: "ليس لديك صلاحية إدارة المستخدمين." }, 403);

  const { data: actorPermissions } = await admin
    .from("app_user_permissions")
    .select("permission_key")
    .eq("user_id", authData.user.id);
  const actorPermissionSet = new Set((actorPermissions || []).map((item) => item.permission_key));
  const ownerOnlyGuard = (permissions: string[], targetUserId?: string) => {
    if (actor.is_owner) return null;
    if (targetUserId === authData.user.id) return "لا يمكنك تعديل حسابك أو صلاحياتك بنفسك.";
    if (permissions.includes("users.manage")) return "منح صلاحية إدارة المستخدمين متاح للمالك الرئيسي فقط.";
    if (permissions.some((permission) => !actorPermissionSet.has(permission))) return "لا يمكنك منح صلاحية لا تملكها.";
    return null;
  };

  try {
    const body = await req.json();
    const action = String(body.action || "");

    if (action === "list") {
      const { data: users, error } = await admin
        .from("app_users")
        .select("id,username,display_name,is_owner,is_active,created_at")
        .order("created_at", { ascending: true });
      if (error) throw error;
      const { data: permissions, error: permissionError } = await admin
        .from("app_user_permissions")
        .select("user_id,permission_key");
      if (permissionError) throw permissionError;
      return json({
        users: (users || []).map((user) => ({
          ...user,
          permissions: (permissions || []).filter((p) => p.user_id === user.id).map((p) => p.permission_key),
        })),
      });
    }

    if (action === "create") {
      const username = String(body.username || "").trim().toLowerCase();
      const displayName = String(body.display_name || "").trim();
      const password = String(body.password || "");
      const permissions = Array.isArray(body.permissions) ? body.permissions.filter((p: unknown) => typeof p === "string") : [];
      if (!/^[\p{L}\p{N}._-]{3,32}$/u.test(username)) return json({ error: "اسم المستخدم من 3 إلى 32 حرفًا أو رقمًا، ويسمح بالنقطة والشرطة فقط." }, 400);
      if (password.length < 8) return json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف." }, 400);
      if (!displayName) return json({ error: "اكتب اسم المستخدم الظاهر." }, 400);
      const permissionGuard = ownerOnlyGuard(permissions);
      if (permissionGuard) return json({ error: permissionGuard }, 403);

      const email = await usernameEmail(username);
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username, display_name: displayName },
      });
      if (createError || !created.user) { console.error("create user failed", createError); return json({ error: "تعذر إنشاء الحساب. راجع بيانات المستخدم وجرب تاني." }, 400); }

      const { error: profileError } = await admin.from("app_users").insert({
        id: created.user.id, username, display_name: displayName, is_owner: false, is_active: true,
      });
      if (profileError) {
        await admin.auth.admin.deleteUser(created.user.id);
        console.error("app_users insert failed", profileError);
        return json({ error: "تعذر حفظ بيانات المستخدم في قاعدة البيانات." }, 400);
      }

      if (permissions.length) {
        const rows = permissions.map((permission_key: string) => ({ user_id: created.user!.id, permission_key }));
        const { error: permissionError } = await admin.from("app_user_permissions").insert(rows);
        if (permissionError) {
          await admin.auth.admin.deleteUser(created.user.id);
          console.error("app_user_permissions insert failed", permissionError);
          return json({ error: "تعذر حفظ صلاحيات المستخدم." }, 400);
        }
      }
      return json({ ok: true, user_id: created.user.id });
    }

    if (action === "update") {
      const userId = String(body.user_id || "");
      const { data: target, error: targetError } = await admin
        .from("app_users").select("id,is_owner").eq("id", userId).maybeSingle();
      if (targetError || !target) return json({ error: "المستخدم غير موجود." }, 404);
      if (target.is_owner) return json({ error: "لا يمكن تعديل حساب المالك الرئيسي من هنا." }, 403);

      const username = String(body.username || "").trim().toLowerCase();
      const displayName = String(body.display_name || "").trim();
      const password = String(body.password || "");
      const permissions = Array.isArray(body.permissions) ? body.permissions.filter((p: unknown) => typeof p === "string") : [];
      if (!/^[\p{L}\p{N}._-]{3,32}$/u.test(username)) return json({ error: "اسم المستخدم من 3 إلى 32 حرفًا أو رقمًا، ويسمح بالنقطة والشرطة فقط." }, 400);
      if (!displayName) return json({ error: "اكتب الاسم الظاهر." }, 400);
      if (password && password.length < 8) return json({ error: "كلمة المرور يجب ألا تقل عن 8 أحرف." }, 400);
      const permissionGuard = ownerOnlyGuard(permissions, userId);
      if (permissionGuard) return json({ error: permissionGuard }, 403);

      const authUpdate: Record<string, unknown> = {
        email: await usernameEmail(username),
        email_confirm: true,
        user_metadata: { username, display_name: displayName },
      };
      if (password) authUpdate.password = password;
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(userId, authUpdate);
      if (authUpdateError) { console.error("update user failed", authUpdateError); return json({ error: "تعذر تحديث بيانات الدخول للمستخدم." }, 400); }

      const { error: profileError } = await admin.from("app_users")
        .update({ username, display_name: displayName, updated_at: new Date().toISOString() })
        .eq("id", userId);
      if (profileError) { console.error("app_users update failed", profileError); return json({ error: "تعذر تحديث بيانات المستخدم في قاعدة البيانات." }, 400); }

      const { error: deletePermissionsError } = await admin.from("app_user_permissions").delete().eq("user_id", userId);
      if (deletePermissionsError) { console.error("permissions delete failed", deletePermissionsError); return json({ error: "تعذر تحديث صلاحيات المستخدم." }, 400); }
      if (permissions.length) {
        const rows = permissions.map((permission_key: string) => ({ user_id: userId, permission_key }));
        const { error: insertPermissionsError } = await admin.from("app_user_permissions").insert(rows);
        if (insertPermissionsError) { console.error("permissions insert failed", insertPermissionsError); return json({ error: "تعذر حفظ صلاحيات المستخدم." }, 400); }
      }
      return json({ ok: true });
    }

    if (action === "set_active") {
      const userId = String(body.user_id || "");
      const active = body.active === true;
      const { data: target, error: targetError } = await admin
        .from("app_users").select("id,is_owner").eq("id", userId).maybeSingle();
      if (targetError || !target) return json({ error: "المستخدم غير موجود." }, 404);
      if (target.is_owner) return json({ error: "لا يمكن إيقاف حساب المالك الرئيسي." }, 403);
      const permissionGuard = ownerOnlyGuard([], userId);
      if (permissionGuard) return json({ error: permissionGuard }, 403);

      const { error: authUpdateError } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: active ? "none" : "876000h",
      });
      if (authUpdateError) { console.error("update user failed", authUpdateError); return json({ error: "تعذر تحديث بيانات الدخول للمستخدم." }, 400); }
      const { error: profileError } = await admin.from("app_users")
        .update({ is_active: active, updated_at: new Date().toISOString() })
        .eq("id", userId);
      if (profileError) { console.error("app_users update failed", profileError); return json({ error: "تعذر تحديث بيانات المستخدم في قاعدة البيانات." }, 400); }
      return json({ ok: true });
    }

    return json({ error: "طلب غير معروف." }, 400);
  } catch (error) {
    console.error("user-admin unexpected error", error);
    return json({ error: "حدث خطأ غير متوقع في خدمة المستخدمين. جرب تاني." }, 500);
  }
});
