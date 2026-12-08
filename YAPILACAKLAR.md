# YAPILACAKLAR — Umut + T3 ortak görev listesi

Son teslim: **9 Aralık 00:00 İstanbul** (= 8 Aralık 16:00 ET). Hedef: **21:00'de teslim edilmiş olsun.**
Etiketler: 👤 = sadece Umut yapabilir (cüzdan, telefon, ses, hesap) · 🤖 = T3 yapabilir · 🤝 = birlikte.
Teknik bağlam ve kurallar: `AGENTS.md`. İşaretlemek için `[ ]` → `[x]`.

---

## A. Kurulum ve canlı kontrol (hemen, ~20 dk)
- [ ] 👤 Node.js 20+ kurulu mu: `node -v`
- [ ] 🤖 `git clone https://github.com/umutdelek1/weekend-shield && cd weekend-shield && npm install && npm test` (44/44 geçmeli)
- [ ] 👤 `.env.example` → `.env` kopyala. `RPC_URL` için ücretsiz bir Helius mainnet RPC adresi al (helius.dev → kayıt → API key → `https://mainnet.helius-rpc.com/?api-key=...`)
- [ ] 👤 Solflare cüzdan adresini kopyala (sadece **adres**; seed/özel anahtar asla kimseyle paylaşılmaz, T3 dahil)
- [ ] 🤖 `npm run doctor -- <CÜZDAN_ADRESİ>` çalıştır
- [ ] 🤝 `doctor-report.txt` içinde FAIL/WARN var mı?
  - Yoksa → B'ye geç.
  - Varsa → T3 `AGENTS.md` §6'ya göre düzeltsin, `npm test` + `npx tsc --noEmit -p .` yeşil kalsın, doctor'ı tekrar çalıştırsın. Takılırsa raporu Claude'a yapıştır.
- Beklenen, sorun olmayan WARN'lar: "no supported xStock" (henüz NVDAx almadıysan), "expected without USDC".

## B. Canlı hedge (~30 dk)
- [ ] 👤 phoenix.trade'i Solflare cüzdanıyla bir kez aç, hesap oluştur (Phoenix'in kullanım şartları ve bölge kuralları geçerli)
- [ ] 👤 Cüzdanda: ~15 $ NVDAx (Solflare → Swap) + ~20 USDC + işlem ücreti için biraz SOL
- [ ] 🤖 `npm start` ve ayrı terminalde `cloudflared tunnel --url http://localhost:8787`. Çıkan https adresini `.env` → `PUBLIC_BASE_URL=` satırına yaz, `npm start`'ı yeniden başlat. Konsoldaki **Solflare linkini** Umut'a ver
- [ ] 👤 Linki telefonda aç → risk kutusu → Connect → NVDAx kartı: oran %100, kaldıraç 2x → Reduce weekend risk → (gerekirse "Add $N USDC and hedge") → özeti oku → Sign → Solflare'de onayla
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
- [ ] 👤 Hackathon sayfasında formu doldur: metinler `SUBMISSION.md`'den, kod linki https://github.com/umutdelek1/weekend-shield
- [ ] 👤 Teslimin onay e-postasını/ekranını kaydet

## F. İsteğe bağlı (vakit kalırsa)
- [ ] 🤖 Vercel'de herkese açık link: `src/server.ts` içindeki `handlers()` Vercel fonksiyonlarına uyarlanabilir (`web/` statik). Jüri kurulum yapmadan açar. Canlı test bittikten sonra yap, demoyu riske atma.
- [ ] 🤖 6–8 slaytlık kısa sunum: problem → çözüm → ekranlar → neden Solana → güvenlik önlemleri → yol haritası
- [ ] 🤖 README'ye gerçek ekran görüntüleri ekle (canlı testten sonra; `docs/*-sample-data.png` örnek veridir)

## Saat planı
| İstanbul | İş |
|---|---|
| 13:45–14:15 | A |
| 14:15–15:00 | B |
| 15:00–17:00 | C (paralel) + B'de çıkan düzeltmeler |
| 17:00–20:00 | D |
| 20:00–21:00 | E |
