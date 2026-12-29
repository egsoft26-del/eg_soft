export type PermissionItem = { key: string; label: string };
export type PermissionGroup = { title: string; items: PermissionItem[] };

export const permissionGroups: PermissionGroup[] = [
  { title: "الشاشات الرئيسية", items: [
    { key: "pos.view", label: "فتح شاشة نقاط البيع" },
    { key: "menu.view", label: "فتح إدارة المنيو" },
    { key: "printers.view", label: "فتح الطابعات والطاولات" },
    { key: "inventory.view", label: "فتح إدارة المخزن" },
    { key: "billing.view", label: "فتح إعدادات الحسابات" },
    { key: "revenue.view", label: "فتح الإيراد اليومي" },
    { key: "employees.view", label: "فتح إدارة الموظفين" },
    { key: "attendance.view", label: "فتح الحضور والانصراف" },
    { key: "kds.manage", label: "إدارة شاشات التشغيل (ريسبشن / بار / مطبخ)" },
    { key: "kds.view", label: "فتح شاشة التشغيل ومتابعة الطلبات" },
    { key: "users.manage", label: "إدارة المستخدمين والصلاحيات" },
  ]},
  { title: "نقاط البيع والطلبات", items: [
    { key: "pos.hall", label: "استخدام تابة الصالة" },
    { key: "pos.takeaway", label: "استخدام تابة التيكاوي" },
    { key: "pos.delivery", label: "استخدام تابة الدليفري" },
    { key: "pos.all", label: "استخدام تابة الكل" },
    { key: "orders.create", label: "إنشاء أوردر جديد" },
    { key: "orders.edit", label: "تعديل الأوردر والأصناف" },
    { key: "orders.cancel", label: "إلغاء الأوردر" },
    { key: "orders.discount", label: "عمل خصم" },
    { key: "orders.transfer", label: "نقل أوردر أو صنف" },
    { key: "orders.pay", label: "سداد الأوردر" },
    { key: "orders.print", label: "طباعة الأوردر أو الفاتورة" },
    { key: "orders.export", label: "تصدير كشف الفواتير" },
    { key: "orders.assign_driver", label: "تعيين طيار للأوردر" },
    { key: "orders.receive_driver", label: "تسجيل استلام الطيار" },
    { key: "orders.comment", label: "إضافة تعليق على الصنف" },
  ]},
  { title: "إدارة المنيو", items: [
    { key: "menu.categories.manage", label: "إضافة وتعديل وحذف الأقسام" },
    { key: "menu.products.create", label: "إضافة صنف" },
    { key: "menu.products.edit", label: "تعديل صنف" },
    { key: "menu.products.delete", label: "حذف صنف" },
    { key: "menu.recipes.manage", label: "إدارة الوصفات والخامات" },
    { key: "menu.ingredients.manage", label: "إدارة خامات المنيو" },
    { key: "menu.partitions.manage", label: "إدارة البارتشنات" },
    { key: "menu.charges.manage", label: "إدارة الضريبة والخدمة" },
  ]},
  { title: "الطابعات والطاولات", items: [
    { key: "printers.manage", label: "إضافة وتعديل وحذف الطابعات" },
    { key: "halls.manage", label: "إدارة الصالات" },
    { key: "tables.manage", label: "إدارة المناطق والطاولات" },
  ]},
  { title: "المخزن", items: [
    { key: "inventory.items.manage", label: "إضافة وتعديل وحذف الخامات" },
    { key: "inventory.purchases.manage", label: "إدارة الوارد والطلبيات" },
    { key: "inventory.stocktake", label: "الجرد وتسوية المخزون" },
    { key: "inventory.waste.manage", label: "تسجيل وإدارة الهالك" },
    { key: "inventory.movements.view", label: "عرض حركة المخزن" },
    { key: "inventory.print", label: "طباعة تقارير المخزن" },
  ]},
  { title: "الحسابات والإيراد", items: [
    { key: "billing.update", label: "تعديل إعدادات الحسابات" },
    { key: "revenue.close_day", label: "إقفال يوم التشغيل" },
    { key: "revenue.driver_settlement", label: "تصفية حساب الطيارين" },
    { key: "revenue.print", label: "طباعة أو تصدير تقارير الإيراد" },
  ]},
  { title: "الموظفون والحضور", items: [
    { key: "employees.create", label: "إضافة موظف أو طيار" },
    { key: "employees.edit", label: "تعديل بيانات الموظفين" },
    { key: "employees.delete", label: "حذف موظف" },
    { key: "employees.drivers.manage", label: "إدارة الطيارين والعمولات" },
    // الراتب بيشوفه ويعدّله اللي معاه الصلاحية دي بس (كانت مستخدمة في الكود ومش معرّفة).
    { key: "employees.salary.view", label: "عرض الراتب والخصومات" },
    { key: "employees.salary.edit", label: "تعديل الراتب والخصومات وأيام الإجازة" },
    { key: "attendance.manage", label: "تسجيل وتعديل الحضور والانصراف" },
  ]},
  { title: "الشكاوى والأجهزة", items: [
    { key: "complaints.view", label: "فتح شكاوى العملاء" },
    { key: "complaints.manage", label: "الرد على الشكاوى وتغيير حالتها" },
    { key: "devices.view", label: "فتح إعدادات الجهاز" },
    { key: "devices.manage", label: "تغيير إعدادات الجهاز والأجهزة الفرعية" },
  ]},
  { title: "الواي فاي", items: [
    { key: "wifi.view", label: "فتح شاشة الواي فاي" },
    { key: "wifi.manage", label: "إدارة جلسات وباقات الواي فاي" },
  ]},
  { title: "النسخ الاحتياطية", items: [
    { key: "backups.view", label: "فتح شاشة النسخ الاحتياطية" },
    { key: "backups.folder", label: "تغيير مجلد النسخ الاحتياطية" },
    // الاسترجاع بيمسح بيانات التشغيل ويرجّع نسخة قديمة: صلاحية لوحدها، مش لكل مستخدم.
    { key: "backups.restore", label: "استرجاع نسخة احتياطية على قاعدة التشغيل" },
  ]},
];

export const allPermissionKeys = permissionGroups.flatMap(group => group.items.map(item => item.key));
