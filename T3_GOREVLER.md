# T3 görev mesajları (kopyala → yapıştır)

Her bölümü **ayrı bir mesaj** olarak T3'e verin. Bir öncekinin sonucu gelmeden sonrakine geçmeyin.
Ortak kural: T3 önce `git pull` yapar, `AGENTS.md`'yi okur ve §4'teki kurallara uyar. Cüzdan seed/özel anahtarı **asla** istenmez, verilmez.

---

## 0 · Başlangıç (bir kez)
```
Repo: https://github.com/umutdelek1/weekend-shield. git pull yap. AGENTS.md ve YAPILACAKLAR.md'yi baştan sona oku.
Sonra bana 5 maddede özetle: ürün ne, şu anki durum, AGENTS.md §4'teki kurallar, §6'daki açık noktalar, bugün teslime kadar sıradaki adımlar.
Hiçbir dosyayı değiştirme. Kod yazma. Sadece özetle ve "hazırım" de.
```

## A · Canlı kontrol
```
Görev: canlı kontrolün sonucunu yorumla.
1) https://weekend-shield.vercel.app/api/doctor?owner=<UMUT_CÜZDAN_ADRESİ> adresini aç (yoksa sample=1 ile çalıştır) ve "report" alanını oku.
2) Her FAIL için: AGENTS.md §6 ve src/ içinde nedenini bul, en küçük düzeltmeyi öner. Bana önce planı göster, onayımı bekle.
3) Onaydan sonra: düzelt → npm test → npx tsc --noEmit -p . → npm run build:vercel → commit + push → ~1 dk bekle → doctor'ı tekrar çalıştır.
Beklenen ve DÜZELTİLMEYECEK WARN'lar: "no supported xStock", "SIMULATED $1 deposit … expected", "GOOGLx / QQQx … Jupiter has no price".
Bitti ölçütü: 0 FAIL. Sonucu tablo olarak raporla.
```

## B · Canlı hedge (Umut telefonda yapar, T3 izler)
```
Görev: ilk gerçek hedge'de bana adım adım eşlik et ve sonuçları doğrula.
Ben telefonda şu linki açacağım: https://solflare.com/ul/v1/browse/https%3A%2F%2Fweekend-shield.vercel.app?ref=https%3A%2F%2Fweekend-shield.vercel.app
Sırayla şunları yapacağım; her adımdan sonra sana ekranda gördüğümü yazacağım:
  a) Connect → NVDAx kartı → oran %100, kaldıraç 2x → Reduce weekend risk
  b) (gerekirse) Add $N USDC and hedge → özet → Sign → onay
  c) "Hedge confirmed" + Solscan linki
  d) 2–3 dk sonra Close hedge → onay → "Protection receipts" → Open receipt
Senin işin:
  - Her adımda beklenen sonucu söyle; farklıysa nedenini src/ içinde bul.
  - Hedge açıldıktan sonra https://weekend-shield.vercel.app/api/positions?owner=<ADRES> çıktısında hedge'in subaccountIndex > 0 (izole) olduğunu doğrula.
  - Kapattıktan sonra aynı adreste: hedge listesi boş mu, availableCollateralUsd hedge marjı kadar arttı mı? (AGENTS.md §6 ilk madde: izole teminatın ana hesaba dönüşü.) Sonucu AGENTS.md §2 tablosuna yaz.
  - Makbuz linkini SUBMISSION.md'deki <RECEIPT_URL> yerine yaz.
  - Kod değişikliği gerekirse önce bana planı göster. Gerekmezse sadece dokümanları güncelle, commit + push.
Asla: benim yerime imza atmaya, anahtar istemeye, gerçek olmayan sonuç yazmaya kalkışma.
```

## C · Gerçek kullanıcı kanıtı
```
Görev: gerçek kullanıcı geri bildirimini topla ve dürüstçe yaz.
1) Bana X/Discord için 2 kısa İngilizce mesaj taslağı yaz (biri xStocks sahiplerine, biri Phoenix kullanıcılarına). Link: https://weekend-shield.vercel.app (cüzdansız önizleme açılır).
2) Ben gelen yanıtları sana yapıştıracağım. Sen bunları izin alındığı varsayımıyla, İSİMSİZ ve kelimesi kelimesine olmadan özetleyip SUBMISSION.md "Traction / validation" bölümüne yaz.
3) Yanıt gelmezse o bölümün placeholder satırlarını SİL. Uydurma alıntı veya sayı yazma. commit + push.
```

## D · Video (taslak hazır: docs/demo.mp4)
```
Görev: docs/demo.mp4 hazır (tools/demo-video/ ile yeniden üretilebilir). Umut bir değişiklik isterse compose.py içindeki sahne metinlerini değiştir ve şu sırayla yeniden üret: node tools/demo-video/replay-server.mjs & → python3 capture.py → python3 compose.py → ffmpeg (VIDEO_SCRIPT.md sonu). Değişiklik istenmezse sadece aşağıdaki 2. ve 3. maddeleri yap.
Eski görev (gerekirse): VIDEO_SCRIPT.md'ye göre çekim listesini hazırla.
1) VIDEO_SCRIPT.md'yi oku. Canlı siteye bakarak (https://weekend-shield.vercel.app, cüzdansız önizleme TSLAx/NVDAx kartları) her sahne için "ekranda tam olarak neye dokunacağım" listesini çıkar.
2) Gerçek veriden 1 güçlü örnek seç (ör. /api/market?symbol=TSLA → lastWeekendGap). Seslendirmede "according to Phoenix perp data" diye geçsin. Rakamı o anki API çıktısından al, uydurma.
3) Toplam ≤ 3 dk. Seslendirme metnini son haliyle VIDEO_SCRIPT.md'ye yaz, commit + push.
Videoyu ben çekip YouTube'a "liste dışı" yükleyeceğim. Linki verince SUBMISSION.md <VIDEO_URL> yerine yaz.
```

## E · Teslim
```
Görev: teslim öncesi son kontrol.
1) git pull. SUBMISSION.md'de hiç "<" ile başlayan placeholder kalmadı mı? Kalan varsa bana sor.
2) SUBMISSION.md'deki her iddiayı doğrula: linkler açılıyor mu, test sayısı (npm test) doğru mu, doctor 0 FAIL mı, makbuz linki çalışıyor mu. Yanlış olanı düzelt ya da sil.
3) README.md başındaki canlı link ve ekran görüntüsü notları doğru mu?
4) commit + push. Bana formda dolduracağım alanları sırasıyla kopyalanabilir blok olarak ver.
Son teslim: 9 Aralık 00:00 İstanbul. Hedef: 21:00'de teslim edilmiş olsun.
```

---

### T3 kod değiştirirse her seferinde
`npm test` → `npx tsc --noEmit -p .` → `npm run build:vercel` → commit + push → ~1 dk sonra **`npm run smoke`** (canlı sitedeki 10 kontrol) ve https://weekend-shield.vercel.app/doctor.html ile kontrol.
