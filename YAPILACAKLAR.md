# YAPILACAKLAR — Umut + T3 ortak görev listesi

Son teslim: **9 Aralık 00:00 İstanbul** (= 8 Aralık 16:00 ET). Hedef: **21:00'de teslim edilmiş olsun.**
Etiketler: 👤 = sadece Umut yapabilir (cüzdan, telefon, ses, hesap) · 🤖 = T3 yapabilir · 🤝 = birlikte.
Teknik bağlam ve kurallar: `AGENTS.md`. **T3'e verilecek hazır mesajlar: `T3_GOREVLER.md`.** **T3: başlamadan `git pull`** (Claude 8 Aralık öğleden sonra da `main`e push etti). İşaretlemek için `[ ]` → `[x]`.

---

## 8 Aralık akşam — Claude'un eklediği/düzelttiği (canlıda, 78 test)
- Cüzdan bağlama canlıda bozuktu (publicnode "Request blocked") → düzeltildi, yedek RPC'ye geçiyor.
- Yeni: cüzdan hafta sonu risk kartı · `/?wallet=ADRES` ile herhangi bir cüzdanı salt okunur inceleme (paylaşılabilir link) · önerilen kaldıraç (tek dokunuş) · "Which xStock gaps the most?" tablosu.
- NYSE tatil/erken kapanış takvimi (Noel: 24 Ara Perşembe 13:00 ET kapanış, 28 Ara Pazartesi açılış → ~92 saat) · bilanço uyarısı ve hatırlatıcılar takvime uyuyor.
- "Close hedge" artık dokunulan hedge'i kapatıyor · kısmi dolum özette açıkça yazıyor.
- Teslimden hemen önce siteyi bir kez aç: karşılaştırma tablosu önbelleğe girer (soğukta ~13 sn).

## A. Canlı kontrol (~5 dk) — KURULUM YOK
Canlı uygulama: **https://weekend-shield.vercel.app** (Vercel'de yayında, `main`'e her push otomatik yayınlanır).
Claude mainnet'te doğruladı: piyasa verileri, funding, mum verileri ve gerçek bir Phoenix hesabıyla **hedge açma ve kapatma simülasyonları "would succeed"**. Ayrıntı: `AGENTS.md` §2.
- [ ] 👤 https://weekend-shield.vercel.app/doctor.html aç → kendi Solflare **adresini** yapıştır (seed/özel anahtar asla) → **Run**
- [ ] 🤝 Sonuç:
  - 0 FAIL → B'ye geç. Beklenen WARN'lar: "no supported xStock" (henüz NVDAx yoksa), "SIMULATED $1 deposit … expected" (cüzdanda USDC yoksa), "GOOGLx / QQQx Jupiter price" (uygulama bu durumda perp fiyatını kullanır).
  - FAIL var → **Copy report** → T3'e ya da Claude'a ver. T3: düzelt → `npm test` + `npx tsc --noEmit -p .` + **`npm run build:vercel`** → commit + push → ~1 dk sonra yayında → doctor'ı tekrar çalıştır.

## B. Canlı hedge (~30 dk)
- [ ] 👤 phoenix.trade'i Solflare cüzdanıyla bir kez aç, hesap oluştur (Phoenix'in kullanım şartları ve bölge kuralları geçerli)
- [ ] 👤 Cüzdanda: ~15 $ NVDAx (Solflare → Swap) + ~20 USDC + işlem ücreti için biraz SOL
- [ ] 👤 Telefonda şu linki aç (Solflare uygulama içi tarayıcısında açılır):
  `https://solflare.com/ul/v1/browse/https%3A%2F%2Fweekend-shield.vercel.app?ref=https%3A%2F%2Fweekend-shield.vercel.app` → risk kutusu → Connect → NVDAx kartı: oran %100, kaldıraç 2x → Reduce weekend risk → (gerekirse "Add $N USDC and hedge") → özeti oku → Sign → Solflare'de onayla
- [ ] 👤 Solscan linkinin açıldığını gör. "📅 Add a Monday-open reminder" linkine dokun
- [ ] 👤 2–3 dk sonra Close hedge → onayla → "Protection receipts" → **Open receipt** → linki kopyala
- [ ] 🤖 Makbuz linkini `SUBMISSION.md` → `<RECEIPT_URL>` yerine yaz
- Hata çıkarsa: sayfanın altındaki kayıt satırı + `npm start` konsol çıktısı → T3 (ya da Claude).
- Phoenix işlem yapmana izin vermezse: VPN ile aşma. B'yi atla. Videoda doctor'ın "SIMULATED … would succeed" satırını **"simülasyon"** diyerek göster.

