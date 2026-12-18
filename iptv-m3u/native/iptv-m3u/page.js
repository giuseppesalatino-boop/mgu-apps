'use strict';
/**
 * page.js - the page the phone opens over the car's Wi-Fi (the QR code on the iDrive screen): an M3U list's link, or
 * its file, and the guide's address. Kept on the head unit (root's, 0600) and nowhere else.
 * From amn-iptv's and aurelm-tvhplayer's page.js (GPL-3.0-or-later).
 */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STYLE = 'body{font:17px -apple-system,system-ui,sans-serif;margin:0;padding:24px 16px;background:#101418;color:#eef2f5}' +
    'main{max-width:440px;margin:0 auto}h1{font-size:22px;margin:0 0 4px}p{color:#9aa8b4;margin:6px 0 18px}' +
    'label{display:block;font-size:14px;color:#9aa8b4;margin:14px 0 6px}' +
    'input,textarea{box-sizing:border-box;width:100%;font-size:17px;padding:12px;border-radius:10px;border:1px solid #33404b;background:#1a2128;color:#eef2f5}' +
    'button{margin-top:22px;width:100%;font-size:17px;font-weight:600;padding:14px;border:0;border-radius:10px;background:#ef4a2c;color:#fff}' +
    '.msg{padding:12px 14px;border-radius:10px;margin:0 0 16px}.bad{background:#4a1d1f}.ok{background:#1d3f24}.hint{font-size:14px}';

function page(title, body) {
    return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>' + esc(title) + '</title><style>' + STYLE + '</style></head><body><main>' + body + '</main></body></html>';
}

const TITLE = 'IPTV M3U sull\'iDrive';

// the file is read on the phone and sent as the form's text (no multipart on the head unit's side)
const SCRIPT = "var f=document.getElementById('f'),l=document.getElementById('l'),n=document.getElementById('n');" +
    "f.onchange=function(){var x=f.files[0];if(!x){l.value='';n.textContent='';return}" +
    "if(x.size>5e6){l.value='';f.value='';n.textContent='File troppo grande (massimo 5 MB): usa il link';return}" +
    "var r=new FileReader();r.onload=function(){l.value=r.result;n.textContent=x.name+': '+(r.result.split('#EXTINF').length-1)+' voci'};r.readAsText(x)};" +
    "document.forms[0].onsubmit=function(){var b=document.getElementById('b');b.disabled=true;b.textContent='Controllo la lista...'}";

function form(o) {
    const v = o || {};
    return page(TITLE,
        '<h1>' + TITLE.replace("'", '&#39;') + '</h1><p>' + (v.has ? 'Una lista è già caricata: quella nuova la sostituisce. ' : v.builtin ? 'È attiva la lista italiana inclusa nell\'app: quella che carichi la sostituisce. ' : '') + 'La lista resta solo sulla head unit di questa auto.</p>' +
        (v.error ? '<div class="msg bad">' + esc(v.error) + '</div>' : '') +
        '<form method="post" action="' + esc(v.action) + '">' +
        '<label for="u">Link della lista M3U</label><input id="u" name="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://esempio.it/lista.m3u" value="' + esc(v.url) + '">' +
        '<label for="f">oppure il file (.m3u, .m3u8)</label><input id="f" type="file"><p class="hint" id="n"></p>' +
        '<textarea id="l" name="list" hidden></textarea>' +
        '<label for="g">Guida TV XMLTV (facoltativa)</label><input id="g" name="epg" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://.../guida.xml.gz" value="' + esc(v.epg) + '">' +
        '<button id="b" type="submit">Carica la lista</button></form>' +
        '<p class="hint">Se scegli il file, il link non viene usato. Senza indirizzo della guida vale quello scritto nella lista (url-tvg).</p>' +
        '<script>' + SCRIPT + '</script>');
}

function done(o) {
    const s = o.skipped || {}, k = Object.keys(s);
    return page(TITLE, '<h1>Lista caricata</h1><div class="msg ok">' + esc(o.name) + ': ' + esc(o.channels) + ' canali.</div>' +
        (k.length ? '<p>Voci escluse perché non riproducibili: ' + esc(k.map((x) => s[x] + ' ' + x).join(', ')) + '.</p>' : '') +
        '<p>I canali sono nell\'app IPTV M3U sull\'iDrive. Puoi chiudere questa pagina.</p>');
}

const closed = () => page(TITLE, '<h1>Pagina chiusa</h1><p>Riaprila dall\'app IPTV M3U sull\'iDrive.</p>');

module.exports = { form, done, closed, esc };
