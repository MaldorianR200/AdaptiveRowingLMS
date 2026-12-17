import { isSha } from './event.mjs';

const hidden = '[скрыто]';

function clean(value) {
  if (typeof value !== 'string') return '';
  return value.toWellFormed()
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ').trim()
    .replace(/((?:password|token|secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,;]+|$)/gi, '$1' + hidden)
    .replace(/\S+/gu, word => word.indexOf('@', 1) > 0 ? hidden : word)
    .replace(/(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA|ASIA|AIza)[a-z0-9_-]{6,}|\d{5,20}:[\w-]{12,}|Bearer\s+[\w./+=-]+/gi, hidden);
}

function clip(text, length) {
  if (text.length <= length) return text;
  return text.slice(0, length - 1).replace(/[\ud800-\udbff]$/, '') + '…';
}

function authorOf(commit) {
  const login = clean(commit.author?.username);
  return login ? '@' + login : clean(commit.author?.name) || 'Автор неизвестен';
}

function titleOf(commit) {
  for (const line of String(commit.message ?? '').split(/[\r\n\u2028\u2029]/)) {
    const title = clean(line);
    if (title) return clip(title, 140);
  }
  return 'Без описания' + (isSha(commit.id) ? ' (' + commit.id.slice(0, 8) + ')' : '');
}

function extra(n) {
  const ending = n % 100 >= 11 && n % 100 <= 14 ? 'ов' :
    n % 10 === 1 ? '' : [2, 3, 4].includes(n % 10) ? 'а' : 'ов';
  return 'Ещё ' + n + ' коммит' + ending;
}

function stamp(date, zone) {
  const options = { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const parts = new Intl.DateTimeFormat('ru-RU', options).formatToParts(date);
  const { day, month, year, hour, minute } = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return day + '.' + month + '.' + year + ' в ' + hour + ':' + minute + ' ' +
    (zone === 'Europe/Moscow' ? 'МСК' : zone);
}

export function summary(target, event, comparison, date, zone) {
  const time = stamp(date, zone);
  const repo = clean(target.repo);
  if (target.kind === 'test') return 'Тест уведомлений • ' + repo + '\n' + time;

  const headings = { created: 'Создана ветка', forced: 'История ветки переписана', updated: 'Обновлена ветка' };
  const login = clean(event.sender?.login);
  const sender = login ? '@' + login : clean(event.pusher?.name) || 'Неизвестно';
  const raw = Array.isArray(event.commits) ? event.commits : [];
  const ids = new Set();
  const commits = raw.filter(c => {
    if (!c?.id) return Boolean(c);
    if (ids.has(c.id)) return false;
    ids.add(c.id);
    return true;
  });
  const created = target.kind === 'created';
  const lastOnly = !created && !commits.length && Boolean(event.head_commit);
  if (lastOnly) commits.push(event.head_commit);
  const authors = new Map();
  for (const c of commits) {
    const name = authorOf(c);
    const key = clean(c.author?.username) ? 'login:' + name.toLowerCase() : 'name:' + name;
    if (!authors.has(key)) authors.set(key, name);
  }
  const completeCount = comparison.total >= commits.length && Number.isSafeInteger(comparison.total);
  const limited = raw.length >= 2048 && !completeCount;
  const total = completeCount ? comparison.total : commits.length;
  const partial = limited || total > commits.length || lastOnly;
  const count = lastOnly || (!created && !commits.length) ? null :
    'Коммитов ' + (limited ? 'не менее ' : '') + total;
  const items = commits.slice(-5).map(c => ({ title: titleOf(c), author: authorOf(c) }));
  const branch = clean(target.branch);

  function render(visible, limit) {
    const names = [...authors.values()].slice(0, 5).map(name => clip(name, limit));
    const lines = [headings[target.kind] + ' • ' + repo, 'Ветка ' + clip(branch, limit),
      'Отправил ' + clip(sender, limit)];
    if (target.kind === 'forced') {
      lines.push((target.before?.slice(0, 8) || '?') + ' → ' + (target.after?.slice(0, 8) || '?'));
    }
    if (names.length) lines.push('Авторы' + (partial ? ' (неполный список)' : '') + ' ' +
      names.join(', ') + (authors.size > 5 ? ' и ещё ' + (authors.size - 5) : ''));
    if (count) lines.push(count);
    lines.push('');
    if (!items.length) lines.push(created ? 'Новых коммитов в событии нет' : 'Описание коммитов недоступно');
    else {
      lines.push(lastOnly ? 'Только последний коммит' :
        partial ? 'По сообщениям коммитов (частичная сводка)' : 'По сообщениям коммитов');
      for (const item of items.slice(-visible)) {
        lines.push('• ' + item.title + (authors.size > 1 ? ' (' + clip(item.author, limit) + ')' : ''));
      }
      if (limited) lines.push('Показана часть изменений');
      else if (!lastOnly && total > visible) lines.push(extra(total - visible));
    }
    if (comparison.stats) lines.push('', comparison.stats);
    lines.push('', 'Уведомление сформировано ' + time);
    return lines.join('\n');
  }

  for (let size = items.length; size >= 1; size--) {
    const text = render(size, 3800);
    if (text.length <= 3800) return text;
  }
  return render(1, 320);
}
