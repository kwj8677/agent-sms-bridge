export function smsUrl({ to, text }, ios = false) {
  return `sms:${to}${ios ? '&' : '?'}body=${encodeURIComponent(text)}`;
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => value.replace(/[&<>"']/g, char => entities[char]);

export function page(item, agent) {
  const ios = /iPhone|iPad|iPod|Macintosh/i.test(agent);
  return `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Review SMS</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f4f3ec;color:#182d2b;font:17px/1.55 system-ui,sans-serif}
main{max-width:30rem;margin:6vh auto;padding:1.3rem}
header{display:flex;align-items:center;justify-content:space-between;border-top:3px solid;padding:1rem 0}
small,header{font:600 .76rem monospace;letter-spacing:.09em}
small{background:#d3ebcc;padding:.35rem .65rem;border-radius:2rem}
h1{font-size:clamp(1.5rem,7vw,2rem);margin:1rem 0;overflow-wrap:anywhere}
article{white-space:pre-wrap;overflow-wrap:anywhere;background:white;padding:1.3rem;border-radius:1.3rem 1.3rem 1.3rem 0;max-height:44vh;overflow:auto}
a{display:block;text-align:center;color:white;background:#086351;border-radius:.9rem;text-decoration:none;padding:1rem;font-weight:700;margin-top:1.6rem}
p{font-size:.9rem;color:#435955}
</style>
<main>
<header>SMS / REVIEW <small>DRAFT</small></header>
<h1 dir="ltr">${escape(item.to)}</h1>
<article dir="auto">${escape(item.text)}</article>
<a href="${escape(smsUrl(item, ios))}">Open Messages &#8599;</a>
<p>Check the number and text before tapping Send. If the draft opens empty, copy the message above.</p>
</main></html>`;
}
