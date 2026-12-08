import sys, base64
sys.path.insert(0,'/home/claude/tech-video')
from scenes import S
exec(open('/tmp/reshoot.py').read().split('D="/home/claude')[0])
img64=base64.b64encode(open('/home/claude/tech-video/doctor.jpg','rb').read()).decode()
CSS="""body{margin:0;width:1920px;height:1080px;background:#e2dccf;font-family:'IBM Plex Sans';color:#1f2633;box-sizing:border-box;padding:110px 150px;position:relative;overflow:hidden}
body:before{content:'';position:absolute;left:0;top:0;bottom:0;width:18px;background:#9a6a1c}
.k{font:600 30px 'IBM Plex Sans';color:#9a6a1c;text-transform:uppercase;letter-spacing:2px}
h1{font:600 76px/1.08 Fraunces;margin:18px 0 40px;letter-spacing:-1px} h1.big{font-size:120px;margin-top:220px}
.b{font-size:40px;color:#3c4048;line-height:1.4;max-width:1500px}
pre{background:#1f2633;color:#e8e2d4;font:400 30px/1.5 'JetBrains Mono';padding:40px 48px;border-radius:14px;margin:0;white-space:pre}
pre .c{color:#9aa3ad} pre b{color:#f2b35a;font-weight:500} pre s{color:#9fd39a;text-decoration:none} pre n{color:#e9a0f0}
ul{margin:0;padding:0;list-style:none} li{font-size:38px;line-height:1.35;margin:0 0 26px;padding-left:40px;position:relative;color:#2b313c} li:before{content:'';position:absolute;left:0;top:18px;width:16px;height:16px;background:#9a6a1c;border-radius:2px}
.arch{display:flex;align-items:center;gap:22px;margin-top:70px}.box{background:#f6f3ec;border:2px solid #cfc6b4;border-radius:14px;padding:26px 28px;width:330px}.box[hl]{border-color:#9a6a1c;background:#fbf6ea}
.box small{font:600 20px 'IBM Plex Sans';color:#9a6a1c;text-transform:uppercase;letter-spacing:1px}.box b{display:block;font:600 40px Fraunces;margin:6px 0 10px}.box p{margin:0;font-size:24px;color:#545963;line-height:1.35}
.arr{font-size:52px;color:#9a6a1c}.col{display:flex;flex-direction:column;gap:22px}
.two{display:flex;gap:80px;align-items:flex-start}.two img{height:760px;border-radius:28px;border:10px solid #1f2633;margin-top:-40px}
.foot{position:absolute;left:150px;bottom:50px;font-size:24px;color:#545963}"""
def page(s):
    body=f"<div class=k>{s['k']}</div><h1 class='{'big' if s.get('big') else ''}'>{s['t']}</h1>"
    if 'b' in s: body+=f"<div class=b>{s['b']}</div>"
    if 'html' in s: body+=s['html']
    if 'code' in s: body+=f"<pre>{s['code']}</pre>"
    if 'bul' in s:
        ul="<ul>"+"".join(f"<li>{x}</li>" for x in s['bul'])+"</ul>"
        body+= f"<div class=two><div>{ul}</div><img src='data:image/jpeg;base64,{img64}'></div>" if 'img' in s else ul
    body+="<div class=foot>Weekender · technical walkthrough · weekender-sol.vercel.app</div>"
    return f"<html><head><link rel=stylesheet href='https://fonts.googleapis.com/css2?x'><style>{CSS}</style></head><body>{body}</body></html>"
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(viewport={"width":1920,"height":1080})
    ctx.route("https://fonts.googleapis.com/**",lambda r:r.fulfill(body=css,content_type="text/css")); ctx.route("https://fonts.gstatic.com/**",font)
    pg=ctx.new_page()
    for i,s in enumerate(S,1):
        pg.set_content(page(s)); pg.wait_for_timeout(700)
        pg.screenshot(path=f"/home/claude/tech-video/frames/s{i:02d}.jpg",type="jpeg",quality=92)
    b.close()
print("ok")
