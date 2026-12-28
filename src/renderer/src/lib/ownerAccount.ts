// صاحب المحل (المالك الرئيسي) ولا مستخدم تاني: دي هوية الحساب اللي داخل، مش صلاحية.
// البرنامج بيقرا is_owner من app_users وقت الدخول، وبيعلّم هنا. أي حاجة بتخص حساب المالك
// على الموقع بتتعرض وبتشتغل لصاحب المحل بس: مستخدم معاه كل الصلاحيات لسه مش صاحب المحل،
// فمايشوفش الخانات ومايقدرش يغيّر اسم المستخدم ولا كلمة السر.
let ownerAccountSignedIn = false

export const setOwnerAccountSignedIn = (value: boolean): void => { ownerAccountSignedIn = value === true }

export const isOwnerAccountSignedIn = (): boolean => ownerAccountSignedIn
