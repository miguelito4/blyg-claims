// "Add a link": put a forecast posted anywhere on the record, with no account.
// Talks to api.blyggi.com (worker/index.ts): /check shows what Blyggi found,
// /add puts it on the record. If that service is missing or down, it falls
// back to the GitHub issue form, so this never becomes the only door.

interface Preview { claim: string; sure: string; by: string; shape: string; page: string }
interface Found { url: string; kind: 'blyg' | 'feed' | 'page'; title: string | null; by: string | null; claims: Preview[]; feed: string | null }
interface Done { ok: true; found: Found; added: { url: string; kind: string }[]; already: { url: string }[]; by?: string; minutes: number; site: string }

const metaContent = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? '';
const API = metaContent('blyggi-api').replace(/\/+$/, '');
const REPO = metaContent('blyggi-repo') || 'miguelito4/blyg-claims';
export const ISSUE_FORM = `https://github.com/${REPO}/issues/new?template=add-claim.yml`;

type Phase = 'idle' | 'checking' | 'found' | 'none' | 'adding' | 'added' | 'error';
export const A = { url: '', by: '', follow: true, phase: 'idle' as Phase, found: null as Found | null, done: null as Done | null, error: '', fallback: false };

const h = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const day = (d: string) => { const t = new Date(d + 'T00:00:00Z'); return isNaN(+t) ? d : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const exploreFor = (c: Preview) => `/explore/?q=${encodeURIComponent(c.claim.slice(0, 60))}`;

async function call(path: '/check' | '/add', body: Record<string, unknown>): Promise<any> {
  if (!API) throw Object.assign(new Error('no service'), { fallback: true });
  let res: Response;
  try {
    res = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error("Blyggi's link checker isn't answering right now."), { fallback: true });
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || `Something went wrong (${res.status}).`), { found: j.claims ? j : null, fallback: res.status >= 500 });
  return j;
}

/** The form and whatever it has found so far. `inline` is the composer's last step; otherwise it's a page of its own. */
export function renderAdd(inline: boolean): string {
  const form = `<form data-add class="add-form" novalidate>
      <label class="sr" for="add-url">Link to your post</label>
      <input id="add-url" type="url" inputmode="url" name="url" placeholder="Paste the link to your post" value="${h(A.url)}" autocomplete="url" ${A.phase === 'checking' || A.phase === 'adding' ? 'disabled' : ''}>
      <button type="submit" ${A.phase === 'checking' || A.phase === 'adding' ? 'disabled' : ''}>${A.phase === 'checking' ? 'Looking…' : 'Find my forecast'}</button>
    </form>`;
  const intro = inline ? '' : `<div class="intro"><h1>Already made a forecast somewhere?</h1><p>Paste the link to the post: your blog, a newsletter, a gist. Blyggi finds the claim, dates it, and keeps score from here on. No account, nothing to install.</p></div>`;
  return `${intro}<div class="add${inline ? ' inline' : ''}" aria-live="polite">${A.phase === 'added' ? '' : form}${body()}</div>`;
}

function card(c: Preview): string {
  const p = /^(\d+)%$/.exec(c.sure);
  return `<div class="found-card">
    <p class="stmt">${h(c.claim)}</p>
    <div class="row"><b class="acc big">${h(c.sure || 'On the record')}</b>${c.by ? `<span class="muted">by ${h(day(c.by))}</span>` : ''}</div>
    ${p ? `<div class="bar" aria-hidden="true"><i style="width:${p[1]}%"></i></div>` : ''}
  </div>`;
}

