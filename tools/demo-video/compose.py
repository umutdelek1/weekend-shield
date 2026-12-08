from PIL import Image, ImageDraw, ImageFont, ImageFilter
import textwrap, sys
W,H=1920,1080
BG=(226,220,207); ACC=(154,106,28); FG=(31,38,51); MUT=(84,89,99); BODY=(60,64,72)
F=lambda sz,b=False: ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf" if b else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",sz)
FK=lambda sz: ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",sz)
FOOT="Live Phoenix data captured Dec 8 2026 (UTC)  ·  weekender-sol.vercel.app"

def wrap(d, text, font, width):
    out=[]
    for para in text.split("\n"):
        words=para.split(); line=""
        for w in words:
            t=(line+" "+w).strip()
            if d.textlength(t,font=font)<=width: line=t
            else: out.append(line); line=w
        out.append(line)
    return out

def phone_scene(still, kicker, title, body, out):
    im=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(im)
    ph=Image.open(still).convert("RGB")  # 860x1720
    ph=ph.resize((470,940), Image.LANCZOS)
    x,y=170,60
    frame=Image.new("RGB",(470+28,940+28),(31,38,51))
    mask=Image.new("L",frame.size,0); ImageDraw.Draw(mask).rounded_rectangle([0,0,frame.size[0]-1,frame.size[1]-1],44,fill=255)
    im.paste(frame,(x-14,y-14),mask)
    m2=Image.new("L",ph.size,0); ImageDraw.Draw(m2).rounded_rectangle([0,0,ph.size[0]-1,ph.size[1]-1],32,fill=255)
    im.paste(ph,(x,y),m2)
    tx=800; tw=1000
    d.text((tx,170),kicker.upper(),font=FK(28),fill=ACC)
    yy=225
    for ln in wrap(d,title,F(62,True),tw): d.text((tx,yy),ln,font=F(62,True),fill=FG); yy+=78
    yy+=24
    for ln in wrap(d,body,F(36),tw):
        d.text((tx,yy),ln,font=F(36),fill=BODY); yy+=52
    d.text((tx,H-80),FOOT,font=F(22),fill=MUT)
    im.save(out,quality=95)

def text_scene(kicker, title, body, out, big=False):
    im=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(im)
    d.rectangle([0,0,22,H],fill=ACC)
    tx=160; tw=1600
    d.text((tx,230),kicker.upper(),font=FK(30),fill=ACC)
    yy=290
    for ln in wrap(d,title,F(84 if big else 70,True),tw): d.text((tx,yy),ln,font=F(84 if big else 70,True),fill=FG); yy+=(100 if big else 88)
    yy+=30
    for ln in wrap(d,body,F(40),tw): d.text((tx,yy),ln,font=F(40),fill=BODY); yy+=58
    im.save(out,quality=95)

S=[
 ("text","Weekender","Weekend & earnings-gap protection for xStocks holders","One tap in Solflare opens a small, low-leverage short on the matching Phoenix equity perp. You sign everything.",True),
 ("text","The problem","xStocks trade 24/7. The shares behind them don't.","US markets close Friday 4:00 pm and reopen Monday 9:30 am ET. News lands in between, and the price jumps once, at the reopen.\nLast weekend Phoenix's TSLA perp reopened −12.2% below Friday's close.",False),
 ("phone","stills2/top.jpg","Opens inside Solflare","Last weekend's real gaps, first","A countdown to the US weekend close, holiday-aware. Your xStocks are read from your wallet. No wallet? Explore six xStocks with live Phoenix data, or paste any address to check its weekend risk."),
 ("phone","stills2/compare.jpg","Which xStock gaps the most?","Six xStocks, eight weekends","Average move, worst drop, worst jump, the funding a short earned and a suggested leverage for each, from Phoenix perp data. NVDA: a +33.7% weekend, so the suggestion is 1.5x."),
 ("phone","stills2/card.jpg","The risk and the cost","Right now, protection pays you","Phoenix funding is positive, so the short side earns it: about $1.18 per $1,000 per weekend for NVDA (last 30 days; it can change). Last weekend −6.94%. Next earnings: Feb 24, after the close."),
 ("phone","stills2/chart3x.jpg","8 weekends of Phoenix history","Leverage chosen with real gaps","Nov 23: the NVDA perp reopened +33.7%. A 3x short would have been liquidated; 2x survived all 8 weekends. Leverage is capped at 3x."),
 ("phone","stills2/ticket.jpg","Backtest","If you had hedged every weekend","50% of $1,000 NVDAx at 2x: the worst weekend goes from −$69 to −$34 and weekend swings are halved. The hedge earned $3.73 in funding against $2.80 in fees. It also gives up half of the gains in up weeks."),
 ("phone","stills2/quote.jpg","One paragraph, one signature","See the exact hedge before signing","Size, isolated margin, liquidation distance, weekend funding and worst fill. No stop-loss by design. The server builds an unsigned transaction; only your wallet can sign it."),
 ("phone","stills2/tsla_replay.jpg","Last weekend, replayed","TSLA: −12.2% from Friday close to Monday open","$1,000 of TSLAx lost $122. With a 100% hedge the loss was about $0, before basis, funding and fees."),
 ("text","Monday","Close in one tap. Keep the receipt.","A calendar nudge after the US open. The close is atomic: the short is fully closed and the margin swept back, or nothing happens. Every closed hedge gets a shareable receipt built only from Phoenix's public position history.",False),
 ("phone","stills2/doctor.jpg","Verified on mainnet","0 failures against Solana mainnet","A built-in check runs against real Phoenix accounts: the hedge, the close and the isolated margin sweep all simulate as 'would succeed'. Nothing is signed or sent."),
 ("text","Try it","weekender-sol.vercel.app","Code: github.com/umutdelek1/weekend-shield\nBuilt on Phoenix Perpetuals · Solflare · xStocks (Token-2022) · Solana\nNot investment advice. Protection is partial.",True),
]
if __name__=="__main__":
    only=set(sys.argv[1:])
    for i,s in enumerate(S,1):
        if only and str(i) not in only: continue
        out=f"frames/scene{i:02d}.jpg"
        if s[0]=="text": text_scene(s[1],s[2],s[3],out,s[4])
        else: phone_scene(s[1],s[2],s[3],s[4],out)
    print("ok")
