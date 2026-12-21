// Shows the visitor's public IP (the home page LCP element) before React hydrates.
// The fetch reuses the `Link: rel=preload` that server.mjs sends for / and /en, and
// api('identity') in lib/client.ts takes over this same response, so it stays one request.
// It only touches the text and class of `#ns-home .ip` while it is still a skeleton; that
// element has suppressHydrationWarning, and React later renders the same IP into it.
// CSP: services/runtime.mjs hashes inline scripts from the prerendered HTML.
const code = `(function(w,d){
var f=w.__nsIdentity=fetch('/api/identity',{cache:'no-store'});
function paint(ip){var e=d.querySelector('#ns-home .ip.skeleton');if(!e)return;e.textContent=ip;e.className='ip'+(ip.length>15?' long':'')}
f.then(function(r){if(!r.ok)return;r.clone().json().then(function(p){
if(!p||p.scope!=='public'||typeof p.ip!=='string'||!/^[0-9a-f:.]{2,45}$/i.test(p.ip))return;
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',function(){paint(p.ip)});else paint(p.ip)
},function(){})},function(){})
})(window,document)`;

export function EarlyIdentity() {
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