function body(): string {
  const fall = `<p class="hint">You can also <a href="${ISSUE_FORM}" target="_blank" rel="noopener">add it through GitHub</a> instead.</p>`;
  switch (A.phase) {
    case 'idle':
    case 'checking':
      return '';
    case 'error':
      return `<div class="add-msg error"><p>${h(A.error)}</p>${A.fallback ? fall : ''}</div>`;
    case 'none':
      return `<div class="add-msg">
        <p><b>No forecast on that page yet.</b>${A.found?.title ? ` Blyggi read “${h(A.found.title)}” but found no claim block in it.` : ''}</p>
        <ul class="tips">
          <li>Just published? Some sites take a minute to show new posts. Try again shortly.</li>
          <li>Paste the claim as a <b>code block</b>. Some editors turn it into ordinary text; if yours does, a <a href="https://gist.github.com" target="_blank" rel="noopener">gist</a> always works.</li>
          <li>No claim yet? <a href="/new/">Write one here</a> and copy it.</li>
        </ul></div>`;
    case 'found':
    case 'adding': {
      const f = A.found!;
      const n = f.claims.length;
      return `<div class="add-found">
        <p class="kicker">Found ${n === 1 ? 'it' : `${n} forecasts`} on ${h(f.title ? `“${f.title}”` : host(f.url))}</p>
        <div class="found-list">${f.claims.slice(0, 6).map(card).join('')}${n > 6 ? `<p class="muted">…and ${n - 6} more.</p>` : ''}</div>
        <label class="who">Whose ${n === 1 ? 'forecast is this' : 'forecasts are these'}?
          <input type="text" data-add-by maxlength="80" value="${h(A.by)}" placeholder="Your name, as you'd like it shown"></label>
        ${f.feed && f.kind === 'page' ? `<label class="follow"><input type="checkbox" data-add-follow ${A.follow ? 'checked' : ''}> Also follow the feed at ${h(f.feed.replace(/^https?:\/\/(www\.)?/, '').replace(/\.(atom|rss|xml)$/, ''))}, so your next forecasts there show up by themselves.</label>` : ''}
        ${f.kind === 'feed' ? '<p class="hint">This is a feed: every post in it with a forecast counts, now and from now on.</p>' : ''}
        ${f.kind === 'blyg' ? `<p class="hint">This is a blyg, so Blyggi follows ${h(host(f.url))} as a whole: every claim on it counts, now and later, and pinned ones count most.</p>` : ''}
        <div class="actions"><button type="button" class="primary" data-add-go ${A.phase === 'adding' ? 'disabled' : ''}>${A.phase === 'adding' ? 'Putting it on the record…' : 'Put it on the record'}</button>
          <button type="button" class="link" data-add-reset>Different link</button></div>
        <p class="hint">Blyggi dates it from today. Editing the post later won't change what counts.</p>
      </div>`;
    }
    case 'added': {
      const d = A.done!;
      const first = d.found.claims[0];
      const name = d.by ? h(d.by.split(' ')[0]) : '';
      const now = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
      if (!d.added.length) {
        return `<div class="add-done"><span class="stamp on">ALREADY ON THE RECORD ✓</span>
          <h2>Good news: Blyggi already has this one.</h2>
          <p>Nothing more to do. It's scored when it comes due.</p>
          <div class="actions"><a class="btn primary" href="${exploreFor(first)}">See it on Explore</a><button type="button" class="link" data-add-reset>Add another link</button></div></div>`;
      }
      const followed = d.added.some((a) => a.kind === 'feed') && d.found.kind === 'page';
      return `<div class="add-done"><span class="stamp on">ON THE RECORD ✓</span>
        <h2>You're on the record${name ? `, ${name}` : ''}.</h2>
        <p>Added <b>${h(now)}</b>. It shows up on Explore in about ${d.minutes} minutes, dated today${first.by ? `, and it's scored when it comes due on <b>${h(day(first.by))}</b>` : ''}.${followed ? ' Your next forecasts on that feed will join it by themselves.' : ''}</p>
        <div class="actions"><a class="btn primary" href="${exploreFor(first)}">See it on Explore</a><button type="button" data-add-share>Share it</button><a class="btn" href="/new/">Make another forecast</a></div>
        <p class="hint" id="add-share-note"></p></div>`;
    }
  }
}

/** Handles the add form's own events; returns true when it did, and calls `paint` to redraw. */
export async function onAddSubmit(form: HTMLFormElement, paint: () => void): Promise<boolean> {
  if (!form.matches('[data-add]')) return false;
  A.url = (form.elements.namedItem('url') as HTMLInputElement).value.trim();
  if (!A.url) return true;
  A.phase = 'checking'; A.error = ''; A.found = null; paint();
  try {
    const f = (await call('/check', { url: A.url })) as Found;
    A.found = f;
    A.url = f.url;
    A.by = A.by || f.by || '';
    A.phase = f.claims.length ? 'found' : 'none';
  } catch (e: any) {
    A.phase = 'error'; A.error = e.message; A.fallback = Boolean(e.fallback);
  }
  paint();
  return true;
}

export async function onAddClick(t: HTMLElement, paint: () => void): Promise<boolean> {
  const d = t.dataset;
  if (d.addReset !== undefined) { Object.assign(A, { phase: 'idle', found: null, done: null, error: '', url: '' }); paint(); return true; }
  if (d.addShare !== undefined && A.done) {
    const c = A.done.found.claims[0];
    const url = new URL(exploreFor(c), location.origin).href;
    const text = `On the record: ${c.claim} (${c.sure}${c.by ? `, by ${day(c.by)}` : ''})`;
    const note = document.getElementById('add-share-note');
    try {
      if (navigator.share) await navigator.share({ title: 'Blyggi', text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); if (note) note.textContent = 'Copied a link to share.'; }
    } catch { /* closed the share sheet */ }
    return true;
  }
  if (d.addGo !== undefined && A.found) {
    A.phase = 'adding'; paint();
    try {
      A.done = (await call('/add', { url: A.found.url, by: A.by, follow: A.follow })) as Done;
      A.phase = 'added';
    } catch (e: any) {
      A.phase = e.found ? 'none' : 'error'; A.error = e.message; A.fallback = Boolean(e.fallback);
    }
    paint();
    return true;
  }
  return false;
}

export function onAddInput(t: HTMLInputElement): boolean {
  if (t.dataset.addBy !== undefined) { A.by = t.value; return true; }
  if (t.dataset.addFollow !== undefined) { A.follow = t.checked; return true; }
  return false;
}
