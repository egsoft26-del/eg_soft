// ملفات مقاطع الصوت الاحترافي بعد البناء.
// المقاطع بتتحط في src/renderer/src/assets/announcer/<language>/<key>.<ext>، وفيت
// بيحوّل كل ملف لعنوان وقت البناء، فالبرنامج بيقراها من جوه نفسه (مفيش إنترنت).
// الملف ده هو المكان الوحيد اللي بيعرف فيت؛ باقي الكود بياخد الخريطة كمعامل،
// عشان يفضل قابل للاختبار من غير بناء.

export const clipFiles = import.meta.glob('../assets/announcer/*/*.{opus,ogg,mp3,wav,m4a}', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>