## C. Gerçek kullanıcı kanıtı (paralel, 30–60 dk)
- [ ] 👤 3–5 xStock sahibine sayfayı ya da ekran görüntüsünü göster (Solflare / xStocks / Phoenix Discord'ları, X)
  - Hazır mesajlar (kopyala-yapıştır, İngilizce):
    - **xStocks sahiplerine (X / Discord):** "Holding NVDAx/TSLAx on Solana? The token trades all weekend, the stock doesn't. I built Weekend Shield: paste your wallet and see what the last 8 weekend gaps would have cost you, then hedge it with one Phoenix perp short signed in Solflare. Read-only check: https://weekend-shield.vercel.app/?wallet=<YOUR_ADDRESS> — would you use this before earnings or the Christmas long weekend? What would stop you?"
    - **Phoenix kullanıcılarına:** "Built on Phoenix equity perps: Weekend Shield sizes an isolated short against the xStocks you actually hold (no naked shorts, ≤3x, no stop by design), suggests the leverage that survived the last 8 weekends, and gives a receipt from Phoenix's position history. Christmas is a ~92h gap (US close Thu Dec 24 1pm ET → Mon Dec 28). Feedback welcome: https://weekend-shield.vercel.app"
  - Yanıtları (izin alarak) Claude'a yapıştır; isimsiz, kelimesi kelimesine olmadan `SUBMISSION.md`'ye yazılır.
- [ ] 🤖 Gelen **gerçek** yanıtları (izin alarak, isim olmadan) `SUBMISSION.md` → "Traction / validation" altına yaz. Yanıt gelmezse o bölümü sil: uydurma alıntı yok.

## D. Video (~15 dk) — HAZIR: `docs/demo.mp4`
Claude 81 saniyelik bir demo hazırladı (yeni tasarım + geri test sahnesiyle) (1080p, İngilizce altyazılı, sessiz). Sitenin gerçek arayüzü, 8 Aralık 13:56 UTC'de alınmış canlı Phoenix verileriyle çekildi. Mainnet kontrol raporu da içinde.
- [ ] 👤 `docs/demo.mp4`'ü izle. Beğenmezsen T3'e değiştirtilebilir (`tools/demo-video/`, `compose.py` metinleri).
- [ ] 👤 (İsteğe bağlı ama güçlü) Canlı hedge yaptıysan telefonda 15–20 sn ekran kaydı: imza → "Hedge confirmed" → Close → makbuz. 6. sahneden sonra ekle (CapCut/Clipchamp) ya da videonun sonuna koy.
- [ ] 👤 (İsteğe bağlı) `VIDEO_SCRIPT.md`'deki metinle İngilizce seslendirme ekle.
- [ ] 👤 YouTube'a "Liste dışı" yükle → linki T3'e ver
- [ ] 🤖 Linki `SUBMISSION.md` → `<VIDEO_URL>` yerine yaz, commit + push

## E. Teslim (~20 dk, en geç 21:00)
- [ ] 🤖 `SUBMISSION.md`'de `<…>` kalmadığını kontrol et; her cümle doğru mu bak
- [ ] 🤖 Son değişiklikleri commit + push et (`.env` ve `doctor-report.txt` gitmesin)
- [ ] 👤 Hackathon sayfasında formu doldur: metinler `SUBMISSION.md`'den, kod https://github.com/umutdelek1/weekend-shield, canlı link https://weekend-shield.vercel.app
- [ ] 👤 Teslimin onay e-postasını/ekranını kaydet

## F. İsteğe bağlı (vakit kalırsa)
- [ ] 🤖 6–8 slaytlık kısa sunum: problem → çözüm → ekranlar → neden Solana → güvenlik önlemleri → yol haritası
- [ ] 🤖 İlk gerçek kapatmadan sonra serbest teminatın arttığına bak (simülasyonla zaten doğrulandı, `AGENTS.md` §6)
- [ ] 🤖 README'ye gerçek ekran görüntüleri ekle (canlı testten sonra; `docs/*-sample-data.png` örnek veridir)

## Saat planı
| İstanbul | İş |
|---|---|
| hemen | A |
| 14:00–15:00 | B |
| 15:00–17:00 | C (paralel) + B'de çıkan düzeltmeler |
| 17:00–20:00 | D |
| 20:00–21:00 | E |
