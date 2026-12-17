import { readFile, appendFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { Problem, config, enabled, select } from './event.mjs';
import { compare } from './github.mjs';
import { summary } from './summary.mjs';
import { send } from './telegram.mjs';

export async function run(env, { http = fetch, now = Date.now, wait = sleep,
  write = console.log, load = async () => JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8')),
  report = text => env.GITHUB_STEP_SUMMARY && appendFile(env.GITHUB_STEP_SUMMARY, text) } = {}) {
  const start = now();
  const runId = /^\d+$/.test(env.GITHUB_RUN_ID) ? env.GITHUB_RUN_ID : '-';
  let attempt = 0;
  function log(stage, code, n = attempt) {
    attempt = n;
    write(JSON.stringify({ run: runId, stage, code, attempt, ms: now() - start }));
  }
  function finish(status) {
    log('result', status);
    return status;
  }
  try {
    if (!enabled(env)) return finish('skipped');
    const event = await load();
    const target = select(env, event);
    if (!target) return finish('skipped');
    const settings = config(env);
    const comparison = settings.stats && target.range
      ? await compare(target, env.GITHUB_TOKEN, http, code => log('compare_warning', code))
      : {};
    const text = summary(target, event, comparison, new Date(now()), settings.zone);
    await send(settings, target, text, { http, now, sleep: wait, log }, start + 75000);
    return finish('sent');
  } catch (error) {
    const problem = error instanceof Problem ? error : new Problem('input_or_runtime');
    log('error', problem.message);
    let hint = problem.status === 'unknown'
      ? 'Telegram мог принять сообщение. Перед повторным запуском проверьте чат.'
      : 'Проверьте параметры запуска, доступ к API и права бота в чате.';
    if (problem.message === 'TELEGRAM_CHAT_ID') {
      hint = 'Узнайте ID чата через `node .github/notify/chat-id.mjs`. Для темы укажите `-100…:номер_темы`. Для личной копии добавьте через запятую ID пользователя.';
    } else if (problem.message.startsWith('topic_') && problem.message.includes('_private_')) {
      hint = 'Проверьте оба чата перед повторным запуском. GitPulse снова отправит сообщение в каждый из них.';
    }
    try {
      await report('### GitPulse · ' + problem.status + '\n\n' + problem.message + '\n\n' + hint + '\n');
    } catch {
      log('warning', 'summary_unavailable');
    }
    return finish(problem.status);
  }
}

if (import.meta.main) {
  const status = await run(process.env);
  if (['failed', 'unknown'].includes(status)) process.exitCode = 1;
}
