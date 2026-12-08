from playwright.sync_api import sync_playwright
F="/tmp/fonts/node_modules/@fontsource"
files={"fr-n":F+"-variable/fraunces/files/fraunces-latin-opsz-normal.woff2","fr-i":F+"-variable/fraunces/files/fraunces-latin-opsz-italic.woff2",
"p4":F+"/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2","p5":F+"/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2","p6":F+"/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2",
"m4":F+"/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2","m5":F+"/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2"}
css="""@font-face{font-family:'Fraunces';font-style:normal;font-weight:100 900;src:url(https://fonts.gstatic.com/fr-n.woff2)}
@font-face{font-family:'Fraunces';font-style:italic;font-weight:100 900;src:url(https://fonts.gstatic.com/fr-i.woff2)}
@font-face{font-family:'IBM Plex Sans';font-weight:400;src:url(https://fonts.gstatic.com/p4.woff2)}
@font-face{font-family:'IBM Plex Sans';font-weight:500;src:url(https://fonts.gstatic.com/p5.woff2)}
@font-face{font-family:'IBM Plex Sans';font-weight:600;src:url(https://fonts.gstatic.com/p6.woff2)}
@font-face{font-family:'JetBrains Mono';font-weight:400;src:url(https://fonts.gstatic.com/m4.woff2)}
@font-face{font-family:'JetBrains Mono';font-weight:500;src:url(https://fonts.gstatic.com/m5.woff2)}"""
def font(route):
    k=route.request.url.rsplit("/",1)[1].split(".")[0]
    route.fulfill(body=open(files[k],"rb").read(),content_type="font/woff2",headers={"access-control-allow-origin":"*"})
import os
os.makedirs("/home/claude/demo-video/stills2", exist_ok=True)
def scroll_to(pg, sel, offset=16):
    pg.evaluate(f"(() => {{ const e=document.querySelector({sel!r}); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - {offset}); }})()"); pg.wait_for_timeout(300)
def shot(pg, name): pg.screenshot(path=f"/home/claude/demo-video/stills2/{name}.jpg", type="jpeg", quality=92)
def setv(pg, sel, v): pg.evaluate(f"(() => {{ const l=document.querySelector({sel!r}); l.value='{v}'; l.dispatchEvent(new Event('input')); }})()"); pg.wait_for_timeout(250)
with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 430, "height": 860}, device_scale_factor=2); ctx.route("https://fonts.googleapis.com/**",lambda r:r.fulfill(body=css,content_type="text/css")); ctx.route("https://fonts.gstatic.com/**",font); pg = ctx.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://localhost:8833/"); pg.wait_for_timeout(3000)
    shot(pg, "top")
    pg.evaluate("(() => { const e=document.querySelector('#holdings .card h2, #holdings .card h3') || document.querySelector('#holdings .card'); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 80); })()"); pg.wait_for_timeout(300); shot(pg, "card")
    setv(pg, "#holdings .lev", 3); scroll_to(pg, "#holdings .stats", 150); shot(pg, "chart3x")
    setv(pg, "#holdings .lev", 2); scroll_to(pg, "#holdings .ticket", 10); shot(pg, "ticket")
    pg.click("#holdings .quoteBtn"); pg.wait_for_timeout(600); scroll_to(pg, "#holdings .quote", 200); shot(pg, "quote")
    pg.evaluate("(() => { const h=[...document.querySelectorAll('h2,h3')].find(x=>/gaps the most/i.test(x.textContent)); window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 80); })()"); pg.wait_for_timeout(300); shot(pg, "compare")
    pg.evaluate("window.scrollTo(0,0)"); pg.click("#preview .chip[data-sym=TSLA]"); pg.wait_for_timeout(1800)
    setv(pg, "#holdings .ratio", 100); pg.click("#holdings .replayBtn"); pg.wait_for_timeout(800)
    scroll_to(pg, "#holdings .replay", 520); shot(pg, "tsla_replay")
    pg.goto("http://localhost:8833/doctor.html"); pg.wait_for_timeout(1000); pg.click("#run"); pg.wait_for_timeout(1300)
    pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); pg.wait_for_timeout(300); shot(pg, "doctor")
    print("errors", errs); b.close()
