import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Edit3, KeyRound, Plus, RefreshCw, Save, ShieldCheck, UserRound, UserX, Users, X } from "lucide-react";
import { supabase } from "../lib/supabase";
import { permissionGroups, allPermissionKeys } from "../lib/permissions";

type AppUser = {
  id: string;
  username: string;
  display_name: string;
  is_owner: boolean;
  is_active: boolean;
  created_at: string;
  permissions: string[];
};

type Props = { onBack: () => void };
const emptyForm = { username: "", display_name: "", password: "", permissions: [] as string[] };
// رسالة الخدمة ممكن ترجع انجليزي؛ بنعرض العربي بس وبنحول الباقي لرسالة مفهومة.
const hasArabic = (value: string) => /[\u0600-\u06FF]/.test(value || "");

export default function UsersPermissionsPage({ onBack }: Props) {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [mode, setMode] = useState<"create" | "edit">("create");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // رد الخطأ من الخدمة فيه السبب الحقيقي (اسم مستخدم متاخد، أو صلاحية، أو خطأ قاعدة بيانات)،
  // والرسالة العامة «تعذر الاتصال» كانت بتخفي السبب وتخلي المشكلة تبان مشكلة شبكة.
  const invokeErrorMessage = useCallback(async (invokeError: unknown) => {
    const context = (invokeError as { context?: Response } | null)?.context;
    if (context && typeof context.clone === "function") {
      try {
        const body = (await context.clone().json()) as { error?: unknown };
        const message = typeof body?.error === "string" ? body.error.trim() : "";
        if (message && hasArabic(message)) return message;
        if (message) console.warn("user-admin:", message);
      } catch { /* الرد مش JSON */ }
    }
    return "تعذر الاتصال بخدمة المستخدمين. اتأكد من الاتصال وجرب تاني.";
  }, []);

  const invokeAdmin = useCallback(async (body: Record<string, unknown>) => {
    if (!supabase) throw new Error("قاعدة البيانات غير متصلة. اتأكد من إعدادات الاتصال وجرب تاني.");
    const { data, error: invokeError } = await supabase.functions.invoke("user-admin", { body });
    if (invokeError) throw new Error(await invokeErrorMessage(invokeError));
    if (data?.error) throw new Error(hasArabic(data.error) ? data.error : "تعذر تنفيذ العملية على المستخدم.");
    return data;
  }, [invokeErrorMessage]);

  const loadUsers = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const data = await invokeAdmin({ action: "list" });
      setUsers((data.users || []) as AppUser[]);
    } catch (e) {
      setError(e instanceof Error && hasArabic(e.message) ? e.message : "تعذر تحميل قائمة المستخدمين. جرب تاني.");
    } finally { setLoading(false); }
  }, [invokeAdmin]);

  useEffect(() => { void loadUsers(); }, [loadUsers]);

  const startCreate = () => {
    setSelectedId(""); setForm(emptyForm); setMode("create"); setError(""); setNotice("");
  };

  const startEdit = (user: AppUser) => {
    if (user.is_owner) return;
    setSelectedId(user.id);
    setForm({ username: user.username, display_name: user.display_name, password: "", permissions: [...user.permissions] });
    setMode("edit"); setError(""); setNotice("");
  };

  const togglePermission = (key: string) => {
    setForm(current => ({ ...current, permissions: current.permissions.includes(key) ? current.permissions.filter(item => item !== key) : [...current.permissions, key] }));
  };

  const toggleGroup = (keys: string[]) => {
    const allChecked = keys.every(key => form.permissions.includes(key));
    setForm(current => ({ ...current, permissions: allChecked ? current.permissions.filter(key => !keys.includes(key)) : [...new Set([...current.permissions, ...keys])] }));
  };

  const save = async () => {
    setError(""); setNotice("");
    if (!form.username.trim() || !form.display_name.trim()) { setError("اكتب اسم المستخدم واسمه الظاهر."); return; }
    if (mode === "create" && form.password.length < 8) { setError("كلمة المرور لازم تكون 8 أحرف على الأقل."); return; }
    if (form.password && form.password.length < 8) { setError("كلمة المرور لازم تكون 8 أحرف على الأقل."); return; }
    if (form.permissions.some(key => !allPermissionKeys.includes(key))) { setError("فيه صلاحية غير معروفة. اقفل الصفحة وافتحها تاني."); return; }
    setSaving(true);
    try {
      if (mode === "create") {
        await invokeAdmin({ action: "create", username: form.username, display_name: form.display_name, password: form.password, permissions: form.permissions });
        setNotice("تم إنشاء المستخدم بنجاح.");
      } else {
        await invokeAdmin({ action: "update", user_id: selectedId, username: form.username, display_name: form.display_name, password: form.password, permissions: form.permissions });
        setNotice("تم حفظ تعديلات المستخدم والصلاحيات.");
      }
      await loadUsers();
      setForm(emptyForm); setMode("create"); setSelectedId("");
    } catch (e) {
      setError(e instanceof Error && hasArabic(e.message) ? e.message : "تعذر حفظ بيانات المستخدم. جرب تاني.");
    } finally { setSaving(false); }
  };

  const toggleActive = async (user: AppUser) => {
    if (user.is_owner) return;
    setError(""); setNotice(""); setSaving(true);
    try {
      await invokeAdmin({ action: "set_active", user_id: user.id, active: !user.is_active });
      setNotice(user.is_active ? "تم إيقاف المستخدم." : "تم تفعيل المستخدم.");
      await loadUsers();
    } catch (e) { setError(e instanceof Error && hasArabic(e.message) ? e.message : "تعذر تغيير حالة المستخدم. جرب تاني."); }
    finally { setSaving(false); }
  };

  const permissionCount = useMemo(() => form.permissions.length, [form.permissions]);
  return <main className="users-page" dir="rtl">
    <header className="users-page-header">
      <button className="users-back" onClick={onBack}><ArrowRight size={17}/> رجوع للإدارة</button>
      <div><span>EG SOFT · ACCESS CONTROL</span><h1>المستخدمون والصلاحيات</h1><p>أنشئ حسابات وحدد بالضبط الصفحات والعمليات المسموح لكل مستخدم بها.</p></div>
      <button className="users-refresh" onClick={() => void loadUsers()} disabled={loading}><RefreshCw size={16}/> تحديث</button>
    </header>
    <div className="users-layout">
      <section className="users-list-panel">
        <div className="users-panel-title"><div><Users size={18}/><b>حسابات النظام</b></div><button onClick={startCreate}><Plus size={16}/> مستخدم جديد</button></div>
        {loading ? <div className="users-empty">جارٍ تحميل المستخدمين...</div> : users.length === 0 ? <div className="users-empty">لا يوجد مستخدمون.</div> : users.map(user => <article className={selectedId === user.id ? "users-list-row selected" : "users-list-row"} key={user.id}>
          <div className="users-avatar"><UserRound size={18}/></div>
          <div className="users-list-info"><b>{user.display_name}</b><small>@{user.username}</small><span className={user.is_active ? "users-status active" : "users-status inactive"}>{user.is_owner ? "المالك الرئيسي" : user.is_active ? "مفعل" : "موقوف"}</span></div>
          <div className="users-row-actions">
            {!user.is_owner && <button title="تعديل المستخدم" onClick={() => startEdit(user)}><Edit3 size={15}/></button>}
            {!user.is_owner && <button title={user.is_active ? "إيقاف المستخدم" : "تفعيل المستخدم"} onClick={() => void toggleActive(user)} disabled={saving}>{user.is_active ? <UserX size={15}/> : <Check size={15}/>}</button>}
          </div>
        </article>)}
      </section>
      <section className="users-editor-panel">
        <div className="users-panel-title"><div><ShieldCheck size={18}/><b>{mode === "create" ? "إضافة مستخدم جديد" : "تعديل المستخدم والصلاحيات"}</b></div>{mode === "edit" && <button className="users-cancel-edit" onClick={startCreate}><X size={15}/> إلغاء التعديل</button>}</div>
        <div className="users-form-grid">
          <label>الاسم الظاهر<input value={form.display_name} onChange={e => setForm(v => ({ ...v, display_name: e.target.value }))} placeholder="مثال: أحمد محمد"/></label>
          <label>اسم المستخدم<input value={form.username} onChange={e => setForm(v => ({ ...v, username: e.target.value }))} placeholder="مثال: ahmed" dir="ltr"/></label>
          <label className="users-password-field"><span>{mode === "create" ? "كلمة المرور" : "كلمة مرور جديدة (اختياري)"}</span><div><KeyRound size={16}/><input type="password" value={form.password} onChange={e => setForm(v => ({ ...v, password: e.target.value }))} placeholder={mode === "create" ? "8 أحرف على الأقل" : "اتركها فارغة دون تغيير"} autoComplete="new-password"/></div></label>
        </div>
        <div className="users-permissions-heading"><div><b>صلاحيات المستخدم</b><small>المحدد: {permissionCount} صلاحية</small></div><button onClick={() => setForm(v => ({ ...v, permissions: [...allPermissionKeys] }))}>تحديد الكل</button><button onClick={() => setForm(v => ({ ...v, permissions: [] }))}>إلغاء الكل</button></div>
        <div className="users-permission-groups">
          {permissionGroups.map(group => {
            const keys = group.items.map(item => item.key);
            const checkedCount = keys.filter(key => form.permissions.includes(key)).length;
            return <section className="users-permission-group" key={group.title}>
              <header><b>{group.title}</b><button onClick={() => toggleGroup(keys)}>{checkedCount === keys.length ? "إلغاء المجموعة" : "تحديد المجموعة"} ({checkedCount}/{keys.length})</button></header>
              <div>{group.items.map(item => <label key={item.key}><input type="checkbox" checked={form.permissions.includes(item.key)} onChange={() => togglePermission(item.key)}/><span>{item.label}</span></label>)}</div>
            </section>;
          })}
        </div>
        {error && <div className="users-message error">{error}</div>}
        {notice && <div className="users-message success">{notice}</div>}
        <footer className="users-editor-footer"><small>حساب المالك الرئيسي محمي ولا يمكن إيقافه أو تعديل صلاحياته.</small><button onClick={() => void save()} disabled={saving}>{saving ? "جارٍ الحفظ..." : <><Save size={16}/> {mode === "create" ? "إنشاء المستخدم" : "حفظ التعديلات"}</>}</button></footer>
      </section>
    </div>
  </main>;
}
