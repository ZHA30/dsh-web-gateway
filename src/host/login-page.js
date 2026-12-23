/** Login page rendered by the gateway itself when `auth.mode` is `page`. */

const escape = value => String(value).replace(/[&<>"']/g, character => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
))

const strings = {
  en: {
    title: 'Sign in',
    subtitle: 'Enter the gateway username and password to continue.',
    username: 'Username',
    password: 'Password',
    submit: 'Sign in',
    retry: seconds => `Retry in ${seconds}s`,
    wrong: 'Incorrect username or password.',
    throttled: seconds => `Too many failed attempts. Try again in ${seconds}s.`,
    malformed: 'Malformed request.',
    stale: 'This page expired. Reload the sign-in page and try again.',
  },
  zh: {
    title: '登录',
    subtitle: '请输入网关账号密码以继续。',
    username: '用户名',
    password: '密码',
    submit: '登录',
    retry: seconds => `${seconds} 秒后重试`,
    wrong: '用户名或密码不正确。',
    throttled: seconds => `失败次数过多，请 ${seconds} 秒后再试。`,
    malformed: '请求格式不正确。',
    stale: '页面已过期，请刷新登录页后重试。',
  },
}

const pickLanguage = acceptLanguage =>
  typeof acceptLanguage === 'string' && /(^|,)\s*zh/i.test(acceptLanguage) ? 'zh' : 'en'

export function loginDocument({ title, acceptLanguage, action, next, csrf, error, retryAfter }) {
  const language = pickLanguage(acceptLanguage)
  const text = strings[language]
  const heading = title ? `${text.title} · ${title}` : text.title
  return `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(heading)}</title>
<style>
:root{color-scheme:light dark;--bg:#fafafa;--card:#fff;--fg:#17181c;--muted:#6b7280;--line:#e5e7eb;--accent:#4d6bfe}
@media (prefers-color-scheme:dark){:root{--bg:#131417;--card:#1c1d21;--fg:#f2f3f5;--muted:#9aa0a6;--line:#2b2d33;--accent:#7f95ff}}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--fg);
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}
.card{width:min(380px,calc(100vw - 32px));padding:32px 28px;background:var(--card);border:1px solid var(--line);border-radius:16px;
box-shadow:0 12px 32px rgba(0,0,0,.06)}
h1{margin:0 0 4px;font-size:19px;font-weight:600;letter-spacing:.01em}
p.sub{margin:0 0 24px;font-size:13px;color:var(--muted)}
label{display:block;font-size:13px;margin:0 0 6px;color:var(--muted)}
input{width:100%;height:40px;padding:0 12px;margin-bottom:16px;font-size:14px;color:var(--fg);background:transparent;
border:1px solid var(--line);border-radius:10px;outline:none;transition:border-color .15s}
input:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 18%,transparent)}
button{width:100%;height:41px;font-size:14px;font-weight:500;color:#fff;background:var(--accent);border:0;border-radius:10px;cursor:pointer}
button:hover{filter:brightness(1.06)}
button:disabled{opacity:.55;cursor:not-allowed}
.err{margin:0 0 16px;padding:10px 12px;font-size:13px;color:#b42318;background:#fef3f2;border:1px solid #fecdca;border-radius:10px}
@media (prefers-color-scheme:dark){.err{color:#ffb4ab;background:#3a1d1b;border-color:#5c2b28}}
.foot{margin-top:20px;font-size:12px;color:var(--muted);text-align:center}
</style></head>
<body>
<form class="card" method="post" action="${escape(action)}">
  <h1>${escape(heading)}</h1>
  <p class="sub">${escape(text.subtitle)}</p>
  ${error ? `<div class="err">${escape(error)}</div>` : ''}
  <label for="username">${escape(text.username)}</label>
  <input id="username" name="username" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus>
  <label for="password">${escape(text.password)}</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required>
  <input type="hidden" name="next" value="${escape(next)}">
  ${csrf ? `<input type="hidden" name="csrf" value="${escape(csrf)}">` : ''}
  <button type="submit"${retryAfter ? ' disabled' : ''}>${escape(retryAfter ? text.retry(retryAfter) : text.submit)}</button>
  <div class="foot">dsh-web-gateway</div>
</form>
</body></html>`
}

export function loginStrings(acceptLanguage) {
  return strings[pickLanguage(acceptLanguage)]
}
