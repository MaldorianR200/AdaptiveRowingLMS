export class Problem extends Error {
  constructor(code, status = 'failed') {
    super(code);
    this.status = status;
  }
}

function flag(env, name) {
  const value = env[name]?.trim() || 'true';
  if (!['true', 'false'].includes(value)) throw new Problem(name);
  return value === 'true';
}

export function enabled(env) {
  return flag(env, 'NOTIFY_ENABLED');
}

export function isSha(value) {
  return typeof value === 'string' && /^[a-f\d]{40}$/i.test(value) && !/^0+$/.test(value);
}

function branches(raw) {
  const value = raw?.trim();
  if (!value || value === '*') return null;
  const names = value.split(',').map(s => s.trim());
  if (names.some(s => !s || /[\s*?~^:\\[\x00-\x1f\x7f]|\.\.|@\{|\.lock(?:\/|$)|^\-|[.]$|(^|\/)\./.test(s)
    || s.split('/').includes(''))) throw new Problem('NOTIFY_BRANCHES');
  return names;
}

export function select(env, event) {
  const repo = env.GITHUB_REPOSITORY;
  if (!/^[a-z\d-]+\/[\w.-]+$/i.test(repo) || repo !== event?.repository?.full_name ||
      ['.', '..'].includes(repo.split('/')[1])) throw new Problem('source');
  const base = 'https://github.com/' + repo;
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    const branch = event.repository.default_branch;
    if (!branch || env.GITHUB_REF !== 'refs/heads/' + branch) return null;
    if (!/^\d+$/.test(env.GITHUB_RUN_ID)) throw new Problem('run_id');
    return { kind: 'test', repo, url: base + '/actions/runs/' + env.GITHUB_RUN_ID, label: 'Открыть запуск' };
  }
  if (env.GITHUB_EVENT_NAME !== 'push' || !event.ref?.startsWith('refs/heads/') || event.deleted) return null;
  const branch = event.ref.slice('refs/heads/'.length);
  if (!branch) throw new Problem('branch');
  const allowed = branches(env.NOTIFY_BRANCHES);
  if (allowed && !allowed.includes(branch)) return null;

  const kind = event.created ? 'created' : event.forced ? 'forced' : 'updated';
  const before = isSha(event.before) ? event.before : null;
  const after = isSha(event.after) ? event.after : null;
  const range = kind === 'updated' && before && after ? before + '...' + after : null;
  const url = range ? base + '/compare/' + range : after ? base + '/commit/' + after : base;
  const label = range ? 'Посмотреть изменения' : !after ? 'Открыть репозиторий' :
    kind === 'forced' ? 'Открыть новый коммит' : 'Открыть коммит';
  return { kind, repo, branch, before, after, range, url, label };
}

export function config(env) {
  const zone = env.NOTIFY_TZ?.trim() || 'Europe/Moscow';
  if (/^[+-]/.test(zone)) throw new Problem('NOTIFY_TZ');
  try {
    new Intl.DateTimeFormat('ru', { timeZone: zone });
  } catch {
    throw new Problem('NOTIFY_TZ');
  }
  const stats = flag(env, 'SHOW_STATS');
  const token = env.TELEGRAM_BOT_TOKEN;
  // Accept the complete line printed by earlier versions of chat-id.mjs.
  const destination = env.TELEGRAM_CHAT_ID?.trim().replace(/^TELEGRAM_CHAT_ID[ \t]*=[ \t]*/, '');
  if (!token || !/^\d+:[\w-]+$/.test(token)) throw new Problem('TELEGRAM_BOT_TOKEN');
  const match = /^(-?[1-9]\d*)(?::([1-9]\d*)(?:,[ \t]*([1-9]\d*))?)?$/.exec(destination);
  if (!match) throw new Problem('TELEGRAM_CHAT_ID');
  const [, chat, topic, personal] = match;
  const thread = topic ? Number(topic) : undefined;
  if (!Number.isSafeInteger(Number(chat)) || (personal && !Number.isSafeInteger(Number(personal))) ||
      (topic && (!/^-100\d+$/.test(chat) || thread <= 1 || thread > 2147483647))) {
    throw new Problem('TELEGRAM_CHAT_ID');
  }
  return { zone, stats, token, chat, thread, personal };
}
