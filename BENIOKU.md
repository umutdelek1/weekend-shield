# Weekend Shield — Türkçe kılavuz (Windows PowerShell)

Bu dosya tek başına yeterlidir: kurulum → otomatik kontrol → canlı test → video → teslim.
**İşaretlenebilir görev listesi (Umut + T3, kim ne yapar):** `YAPILACAKLAR.md`
Teslim: **9 Aralık 00:00 (İstanbul)** = 8 Aralık 16:00 ET. Hedef: 21:00'de video hazır, 22:00'de teslim edilmiş.

## 1. Kurulum (10 dk)
```powershell
# Node.js 20+ : https://nodejs.org
cd C:\yol\weekend-shield
npm install
Copy-Item .env.example .env
notepad .env        # RPC_URL = özel mainnet RPC (Helius ücretsiz plan yeterli). DEMO_MODE=1 kalsın.
npm test            # 44 test geçmeli
```
xStock mint adresleri **artık dolu** (`config\xstocks.json`, Solflare'in doğrulanmış token sayfalarından kontrol edildi).

## 2. Otomatik kontrol (5 dk)
**En kolayı (kurulum yok):** Vercel'e yayınladıysanız `https://<adresiniz>/doctor.html` açın, cüzdan adresinizi yapıştırın, **Run** → rapor ekranda, **Copy report** ile kopyalanır. Ayrıntı: `YAPILACAKLAR.md` A bölümü.

**Komut satırından:**
```powershell
npm run doctor -- <SOLFLARE_CÜZDAN_ADRESİNİZ>
```
Kontrol ettikleri: RPC, 6 mint (zincirde var mı, Jupiter fiyatı), Phoenix piyasa adları ve durum değerleri, fiyat/baz farkı, funding (zaman birimi, aralık, işaret), 60 günlük mum verisi ve 8 hafta sonu istatistiği, cüzdandaki xStock'lar, Phoenix teminatı, pozisyon geçmişi API'si ve **10 $'lık hedge işleminin zincir üstü simülasyonu**.
Sonuç `doctor-report.txt` dosyasına yazılır. **FAIL veya WARN varsa dosyanın tamamını Claude'a yapıştırın** — düzeltmeler tek seferde gelir.

Beklenen WARN'lar (sorun değil): cüzdanda xStock yoksa "no supported xStock", Phoenix'e USDC yatırmadıysanız simülasyon "expected without USDC".

## 3. Canlı test (30 dk)
1. Solflare'de ~15 $'lık NVDAx alın (hedge sadece sahip olduğunuz hisse için açılır).
2. phoenix.trade'yi bir kez açıp cüzdanınızla hesap oluşturun. Cüzdanda ~20 USDC olsun; teminatı sayfa kendisi taşır ("Add $N USDC and hedge" ya da "Deposit").
3. Telefonda açmak için tünel:
   ```powershell
   winget install --id Cloudflare.cloudflared
   cloudflared tunnel --url http://localhost:8787
   ```
   Çıkan `https://xxxx.trycloudflare.com` adresini `.env` → `PUBLIC_BASE_URL=` satırına yazın, `npm start`'ı yeniden başlatın. Konsoldaki **Solflare linkini** telefonda açın.
4. Risk kutusunu işaretleyin → **Connect wallet** → NVDAx kartında oran %100, kaldıraç 2x → **Reduce weekend risk** → özeti okuyun → **Sign and open hedge** → Solflare'de onaylayın.
5. "📅 Add a Monday-open reminder" linkine dokunun (takvime eklenir).
6. 2–3 dakika sonra **Close hedge** → onaylayın. "Protection receipts" bölümünde makbuz çıkar → **Open receipt** → linki kopyalayın (teslim formuna eklenecek).
7. Bir şey ters giderse sayfanın altındaki kayıt satırını ve `npm start` konsolunu kopyalayıp Claude'a yapıştırın.

## 4. Video (45 dk) → `VIDEO_SCRIPT.md`
## 5. Teslim (20 dk) → `SUBMISSION.md` (İngilizce metinler hazır, kopyala-yapıştır)

## Saat planı (İstanbul)
| Saat | İş |
|---|---|
| hemen | kurulum + `npm run doctor` |
| +1 saat | doctor raporu temizse canlı test; değilse raporu Claude'a gönder |
| 18:00 | canlı test bitti, makbuz linki elde |
| 19:00–21:00 | video çekimi + kurgu |
| 21:00–22:00 | GitHub'a yükle, formu doldur, teslim et (son dakikaya bırakmayın) |

Uyarı: Yatırım tavsiyesi değildir. Koruma kısmidir (baz farkı, funding, ani fiyat hareketi).

## Neler yapıldı (özet)
- Açığa satış engeli (hedge ≤ cüzdandaki hisse değeri), en fazla 3x kaldıraç ve 2.000 $ tavan, stop-loss yok (bilinçli).
- Hafta sonu boşluğu: Cuma ABD kapanışı → Pazartesi ABD açılışı, yaz saati dahil; son 8 hafta sonu grafiği ve likidasyon sayımı (hafta sonu içi en yüksek fiyata göre).
- Funding: aralık veriden çıkarılıyor, "1.000 $ başına bir hafta sonunda kazanırsınız/ödersiniz" diye sade dille.
- Kapatma tek işlemde: short tamamen kapanır + teminat geri döner, ya da hiçbir şey olmaz.
- Sayfa içinden USDC yatırma/çekme; teminat yetmezse "Add $N USDC and hedge" tek onayda.
- Açık hedge kartında hissenizin yüzde kaçını koruduğu ve likidasyona uzaklık; hisse satıldıysa ya da likidasyona yaklaşıldıysa uyarı. Aynı hisse için hedge üst üste eklenip hisseyi aşamaz.
- Pazartesi takvim hatırlatıcısı (.ics), paylaşılabilir koruma makbuzu (Phoenix'in herkese açık verisinden).
- `npm run doctor`: canlıda doğrulanması gereken her şeyi tek komutla kontrol eder.
