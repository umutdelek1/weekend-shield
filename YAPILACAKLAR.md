# YAPILACAKLAR — Umut + T3 ortak görev listesi

Son teslim: **9 Aralık 00:00 İstanbul** (= 8 Aralık 16:00 ET). Hedef: **21:00'de teslim edilmiş olsun.**
Etiketler: 👤 = sadece Umut yapabilir (cüzdan, telefon, ses, hesap) · 🤖 = T3 yapabilir · 🤝 = birlikte.
Teknik bağlam ve kurallar: `AGENTS.md`. İşaretlemek için `[ ]` → `[x]`.

---

## A. Yayına alma ve canlı kontrol (hemen, ~10 dk) — KURULUM YOK
- [ ] 👤 Vercel'e yayınla (tek sefer, ~1 dk): https://vercel.com/new → **Import** `umutdelek1/weekend-shield` → hiçbir ayarı değiştirme (hepsi `vercel.json`'da) → **Deploy**. Çıkan adresi (ör. `https://weekend-shield.vercel.app`) buraya yaz: `CANLI_URL = ……………`
  - (Ya da Claude'a "Vercel'e sen yayınla" de; onayınla o yapar.)
  - Bundan sonra `main`'e her push otomatik yayınlanır.
  - Link açılınca Vercel girişi istiyorsa: Project → Settings → Deployment Protection → Vercel Authentication **kapalı** (jüri de açabilmeli).
- [ ] 👤 Telefonda/bilgisayarda `CANLI_URL/doctor.html` aç → Solflare **adresini** yapıştır (seed/özel anahtar asla) → **Run**
- [ ] 🤝 Sonuç:
  - "All checks passed" ya da sadece beklenen WARN'lar → B'ye geç.
  - FAIL var → **Copy report** → T3'e ya da Claude'a ver. T3 `AGENTS.md` §6'ya göre düzeltir → `npm test` + `npx tsc --noEmit -p .` + **`npm run build:vercel`** → commit + push → Vercel otomatik yayınlar → doctor'ı tekrar çalıştır.
- Beklenen, sorun olmayan WARN'lar: "no supported xStock" (henüz NVDAx yoksa), "expected without USDC".
- Yerel alternatif (Vercel olmadan): `npm install && npm run doctor -- <ADRES>` ve B'de tünel adımı.

## B. Canlı hedge (~30 dk)
- [ ] 👤 phoenix.trade'i Solflare cüzdanıyla bir kez aç, hesap oluştur (Phoenix'in kullanım şartları ve bölge kuralları geçerli)
- [ ] 👤 Cüzdanda: ~15 $ NVDAx (Solflare → Swap) + ~20 USDC + işlem ücreti için biraz SOL
- [ ] 🤖 Solflare linkini oluştur: `https://solflare.com/ul/v1/browse/<CANLI_URL'nin encodeURIComponent hali>?ref=<aynısı>` ve Umut'a ver (Vercel yoksa: `npm start` + `cloudflared tunnel --url http://localhost:8787`, konsoldaki link)
- [ ] 👤 Linki telefonda aç (Solflare uygulama içi tarayıcısında açılır) → risk kutusu → Connect → NVDAx kartı: oran %100, kaldıraç 2x → Reduce weekend risk → (gerekirse "Add $N USDC and hedge") → özeti oku → Sign → Solflare'de onayla
- [ ] 👤 Solscan linkinin açıldığını gör. "📅 Add a Monday-open reminder" linkine dokun
- [ ] 👤 2–3 dk sonra Close hedge → onayla → "Protection receipts" → **Open receipt** → linki kopyala
- [ ] 🤖 Makbuz linkini `SUBMISSION.md` → `<RECEIPT_URL>` yerine yaz
- Hata çıkarsa: sayfanın altındaki kayıt satırı + `npm start` konsol çıktısı → T3 (ya da Claude).
- Phoenix işlem yapmana izin vermezse: VPN ile aşma. B'yi atla. Videoda doctor'ın "SIMULATED … would succeed" satırını **"simülasyon"** diyerek göster.

## C. Gerçek kullanıcı kanıtı (paralel, 30–60 dk)
- [ ] 👤 3–5 xStock sahibine sayfayı ya da ekran görüntüsünü göster (Solflare / xStocks / Phoenix Discord'ları, X)
  - Örnek mesaj: "I built a one-tap weekend hedge for xStocks holders (Phoenix perp, signed in Solflare). Would you use it before earnings? What would stop you?"
- [ ] 🤖 Gelen **gerçek** yanıtları (izin alarak, isim olmadan) `SUBMISSION.md` → "Traction / validation" altına yaz. Yanıt gelmezse o bölümü sil: uydurma alıntı yok.

## D. Video (~45 dk) — `VIDEO_SCRIPT.md`
- [ ] 👤 Telefon ekran kaydı: sahne 1–6 (bakiye, geri sayım, 8 hafta sonu grafiği, hedge + imza, takvim, kapatma + makbuz)
- [ ] 👤 İngilizce seslendirme (metin hazır) ya da altyazı
- [ ] 🤝 Kurgu (CapCut/Clipchamp), ≤ 3 dk. YouTube'a "Liste dışı" yükle
- [ ] 🤖 Video linkini `SUBMISSION.md` → `<VIDEO_URL>` yerine yaz
- Kural: bakiyeler bulanıklaştırılabilir; seed/özel bilgi asla görünmez; örnek veri gerçekmiş gibi gösterilmez.

## E. Teslim (~20 dk, en geç 21:00)
- [ ] 🤖 `SUBMISSION.md`'de `<…>` kalmadığını kontrol et; her cümle doğru mu bak
- [ ] 🤖 Son değişiklikleri commit + push et (`.env` ve `doctor-report.txt` gitmesin)
- [ ] 🤖 `SUBMISSION.md` → `<LIVE_URL>` yerine `CANLI_URL` yaz
- [ ] 👤 Hackathon sayfasında formu doldur: metinler `SUBMISSION.md`'den, kod linki https://github.com/umutdelek1/weekend-shield, canlı link `CANLI_URL`
- [ ] 👤 Teslimin onay e-postasını/ekranını kaydet

## F. İsteğe bağlı (vakit kalırsa)
- [ ] 🤖 6–8 slaytlık kısa sunum: problem → çözüm → ekranlar → neden Solana → güvenlik önlemleri → yol haritası
- [ ] 🤖 README'ye gerçek ekran görüntüleri ekle (canlı testten sonra; `docs/*-sample-data.png` örnek veridir)

## Saat planı
| İstanbul | İş |
|---|---|
| 13:45–14:00 | A |
| 14:00–15:00 | B |
| 15:00–17:00 | C (paralel) + B'de çıkan düzeltmeler |
| 17:00–20:00 | D |
| 20:00–21:00 | E |
