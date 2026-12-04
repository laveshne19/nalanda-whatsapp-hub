'use strict';

// The team inbox as a small installable web app (PWA). Plain HTML, CSS and JS, no outside libraries.
// Client code avoids backticks so it can live inside this template string.

const INDEX = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b6b50">
<link rel="manifest" href="/app/manifest.webmanifest">
<link rel="icon" href="/app/icon-192.png">
<link rel="apple-touch-icon" href="/app/icon-192.png">
<title>Nalanda Inbox</title>
<style>
:root{--g:#0b6b50;--bg:#f2f4f3;--card:#fff;--ink:#14201b;--mut:#66756e;--line:#dfe5e2;--me:#d9f5e5;--them:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#0e1512;--card:#17201c;--ink:#e8f0ec;--mut:#93a39b;--line:#26332d;--me:#0f4a38;--them:#1b2722}}
*{box-sizing:border-box}html,body{margin:0;height:100%}body{font:16px/1.4 system-ui,sans-serif;background:var(--bg);color:var(--ink);display:flex;flex-direction:column}
header{background:var(--g);color:#fff;padding:calc(10px + env(safe-area-inset-top)) 14px 0;position:sticky;top:0;z-index:5}
header h1{font-size:18px;margin:0 0 8px;display:flex;align-items:center;gap:8px}
.tabs{display:flex;gap:4px}.tab{flex:1;text-align:center;padding:9px 4px;border-radius:10px 10px 0 0;color:#cfeee0;font-weight:600;font-size:14px;border:0;background:transparent}
.tab.on{background:var(--bg);color:var(--g)}
.badge{background:#e53935;color:#fff;border-radius:10px;font-size:11px;padding:1px 6px;margin-left:4px}
main{flex:1;overflow:auto;-webkit-overflow-scrolling:touch}
.row{display:flex;gap:12px;align-items:center;padding:12px 14px;border-bottom:1px solid var(--line);background:var(--card)}
.av{width:42px;height:42px;border-radius:50%;background:var(--g);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;flex:none}
.nm{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sub{color:var(--mut);font-size:13px}
.grow{flex:1;min-width:0}.time{color:var(--mut);font-size:12px;text-align:right}.dot{background:#25d366;color:#04281a;border-radius:10px;font-size:12px;font-weight:700;padding:1px 7px;display:inline-block;margin-top:4px}
#thread{display:none;flex-direction:column;height:100%}
#msgs{flex:1;overflow:auto;padding:12px 10px;display:flex;flex-direction:column;gap:6px}
.b{max-width:82%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word;box-shadow:0 1px 1px rgba(0,0,0,.08)}
.b.me{align-self:flex-end;background:var(--me)}.b.them{align-self:flex-start;background:var(--them)}.b .t{display:block;color:var(--mut);font-size:11px;text-align:right;margin-top:2px}
.b img{max-width:100%;border-radius:8px;display:block}
.top{display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--card);border-bottom:1px solid var(--line)}
.top button{border:0;background:transparent;font-size:22px;color:var(--ink)}
.chips{display:flex;gap:6px;overflow:auto;padding:6px 8px;background:var(--bg)}
.chip{white-space:nowrap;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:6px 10px;border-radius:16px;font-size:13px}
.send{display:flex;gap:8px;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:var(--card);border-top:1px solid var(--line)}
.send textarea{flex:1;resize:none;border:1px solid var(--line);border-radius:20px;padding:10px 14px;font:inherit;background:var(--bg);color:var(--ink);max-height:120px}
.send button{border:0;background:var(--g);color:#fff;border-radius:50%;width:44px;height:44px;font-size:20px;flex:none}
#login{display:none;padding:40px 24px;text-align:center}
#login input{width:100%;max-width:320px;padding:12px;border:1px solid var(--line);border-radius:10px;font-size:18px;text-align:center;background:var(--card);color:var(--ink)}
#login button{margin-top:14px;padding:12px 28px;border:0;border-radius:10px;background:var(--g);color:#fff;font-size:16px;font-weight:600}
.empty{padding:40px;text-align:center;color:var(--mut)}
#install{display:none;margin:10px 14px;padding:10px;border-radius:10px;background:var(--card);border:1px dashed var(--g);text-align:center}
</style></head><body>
<div id="login"><h2>Nalanda Inbox</h2><p class="sub">Enter your team code</p><input id="code" type="password" inputmode="text" autocomplete="current-password"><br><button id="go">Open</button><p id="err" class="sub" style="color:#e53935"></p></div>
<div id="app" style="display:none;flex:1;flex-direction:column;min-height:0">
<header><h1>Nalanda Inbox</h1><div class="tabs" id="tabs"></div></header>
<main id="list"></main>
<section id="thread"><div class="top"><button id="back">&#8592;</button><div class="grow"><div class="nm" id="tname"></div><div class="sub" id="tline"></div></div></div>
<div id="msgs"></div><div class="chips" id="chips"></div>
<div class="send"><textarea id="txt" rows="1" placeholder="Type your reply"></textarea><button id="snd" aria-label="Send">&#10148;</button></div></section>
</div>
<script>
var LINES=[["gifting","Gifting"],["main","Main"],["pay","Payments"]];
var QUICK=["Sure sir, please share the product name, quantity and your budget.","Okay sir, our team will call you shortly. Our calling time is 11 AM to 7 PM, Monday to Saturday.","Thank you sir, I am checking and will update you soon.","Please share your city and the date by which you need it."];
var line="gifting",chat=null,timer=null,lastSig="";
function $(i){return document.getElementById(i)}
function api(p,o){o=o||{};o.credentials="same-origin";return fetch("/app/api/"+p,o).then(function(r){if(r.status===401){showLogin();throw new Error("auth")}return r.json()})}
function showLogin(){$("login").style.display="block";$("app").style.display="none"}
function showApp(){$("login").style.display="none";$("app").style.display="flex";tabs();loadList();clearInterval(timer);timer=setInterval(tick,8000)}
function tabs(){var h="";LINES.forEach(function(l){h+='<button class="tab'+(l[0]===line?" on":"")+'" data-l="'+l[0]+'">'+l[1]+'<span class="badge" id="bd-'+l[0]+'" style="display:none"></span></button>'});$("tabs").innerHTML=h;Array.prototype.forEach.call(document.querySelectorAll(".tab"),function(b){b.onclick=function(){line=b.getAttribute("data-l");chat=null;tabs();loadList()}})}
function ago(ts){if(!ts)return"";var d=new Date(ts>1e12?ts:ts*1000),n=new Date();var same=d.toDateString()===n.toDateString();return same?d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):d.toLocaleDateString([],{day:"numeric",month:"short"})}
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
function loadList(){api("chats?line="+line).then(function(d){var c=d.chats||[];var unread=c.reduce(function(a,x){return a+(x.unread||0)},0);var bd=$("bd-"+line);if(bd){bd.style.display=unread?"inline":"none";bd.textContent=unread}
 if(!c.length){$("list").innerHTML='<div class="empty">No chats yet</div>';return}
 var h="";c.forEach(function(x){h+='<div class="row" data-id="'+esc(x.id)+'" data-n="'+esc(x.name)+'"><div class="av">'+esc((x.name||"?").replace(/[^A-Za-z0-9]/g,"").charAt(0).toUpperCase()||"#")+'</div><div class="grow"><div class="nm">'+esc(x.name)+'</div><div class="sub">'+esc(x.id.indexOf("@g.us")>0?"Group":"")+'</div></div><div><div class="time">'+ago(x.ts)+'</div>'+(x.unread?'<span class="dot">'+x.unread+'</span>':"")+'</div></div>'});
 $("list").innerHTML=h;Array.prototype.forEach.call(document.querySelectorAll(".row"),function(r){r.onclick=function(){openChat(r.getAttribute("data-id"),r.getAttribute("data-n"))}})}).catch(function(){})}
function openChat(id,name){chat=id;$("tname").textContent=name;$("tline").textContent=LINES.filter(function(l){return l[0]===line})[0][1]+" number";$("list").style.display="none";$("thread").style.display="flex";document.querySelector("header").style.display="none";lastSig="";var h="";QUICK.forEach(function(q,i){h+='<button class="chip" data-i="'+i+'">'+esc(q.length>34?q.slice(0,34)+"...":q)+'</button>'});$("chips").innerHTML=h;Array.prototype.forEach.call(document.querySelectorAll(".chip"),function(b){b.onclick=function(){$("txt").value=QUICK[+b.getAttribute("data-i")];$("txt").focus()}});loadMsgs(true)}
function loadMsgs(scroll){if(!chat)return;api("messages?line="+line+"&chat="+encodeURIComponent(chat)).then(function(d){var m=d.messages||[];var sig=m.length+":"+(m.length?m[m.length-1].id:"");if(sig===lastSig)return;lastSig=sig;var h="";m.forEach(function(x){var body=x.body?esc(x.body):"";var media="";if(x.type==="image"||x.type==="sticker"){media='<img loading="lazy" src="/app/api/media?line='+line+'&chat='+encodeURIComponent(chat)+'&id='+encodeURIComponent(x.id)+'" alt="photo">'}else if(x.type&&x.type!=="chat"&&x.type!=="text"&&!body){body="("+esc(x.type)+")"}h+='<div class="b '+(x.fromMe?"me":"them")+'">'+media+body+'<span class="t">'+ago(x.ts)+'</span></div>'});var box=$("msgs");var atEnd=scroll||box.scrollHeight-box.scrollTop-box.clientHeight<120;box.innerHTML=h;if(atEnd)box.scrollTop=box.scrollHeight}).catch(function(){})}
function closeChat(){chat=null;$("thread").style.display="none";$("list").style.display="block";document.querySelector("header").style.display="block";loadList()}
function tick(){if(chat)loadMsgs(false);else loadList()}
$("back").onclick=closeChat;
$("snd").onclick=function(){var t=$("txt").value.trim();if(!t||!chat)return;$("snd").disabled=true;api("send",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({line:line,chat:chat,text:t})}).then(function(r){$("snd").disabled=false;if(r.ok){$("txt").value="";lastSig="";loadMsgs(true)}else{alert(r.error||"Could not send, please try again")}}).catch(function(){$("snd").disabled=false})};
$("go").onclick=function(){fetch("/app/api/login",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({code:$("code").value})}).then(function(r){return r.json()}).then(function(d){if(d.ok){$("err").textContent="";showApp()}else{$("err").textContent=d.error||"Wrong code"}})};
$("code").addEventListener("keydown",function(e){if(e.key==="Enter")$("go").click()});
window.addEventListener("popstate",function(){if(chat)closeChat()});
if("serviceWorker" in navigator){navigator.serviceWorker.register("/app/sw.js").catch(function(){})}
fetch("/app/api/chats?line=gifting",{credentials:"same-origin"}).then(function(r){if(r.status===401)showLogin();else showApp()}).catch(showLogin);
</script></body></html>`;

const MANIFEST = JSON.stringify({
  name: 'Nalanda Inbox',
  short_name: 'Nalanda',
  start_url: '/app',
  scope: '/app',
  display: 'standalone',
  background_color: '#0b6b50',
  theme_color: '#0b6b50',
  icons: [
    { src: '/app/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});

const SW = `self.addEventListener('install',function(e){self.skipWaiting()});
self.addEventListener('activate',function(e){e.waitUntil(clients.claim())});
self.addEventListener('fetch',function(e){});`;

const ICON_SVG = (size) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0b6b50"/><circle cx="256" cy="256" r="170" fill="#ffffff"/><text x="256" y="300" font-family="DejaVu Sans, Arial, sans-serif" font-size="150" font-weight="700" text-anchor="middle" fill="#0b6b50">NE</text></svg>`;

module.exports = { INDEX, MANIFEST, SW, ICON_SVG };
