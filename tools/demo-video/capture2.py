from playwright.sync_api import sync_playwright
import os
os.makedirs("/home/claude/demo-video/stills2", exist_ok=True)
def scroll_to(pg, sel, offset=16):
    pg.evaluate(f"(() => {{ const e=document.querySelector({sel!r}); window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - {offset}); }})()"); pg.wait_for_timeout(300)
def shot(pg, name): pg.screenshot(path=f"/home/claude/demo-video/stills2/{name}.jpg", type="jpeg", quality=92)
def setv(pg, sel, v): pg.evaluate(f"(() => {{ const l=document.querySelector({sel!r}); l.value='{v}'; l.dispatchEvent(new Event('input')); }})()"); pg.wait_for_timeout(250)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 430, "height": 860}, device_scale_factor=2)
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
