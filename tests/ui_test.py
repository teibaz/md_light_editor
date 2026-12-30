# UI testai naršyklėje su Windows dalies pakaitalu. Reikia: pip install playwright; playwright install chromium; cd ui && node build.mjs
import json,threading,http.server,os,sys
from playwright.sync_api import sync_playwright
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); D=R+'/ui/dist'; O=R+'/tests/out/'; os.makedirs(O,exist_ok=True)
csp=[l for l in open(R+'/main.go',encoding='utf-8') if 'csp ' in l][0].split('"')[1]
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a): super().__init__(*a,directory=D)
    def end_headers(s): s.send_header('Content-Security-Policy',csp); super().end_headers()
    def log_message(s,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
U=f'http://127.0.0.1:{srv.server_port}/index.html'
MOCK='''window.LOG=[];window.ANS={confirm:7,ask:6,version:'1.0.0',updateCheck:{version:'1.2.0',newer:true},updateInstall:''};window.chrome=window.chrome||{};window.DOC=%s;
Object.defineProperty(window.chrome,'webview',{value:{postMessage(m){m=JSON.parse(m);LOG.push(m);let r=null;
if(m.op=='ready')r=DOC; else if(m.op=='save'||m.op=='saveAs')r=window.CONFLICT&&!m.force?{conflict:true}:{path:m.op=='save'?DOC.path:'C:\\\\n.md',name:'n.md',eol:m.eol,enc:m.enc};
else if(m.op=='link')r={path:'C:\\\\d\\\\kitas.md'}; else if(m.op=='openPath')r={path:m.path,name:'kitas.md',text:'# Kitas\\n',eol:'\\n',enc:'UTF-8'};
else if(m.op in ANS)r=ANS[m.op]; setTimeout(()=>__reply(m.id,r),5)}}});'''
def doc(t): return json.dumps(dict(path='C:\\d\\demo.md',name='demo.md',text=t,eol='\r\n',enc='UTF-8'))
T=open(R+'/tests/fixture.md',encoding='utf-8').read()
ok=lambda n,c,x='':print(('ok   ' if c else 'FAIL ')+n,x)
with sync_playwright() as p:
    b=p.chromium.launch(); 
    def page(t,cs='light',w=1280,h=860):
        c=b.new_context(viewport=dict(width=w,height=h),color_scheme=cs); g=c.new_page(); errs=[]
        g.on('console',lambda m:errs.append(m.text) if m.type=='error' else None); g.on('pageerror',lambda e:errs.append('PE '+str(e)))
        g.add_init_script(MOCK%doc(t)); g.goto(U); g.wait_for_timeout(500); g.errs=errs; return g
    g=page(T); g.wait_for_timeout(3500)
    q=lambda s:g.evaluate(s)
    ok('asks consent first',q("!note.hidden && LOG.every(m=>!m.op.startsWith('update'))")); g.click('#noteA'); g.wait_for_timeout(200)
    ok('offers update',q("note.innerText").find('1.2.0')>0); g.click('#noteA'); g.wait_for_timeout(300); ok('installs+restarts',q("LOG.slice(-3).map(m=>m.op).join()").endswith('updateInstall,restart'),q("LOG.slice(-3).map(m=>m.op)")); g.evaluate("note.hidden=true")
    ok('mode view default',q("document.body.dataset.mode")=='view')
    ok('mermaid svgs',q("document.querySelectorAll('.mermaid-box svg').length")==4,q("[...document.querySelectorAll('.mermaid-box')].map(e=>e.textContent.slice(0,90))"))
    ok('no xss',q("window.PWN")is None and q("!document.querySelector('#doc [onerror],#doc script,#doc a[href^=javascript]')"))
    for n,s in dict(katex='#doc .katex-display',task='#doc input.task',alert='#doc .alert.t-y',fold='#doc details.alert',cont='#doc .alert.t-r',det='#doc details strong',fn='#doc .footnotes',dl='#doc dt',abbr='#doc abbr',mark='#doc mark',ins='#doc ins',sub='#doc sub',sup='#doc sup',fm='#doc table.fm',toc='#doc .toc a',hl='#doc .hljs-keyword',id='#doc #tekstas').items(): ok(n,q(f"!!document.querySelector({s!r})"))
    ok('README.md/{id}/$5',q("!document.querySelector('#doc a[href*=\"README.md\"]') && document.querySelector('#doc').textContent.includes('/users/{id}') && document.querySelector('#doc').textContent.includes('$5 ir $10')"))
    ok('img',True,q("[...document.querySelectorAll('#doc img')].map(i=>i.getAttribute('src'))"))
    ok('links',True,q("[...document.querySelectorAll('#doc a')].map(i=>i.getAttribute('href')).slice(-8)"))
    print('errs',g.errs)
    g.screenshot(path=O+'1view.png'); g.evaluate("view.scrollTop=1e5"); g.wait_for_timeout(200); g.screenshot(path=O+'1b.png'); g.evaluate("view.scrollTop=1000"); g.wait_for_timeout(200); g.screenshot(path=O+'1c.png')
    # task toggle
    g.keyboard.press('Control+2'); g.wait_for_timeout(300)
    g.evaluate("document.querySelectorAll('#doc input.task')[2].click()"); g.wait_for_timeout(300)
    ok('task toggles source',q("document.querySelector('#nDiff').textContent")=='1' and q("LOG.filter(m=>m.op=='dirty').at(-1).on"))
    svg=q("window.S=document.querySelector('.mermaid-box svg');1")
    g.click('.cm-content'); g.keyboard.press('Control+Home'); 
    for _ in range(4): g.keyboard.press('ArrowDown')
    g.keyboard.press('End'); g.keyboard.type(' NAUJA'); g.wait_for_timeout(300)
    ok('live h1',q("document.querySelector('#doc h1').textContent").endswith('NAUJA'))
    ok('unchanged blocks kept',q("S.isConnected"))
    ok('chg count',q("document.querySelectorAll('.b.chg').length")>=2,q("[...document.querySelectorAll('.b.chg')].map(e=>e.textContent.slice(0,30))"))
    g.keyboard.press('End');g.keyboard.press('Enter');g.keyboard.type('\n```mermaid\ngraph TD\nA-->'); g.wait_for_timeout(500); g.keyboard.type('B\n```\n'); g.wait_for_timeout(900)
    ok('typed mermaid',q("document.querySelectorAll('.mermaid-box:not(.bad) svg').length")==5)
    g.screenshot(path=O+'2split.png')
    g.keyboard.press('Control+s'); g.wait_for_timeout(200)
    ok('saved clears',q("document.querySelectorAll('.b.chg').length")==0 and q("LOG.filter(m=>m.op=='save').length")==1)
    # delete block
    g.keyboard.press('Control+End'); g.keyboard.press('Shift+ArrowUp'); g.keyboard.press('Shift+ArrowUp'); g.keyboard.press('Delete'); g.wait_for_timeout(300)
    ok('gone marker',q("document.querySelectorAll('.gone').length")==1,q("document.querySelector('#nDiff').textContent"))
    # external change while dirty
    g.evaluate("__changed({...DOC,text:'# is isores\\n\\nabc\\n'})"); g.wait_for_timeout(100); ok('conflict note',q("!note.hidden"))
    g.click('#noteA'); g.wait_for_timeout(300); ok('take disk',q("document.querySelector('#doc h1').textContent")=='is isores')
    # close flow
    g.click('.cm-content'); g.keyboard.type('x'); g.evaluate("__close()"); g.wait_for_timeout(200); ok('close->quit',q("LOG.at(-1).op")=='quit')
    print('errs',g.errs)
    # scroll sync
    g=page(T); g.keyboard.press('Control+2'); g.wait_for_timeout(2500)
    g.mouse.move(300,400); g.mouse.wheel(0,1500); g.wait_for_timeout(400); a=q("view.scrollTop"); ok('sync src->view',a>300,a)
    g.mouse.move(1000,400); g.mouse.wheel(0,-600); g.wait_for_timeout(400); ok('sync view->src',True,q("[view.scrollTop,document.querySelector('.cm-scroller').scrollTop]"))
    g.screenshot(path=O+'3sync.png')
    g.keyboard.press('Control+3'); g.wait_for_timeout(200); g.keyboard.press('Control+f'); g.keyboard.type('mark'); g.wait_for_timeout(200); ok('find',True,q("document.getElementById('find').innerText"))
    g.keyboard.press('Escape'); g.evaluate("document.querySelector('.mermaid-box').click()"); g.wait_for_timeout(200); g.screenshot(path=O+'4zoom.png'); g.keyboard.press('Escape')
    g.click('#bMenu'); g.wait_for_timeout(200); g.screenshot(path=O+'5menu.png'); g.keyboard.press('Escape')
    g.evaluate("[...document.querySelectorAll('#doc a')].find(a=>a.textContent=='kitas').click()"); g.wait_for_timeout(300); ok('link opens md',q("document.querySelector('#doc h1').textContent")=='Kitas')
    print('errs',g.errs)
    g=page(T,'dark'); g.keyboard.press('Control+2'); g.wait_for_timeout(3000); g.screenshot(path=O+'6dark.png'); g.keyboard.press('Control+1'); g.wait_for_timeout(200); g.screenshot(path=O+'7src.png')
    g.emulate_media(media='print'); g.pdf(path=O+'p.pdf',print_background=True)
    big='\n\n'.join(f'## Skyrius {i}\n\nTekstas **{i}** ir `kodas` su [nuoroda](x.md).\n\n- a\n- b' for i in range(4000)); g=page(big); g.wait_for_timeout(3000); g.keyboard.press('Control+2'); g.wait_for_timeout(1500); g.click('.cm-content')
    t=q("performance.now()"); g.keyboard.type('a'); q("new Promise(r=>{const f=()=>document.querySelector('.b.chg')?r():setTimeout(f,5);f()})"); print('big %dKB keystroke->preview ms'%(len(big)//1024),round(q("performance.now()")-t))
