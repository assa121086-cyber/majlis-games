# ألعاب المجلس الجماعية — موقع مستقل

موقع ثابت عربي RTL بـ١٢ لعبة جماعية وطور «سين جيم»، يعمل من الجوال والمتصفح بدون حسابات.

## النشر على Vercel
1. ارفع هذا المجلد إلى مستودع GitHub جديد (مثل `majlis-games-site`).
2. في Vercel: **Add New → Project** واختر المستودع، واترك الإعدادات الافتراضية (لا أمر بناء، والمجلد الجذر هو نفسه).
3. انشر، وسيظهر رابط عام مثل `https://majlis-games-site.vercel.app` ترسله للعائلة.

بدون GitHub: من مجلد المشروع شغّل `npx vercel --prod` بعد تسجيل الدخول.

## كيف تعمل المزامنة؟
- المزامنة لحظية عبر **Supabase Realtime Broadcast + Presence** على نفس مشروع موقع التوقعات (المفتاح العام في `config.js`).
- **المضيف هو صاحب الغرفة ويجب أن يبقى متصلًا وفاتحًا الصفحة طوال الجلسة**؛ حالة الغرفة عنده وتُبث للاعبين، وإذا أغلق الصفحة توقفت الغرفة.
- اللاعبون يدخلون برابط الدعوة أو كود الغرفة (٤ خانات) بالاسم والإيموجي فقط.
- الإجابات والتصويتات سرية حتى الكشف، والكلمات السرية تصل لصاحبها فقط.

## الملفات
- `index.html` الصفحة، `styles.css` الهوية الليلية، `app.js` محرك اللعب والمزامنة،
  `data.js` بنوك الألعاب والتصنيفات الـ٢٤ وأسئلة سين جيم، `config.js` إعدادات Supabase،
  `manifest.webmanifest` + `sw.js` + `icon.svg` لقابلية الإضافة للشاشة الرئيسية.

## حساب اختياري ومزامنة سحابية
اللعب كضيف كامل دون حساب. تسجيل الدخول اختياري (بريد برابط/كود سحري، أو «المتابعة باستخدام Google») لحفظ سجل الجولات وحزم الأسئلة والملف عبر الأجهزة. لتفعيل الحفظ السحابي: نفّذ `supabase-auth.sql` مرة واحدة في Supabase SQL Editor، وأضف رابط الموقع في Authentication → URL Configuration (Site URL وRedirect URLs). دون ذلك يعمل كل شيء محليًا بهدوء.

### تفعيل Google (مرة واحدة)
1. Google Cloud Console: أنشئ OAuth Client ID من نوع Web application، وأضف Authorized redirect URI:
   `https://uuiqfirxlazftjyxwfbe.supabase.co/auth/v1/callback`
2. Supabase → Authentication → Providers → Google: فعّله والصق Client ID وClient Secret.
3. Supabase → Authentication → URL Configuration → Redirect URLs: أضف
   `https://majlis-games-seven.vercel.app/auth/callback` (والموقع نفسه).
حتى يُفعّل المزود يبقى زر Google ظاهرًا، وعند الضغط تظهر رسالة هادئة أسفل الزر ويعمل البريد والضيف.
