// توليد سر جديد للاشتراك. بيتحط في مكانين: على السيرفر (سر عند البائع) وجوه البرنامج
// (VITE_EGSOFT_LICENSE_SECRET وقت البناء، أو الثابت SHIPPED_SECRET في lib/license.ts).
// تغيير السر بيلغي كل الأكواد القديمة، فبيتعمل مرة واحدة قبل البيع.
import { randomBytes } from 'node:crypto'
console.log(randomBytes(32).toString('hex').toUpperCase())
