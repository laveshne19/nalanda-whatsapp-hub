'use strict';

// The team inbox as a small installable web app (PWA). Plain HTML, CSS and JS, no outside libraries.
// Client code avoids backticks so it can live inside this template string.

const INDEX = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#075e45">
<link rel="manifest" href="/app/manifest.webmanifest">
<link rel="icon" href="/app/icon-192.png">
<link rel="apple-touch-icon" href="/app/icon-192.png">
<title>Nalanda Inbox</title>
<style>
:root{--g:#075e45;--g2:#0f8a64;--acc:#25d366;--bg:#eef2f0;--card:#fff;--ink:#13211b;--mut:#6b7b73;--line:#e1e8e4;--me:#d8f7e4;--them:#fff;--chip:#f0f6f3}
@media(prefers-color-scheme:dark){:root{--bg:#0d1411;--card:#16201b;--ink:#e8f1ed;--mut:#94a59c;--line:#243029;--me:#0e4a37;--them:#1a2621;--chip:#1d2b25}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%}
body{font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink);display:flex;flex-direction:column}
header{background:linear-gradient(135deg,var(--g),var(--g2));color:#fff;padding:calc(10px + env(safe-area-inset-top)) 14px 0;position:sticky;top:0;z-index:5;box-shadow:0 2px 10px rgba(0,0,0,.18)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.brand img{width:34px;height:34px;border-radius:9px}.brand b{font-size:19px;letter-spacing:.2px}.brand span{margin-left:auto;font-size:12px;opacity:.85}
.search{width:100%;border:0;border-radius:12px;padding:10px 14px;font:inherit;background:rgba(255,255,255,.18);color:#fff;outline:none}
.search::placeholder{color:rgba(255,255,255,.75)}
.tabs{display:flex;gap:4px;margin-top:10px}.tab{flex:1;text-align:center;padding:10px 4px;border-radius:12px 12px 0 0;color:#d6f3e6;font-weight:600;font-size:14px;border:0;background:transparent;position:relative}
.tab.on{background:var(--bg);color:var(--g)}
.badge{background:#ef4444;color:#fff;border-radius:10px;font-size:11px;padding:1px 6px;margin-left:5px}
.filters{display:flex;gap:8px;padding:10px 12px 4px;overflow:auto;background:var(--bg)}
.f{white-space:nowrap;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:6px 13px;border-radius:18px;font-size:13px;font-weight:600}
.f.on{background:var(--g);color:#fff;border-color:var(--g)}
main{flex:1;overflow:auto;-webkit-overflow-scrolling:touch}
.row{display:flex;gap:12px;align-items:center;padding:11px 14px;margin:8px 10px;background:var(--card);border-radius:16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.av{width:50px;height:50px;border-radius:50%;flex:none;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:19px}
.av img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.nm{font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sub{color:var(--mut);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.grow{flex:1;min-width:0}.time{color:var(--mut);font-size:12px;text-align:right}
.dot{background:var(--acc);color:#04281a;border-radius:11px;font-size:12px;font-weight:800;padding:2px 8px;display:inline-block;margin-top:5px}
.tag{display:inline-block;font-size:10.5px;font-weight:700;border-radius:8px;padding:1px 7px;margin-left:6px;vertical-align:middle}
.tag.customer{background:#dbeafe;color:#1d4ed8}.tag.new{background:#fef3c7;color:#b45309}.tag.group{background:#ede9fe;color:#6d28d9}
.due{color:#b91c1c;font-weight:700}
#thread{display:none;flex-direction:column;height:100%;min-height:0}
.top{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top)) 10px 8px;background:linear-gradient(135deg,var(--g),var(--g2));color:#fff}
.top button{border:0;background:transparent;font-size:24px;color:#fff;padding:4px 8px}.top .av{width:40px;height:40px;font-size:16px}.top .sub{color:#d6f3e6}
.ctx{margin:8px 10px 0;padding:9px 12px;border-radius:14px;background:var(--card);box-shadow:0 1px 3px rgba(0,0,0,.06);font-size:13px;display:none}
#msgs{flex:1;overflow:auto;padding:10px 10px;display:flex;flex-direction:column;gap:6px;background-image:radial-gradient(rgba(7,94,69,.05) 1px,transparent 1px);background-size:16px 16px}
.b{max-width:82%;padding:8px 11px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word;box-shadow:0 1px 1px rgba(0,0,0,.08)}
.b.me{align-self:flex-end;background:var(--me);border-bottom-right-radius:4px}.b.them{align-self:flex-start;background:var(--them);border-bottom-left-radius:4px}
.b .t{display:block;color:var(--mut);font-size:11px;text-align:right;margin-top:2px}.b img{max-width:100%;border-radius:10px;display:block}
.sug{padding:6px 8px 2px;background:var(--bg)}.sug small{color:var(--mut);font-weight:600;margin-left:4px}
.chips{display:flex;gap:6px;overflow:auto;padding:5px 2px}
.chip{border:1px solid var(--line);background:var(--chip);color:var(--ink);padding:7px 12px;border-radius:16px;font-size:13px;max-width:78vw;text-align:left}
.chip.s{border-color:var(--g2);background:var(--card);font-weight:600}
.send{display:flex;gap:8px;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:var(--card);border-top:1px solid var(--line)}
.send textarea{flex:1;resize:none;border:1px solid var(--line);border-radius:22px;padding:11px 15px;font:inherit;background:var(--bg);color:var(--ink);max-height:120px}
.send button{border:0;background:var(--g);color:#fff;border-radius:50%;width:46px;height:46px;font-size:20px;flex:none;box-shadow:0 2px 6px rgba(7,94,69,.35)}
#login{display:none;padding:56px 24px;text-align:center}#login img{width:84px;height:84px;border-radius:20px;box-shadow:0 6px 18px rgba(0,0,0,.2)}
#login input{width:100%;max-width:320px;padding:13px;border:1px solid var(--line);border-radius:12px;font-size:18px;text-align:center;background:var(--card);color:var(--ink)}
#login button{margin-top:14px;padding:13px 32px;border:0;border-radius:12px;background:var(--g);color:#fff;font-size:16px;font-weight:700}
.empty{padding:50px;text-align:center;color:var(--mut)}
.jobs{display:flex;gap:6px;flex-wrap:wrap;padding:8px 12px 0;background:var(--bg);font-size:12px}
.jp{padding:3px 9px;border-radius:12px;font-weight:700}.jp.ok{background:#d9f7e6;color:#0a6b3d}.jp.wait{background:#fef3c7;color:#92400e}.jp.bad{background:#fee2e2;color:#b91c1c}
</style></head><body>
<div id="login"><img src="/app/icon-192.png" alt=""><h2>Nalanda Inbox</h2><p class="sub">Enter your team code</p><input id="code" type="password" autocomplete="current-password"><br><button id="go">Open</button><p id="err" class="sub" style="color:#ef4444"></p></div>
<div id="app" style="display:none;flex:1;flex-direction:column;min-height:0">
<header><div class="brand"><img src="/app/icon-192.png" alt=""><b>Nalanda Inbox</b><span id="clock"></span></div>
<input id="q" class="search" type="search" placeholder="Search name, city or number" autocomplete="off">
<div class="tabs" id="tabs"></div></header>
<div class="jobs" id="jobs"></div>
<div class="filters" id="filters"></div>
<main id="list"></main>
<section id="thread"><div class="top"><button id="back">&#8592;</button><div class="av" id="tav"></div><div class="grow"><div class="nm" id="tname"></div><div class="sub" id="tsub"></div></div></div>
<div class="ctx" id="ctx"></div>
<div id="msgs"></div>
<div class="sug"><small>Suggested replies</small><div class="chips" id="chips"></div></div>
<div class="send"><textarea id="txt" rows="1" placeholder="Type your reply"></textarea><button id="snd" aria-label="Send">&#10148;</button></div></section>
</div>
<script>
var LINES=[["gifting","Gifting"],["gifting2","Gifting 2"],["main","Main"],["pay","Payments"]];
var FILTERS=[["all","All"],["unread","Unread"],["customer","Customers"],["new","New"],["group","Groups"]];
var line="gifting",chat=null,cur=null,filt="all",all=[],timer=null,lastSig="";
var COLORS=["#0f8a64","#2563eb","#9333ea","#db2777","#ea580c","#0891b2","#65a30d","#b45309","#475569"];
function $(i){return document.getElementById(i)}
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
function hue(s){var h=0;for(var i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return COLORS[h%COLORS.length]}
function api(p,o){o=o||{};o.credentials="same-origin";return fetch("/app/api/"+p,o).then(function(r){if(r.status===401){showLogin();throw new Error("auth")}return r.json()})}
function showLogin(){$("login").style.display="block";$("app").style.display="none"}
function showApp(){$("login").style.display="none";$("app").style.display="flex";tabs();filters();loadList();loadJobs();clearInterval(timer);timer=setInterval(tick,8000)}
function tabs(){var h="";LINES.forEach(function(l){h+='<button class="tab'+(l[0]===line?" on":"")+'" data-l="'+l[0]+'">'+l[1]+'<span class="badge" id="bd-'+l[0]+'" style="display:none"></span></button>'});$("tabs").innerHTML=h;Array.prototype.forEach.call(document.querySelectorAll(".tab"),function(b){b.onclick=function(){line=b.getAttribute("data-l");all=[];render();loadList();tabs()}})}
function filters(){var h="";FILTERS.forEach(function(f){h+='<button class="f'+(f[0]===filt?" on":"")+'" data-f="'+f[0]+'">'+f[1]+'</button>'});$("filters").innerHTML=h;Array.prototype.forEach.call(document.querySelectorAll(".f"),function(b){b.onclick=function(){filt=b.getAttribute("data-f");filters();render()}})}
function ago(ts){if(!ts)return"";var d=new Date(ts>1e12?ts:ts*1000),n=new Date();if(d.toDateString()===n.toDateString())return d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});var y=new Date(n.getTime()-864e5);if(d.toDateString()===y.toDateString())return"Yesterday";return d.toLocaleDateString([],{day:"numeric",month:"short"})}
function avatar(x,cls){var ini=(x.name||"?").replace(/^~\\s*/,"").replace(/[^A-Za-z0-9]/g,"").charAt(0).toUpperCase()||"#";return '<div class="av '+(cls||"")+'" style="background:'+hue(x.name||x.id)+'">'+esc(ini)+(x.dp?'<img loading="lazy" src="/app/api/dp?line='+line+'&id='+encodeURIComponent(x.id)+'" onerror="this.remove()" alt="">':"")+'</div>'}
function money(n){return"\\u20B9"+Math.round(n).toLocaleString("en-IN")}
function loadList(){api("chats?line="+line).then(function(d){all=d.chats||[];var unread=all.reduce(function(a,x){return a+(x.unread||0)},0);var bd=$("bd-"+line);if(bd){bd.style.display=unread?"inline":"none";bd.textContent=unread}render()}).catch(function(){})}
function render(){var q=($("q").value||"").toLowerCase().trim();var c=all.filter(function(x){if(filt==="unread"&&!x.unread)return false;if(filt==="customer"&&x.tag!=="customer")return false;if(filt==="new"&&x.tag!=="new")return false;if(filt==="group"&&x.tag!=="group")return false;if(q&&((x.name||"")+" "+(x.sub||"")+" "+(x.phone||"")).toLowerCase().indexOf(q)<0)return false;return true});
 if(!c.length){$("list").innerHTML='<div class="empty">'+(all.length?"Nothing matches":"No chats yet")+'</div>';return}
 var h="";c.forEach(function(x){var tg=x.tag==="customer"?'<span class="tag customer">Customer</span>':x.tag==="new"?'<span class="tag new">New</span>':x.tag==="group"?'<span class="tag group">Group</span>':"";
 h+='<div class="row" data-id="'+esc(x.id)+'">'+avatar(x)+'<div class="grow"><div class="nm">'+esc(x.name)+tg+'</div><div class="sub">'+(x.due?'<span class="due">Due '+money(x.due)+'</span> \\u00B7 ':"")+esc(x.sub)+'</div></div><div><div class="time">'+ago(x.ts)+'</div>'+(x.unread?'<span class="dot">'+x.unread+'</span>':"")+'</div></div>'});
 $("list").innerHTML=h;Array.prototype.forEach.call(document.querySelectorAll(".row"),function(r){r.onclick=function(){var id=r.getAttribute("data-id");openChat(all.filter(function(x){return x.id===id})[0])}})}
$("q").oninput=render;
function openChat(x){chat=x.id;cur=x;$("tname").textContent=x.name;$("tsub").textContent=x.sub||"";$("tav").outerHTML=avatar(x).replace('class="av ','id="tav" class="av ');$("list").style.display="none";document.querySelector(".filters").style.display="none";document.querySelector("header").style.display="none";$("thread").style.display="flex";history.pushState({c:1},"");lastSig="";loadMsgs(true)}
function sugg(m,info){var last=null,lastIn=null;for(var i=m.length-1;i>=0;i--){if(!last)last=m[i];if(!m[i].fromMe){lastIn=m[i];break}}var t=(lastIn&&lastIn.body||"").toLowerCase(),out=[];
 function add(s){if(out.indexOf(s)<0)out.push(s)}
 if(lastIn&&(lastIn.type==="image")&&!t)add("Sir, please tell me the product name and quantity for this picture.");
 if(/gst|invoice|bill/.test(t))add("Yes sir, GST invoice will be given with the order. Please share your company name and GSTIN.");
 if(/rate|price|kitne|cost|quotation|quote/.test(t)){add("Sir, please tell me the product name and quantity, I will send you the best rate.");if(info&&info.due>0)add("Sir, there is "+money(info.due)+" outstanding in your account. Please clear it so I can dispatch the new order.")}
 if(/stock|available|avail/.test(t))add("Sir, I am checking the stock and will confirm shortly.");
 if(/call|talk|phone/.test(t))add("Sure sir, our team will call you. Calling time is 11 AM to 7 PM, Monday to Saturday.");
 if(/location|address|map|kahan/.test(t))add("We are at SCF-4, Sector 19D, Chandigarh sir. I am sending the location pin.");
 if(/payment|paid|screenshot|transfer|neft|upi|cheque/.test(t))add("Payment received sir, thank you.");
 if(/thank|thanks|ok|okay|done|theek/.test(t)&&t.length<30)add("You are welcome sir.");
 if(/wholesale|bulk|dealer|distributor/.test(t))add("Yes sir, we supply in bulk and wholesale. Please tell me the product and how many pieces.");
 if(info&&info.due>0&&!/payment|paid/.test(t))add("Sir, "+money(info.due)+" is pending in your account. Please arrange the payment.");
 add("Okay sir, noted.");add("Please tell me your budget sir.");add("Our team will call you shortly sir.");return out.slice(0,6)}
function loadMsgs(scroll){if(!chat)return;api("messages?line="+line+"&chat="+encodeURIComponent(chat)).then(function(d){var m=d.messages||[],info=d.contact||{};var sig=m.length+":"+(m.length?m[m.length-1].id:"");if(sig===lastSig)return;lastSig=sig;
 var ctx=[];if(info.tag==="customer"){ctx.push("<b>"+esc(info.name)+"</b>"+(info.city?" \\u00B7 "+esc(info.city):""));if(info.due)ctx.push('<span class="due">Outstanding '+money(info.due)+"</span>");if(info.sales)ctx.push("Salesperson: "+esc(info.sales))}else if(info.phone){ctx.push("New contact \\u00B7 "+esc(info.phone)+(info.push?" \\u00B7 WhatsApp name: "+esc(info.push):""))}
 var cx=$("ctx");cx.style.display=ctx.length?"block":"none";cx.innerHTML=ctx.join(" &nbsp;|&nbsp; ");
 var h="";m.forEach(function(x){var body=x.body?esc(x.body):"";var media="";if(x.type==="image"||x.type==="sticker"){media='<img loading="lazy" src="/app/api/media?line='+line+'&chat='+encodeURIComponent(chat)+'&id='+encodeURIComponent(x.id)+'" alt="photo">'}else if(x.type&&x.type!=="chat"&&x.type!=="text"&&!body){body="("+esc(x.type)+")"}h+='<div class="b '+(x.fromMe?"me":"them")+'">'+media+body+'<span class="t">'+ago(x.ts)+'</span></div>'});
 var box=$("msgs");var atEnd=scroll||box.scrollHeight-box.scrollTop-box.clientHeight<120;box.innerHTML=h;if(atEnd)box.scrollTop=box.scrollHeight;
 var s=sugg(m,info),hh="";s.forEach(function(q,i){hh+='<button class="chip'+(i<2?" s":"")+'" data-i="'+i+'">'+esc(q)+'</button>'});$("chips").innerHTML=hh;Array.prototype.forEach.call(document.querySelectorAll("#chips .chip"),function(b){b.onclick=function(){$("txt").value=s[+b.getAttribute("data-i")];$("txt").focus()}})}).catch(function(){})}
function closeChat(){chat=null;cur=null;$("thread").style.display="none";$("list").style.display="block";document.querySelector(".filters").style.display="flex";document.querySelector("header").style.display="block";loadList()}
var jt=0;
function loadJobs(){api("jobs").then(function(d){var j=d.jobs;if(!j)return;var t=j.targets.status,c=j.collections,n=j.numbers||{},bad=Object.keys(n).filter(function(k){return n[k]!=="ready"});var h='<span class="jp '+(t==="sent"?"ok":t==="waiting"?"wait":"bad")+'">Targets: '+(t==="sent"?"sent today":t==="waiting"?"sending":"not received")+"</span>";h+='<span class="jp '+(c.roundsDoneToday>0?"ok":c.status==="waiting"?"wait":"bad")+'">Collections: '+c.roundsDoneToday+" of "+c.rounds+"</span>";h+=bad.length?'<span class="jp bad">Not connected: '+bad.join(", ")+"</span>":'<span class="jp ok">All numbers connected</span>';$("jobs").innerHTML=h}).catch(function(){})}
function tick(){if(++jt%8===0)loadJobs();if(chat)loadMsgs(false);else loadList()}
$("back").onclick=function(){if(history.state&&history.state.c)history.back();else closeChat()};
window.addEventListener("popstate",function(){if(chat)closeChat()});
$("snd").onclick=function(){var t=$("txt").value.trim();if(!t||!chat)return;$("snd").disabled=true;api("send",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({line:line,chat:chat,text:t})}).then(function(r){$("snd").disabled=false;if(r.ok){$("txt").value="";lastSig="";loadMsgs(true)}else{alert(r.error||"Could not send, please try again")}}).catch(function(){$("snd").disabled=false})};
$("go").onclick=function(){fetch("/app/api/login",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify({code:$("code").value})}).then(function(r){return r.json()}).then(function(d){if(d.ok){$("err").textContent="";showApp()}else{$("err").textContent=d.error||"Wrong code"}})};
$("code").addEventListener("keydown",function(e){if(e.key==="Enter")$("go").click()});
setInterval(function(){$("clock").textContent=new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})},1000);
if("serviceWorker" in navigator){navigator.serviceWorker.register("/app/sw.js").catch(function(){})}
fetch("/app/api/chats?line=gifting",{credentials:"same-origin"}).then(function(r){if(r.status===401)showLogin();else showApp()}).catch(showLogin);
</script></body></html>`;

const MANIFEST = JSON.stringify({
  name: 'Nalanda Inbox',
  short_name: 'Nalanda',
  start_url: '/app',
  scope: '/app',
  display: 'standalone',
  background_color: '#075e45',
  theme_color: '#075e45',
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
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#075e45"/><stop offset="1" stop-color="#0f8a64"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><circle cx="256" cy="256" r="170" fill="#ffffff"/><text x="256" y="300" font-family="DejaVu Sans, Arial, sans-serif" font-size="150" font-weight="700" text-anchor="middle" fill="#075e45">NE</text></svg>`;

module.exports = { INDEX, MANIFEST, SW, ICON_SVG };
