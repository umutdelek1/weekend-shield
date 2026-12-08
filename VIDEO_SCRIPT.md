# Demo videosu — çekim senaryosu (hedef 2:30, en fazla 3:00)

**Araçlar:** Telefon ekran kaydı (iOS: Denetim Merkezi → Ekran Kaydı · Android: Hızlı Ayarlar → Ekran kaydedici) + bilgisayarda OBS ya da Loom.
**Seslendirme:** İngilizce, aşağıdaki metin. Yavaş okuyun; her sahneyi önce sessiz kaydedin, sesi en son ekleyin (CapCut / Clipchamp ücretsiz).
**Link:** telefonda `https://solflare.com/ul/v1/browse/https%3A%2F%2Fweekender-sol.vercel.app?ref=https%3A%2F%2Fweekender-sol.vercel.app` (kurulum gerekmez).
**Kural:** Gerçek olmayan hiçbir şey göstermeyin. Canlı işlem yapamadıysanız 4. sahnede `npm run doctor` simülasyonunu gösterin ve bunu açıkça söyleyin.

| # | Süre | Ekranda | Seslendirme (EN) |
|---|---|---|---|
| 1 | 0:00–0:15 | Solflare'de NVDAx bakiyesi, sonra sayfanın üstündeki geri sayım ("US markets close in …") | "I hold NVIDIA as a token on Solana. The token trades all weekend — the stock doesn't. Friday at 4pm New York, the market closes for 65 hours, and Monday's open can gap." |
| 2 | 0:15–0:40 | Solflare linkiyle sayfayı aç → Connect → NVDAx kartı; "Last 8 weekends" grafiğine yakınlaş | "Weekender opens inside Solflare. It finds my xStocks and shows the risk in numbers: the last eight weekend gaps, the worst drop, and what a hedge would have saved per thousand dollars." |
| 3 | 0:40–1:05 | Kaldıracı 1x→3x kaydır, "liquidated on X of 8 weekends" metni değişsin; funding satırını göster | "It also shows the cost: what funding a short earns or pays over one weekend, and — for the leverage I pick — how many of those weekends would have liquidated the hedge, measured from the weekend high, not just Monday's open." |
| 4 | 1:05–1:40 | Oran %100, 2x → Reduce weekend risk → (teminat azsa "Add $N USDC and hedge") → özet → Sign → Solflare onayı → Solscan linki. *(Canlı yoksa: terminalde `npm run doctor -- <adres>` çıktısındaki "SIMULATED $10 hedge … would succeed" satırı)* | "One tap builds an isolated short on Phoenix's NVIDIA perp — sized to the shares I actually own, capped at 3x, with no stop-loss by design, because a stop would remove the protection exactly when the gap hits. If my Phoenix margin is short, it moves USDC from my wallet in the same approval. I read one paragraph, sign once in Solflare, and the server never touches a key." |
| 5 | 1:40–1:55 | "📅 Add a Monday-open reminder" → telefon takviminde etkinlik | "One more tap puts a reminder in my calendar for Monday's open. No account, no bot." |
| 6 | 1:55–2:20 | Open hedges → Close hedge → onay → Protection receipts → Open receipt (Without hedge / With hedge kutuları) | "Monday: close in one atomic transaction — the short closes and the margin comes back, or nothing happens. Every closed hedge gets a receipt built from Phoenix's public data: without the hedge, with the hedge, fees and funding. Anyone can verify it." |
| 6b | (isteğe bağlı, 10 sn) | https://weekender-sol.vercel.app/doctor.html → Run → "0 FAIL", "SIMULATED $10 hedge … would succeed" | "And it checks itself: this page verifies every Phoenix and Solana assumption against mainnet and simulates the hedge and the close on-chain, without signing anything." |
| 7 | 2:20–2:35 | README'deki "Why Solana" + GitHub sayfası | "xStocks on Solana, Phoenix equity perps that trade through the weekend, and Solflare where holders already are. Weekender turns 'protect my shares this weekend' into one signature." |

**Kontrol listesi:** 1080p dikey ya da yatay tek format · kişisel bakiye tutarlarını gizlemek isterseniz bulanıklaştırın · cüzdan seed/özel bilgileri asla ekranda olmasın · YouTube'a "Liste dışı" yükleyip linki `SUBMISSION.md`'ye yazın.


## Hazır video: `docs/demo.mp4` (2:22, 1080p, altyazılı, İngilizce seslendirmeli; Weekender adı ve yeni tasarım)
Sahneler: başlık → problem (TSLA −%12,2) → Solflare içinde açılış/önizleme → NVDA kartı (funding, boşluk, bilanço) → 8 haftasonu + kaldıraç (23 Kas +%33,7) → geri test (her haftasonu %50 2x: en kötü −69 $ → −34 $) → hedge özeti → TSLA replay → Pazartesi kapatma + makbuz → mainnet kontrolü (0 FAIL) → link.
Veriler: canlı Phoenix, 8 Aralık 2026 13:56 UTC (`tools/demo-video/captured/`). Yeniden üretmek: `tools/demo-video/` içindeki replay-server.mjs (yolları kendi makinene göre düzelt), capture.py, compose.py; sonra her sahne için `ffmpeg -framerate 30 -i frames/sceneNN.jpg -vf "format=yuv420p,loop=-1:1,trim=duration=D,fade=t=in:st=0:d=0.4,fade=t=out:st=D-0.5:d=0.5" -c:v libx264 -crf 18 -preset veryfast` ve concat.
