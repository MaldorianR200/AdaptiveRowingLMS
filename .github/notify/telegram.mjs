import { Problem } from './event.mjs';

const connectionFailures = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH',
  'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

async function attempt(http, url, body, { chat, thread, privateCopy }) {
  let response;
  try {
    response = await http(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body, redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    // A socket reset or timeout may occur after Telegram accepted the message.
    if (connectionFailures.has(error.cause?.code)) return { code: 'connect', retry: true };
    throw new Problem('transport', 'unknown');
  }
  if (response.status >= 500) return { code: response.status, retry: true };
  if (response.status >= 300 && response.status < 400) throw new Problem('redirect');
  let data;
  try {
    data = await response.json();
  } catch {
    if (response.ok) throw new Problem('response', 'unknown');
  }
  if (response.ok && data?.ok === true && Number.isSafeInteger(data.result?.message_id)) {
    if (privateCopy && (data.result.chat?.type !== 'private' || String(data.result.chat.id) !== chat)) {
      throw new Problem('private_mismatch', 'unknown');
    }
    if (thread !== undefined && (data.result.message_thread_id !== thread ||
        String(data.result.chat?.id) !== chat || !data.result.is_topic_message)) {
      throw new Problem('topic_mismatch', 'unknown');
    }
    return { code: response.status, sent: true };
  }
  const code = data?.ok === false && Number.isInteger(data.error_code) ? data.error_code : response.status;
  if (code === 429) {
    const pause = data?.parameters?.retry_after;
    return { code, retry: true, wait: Number.isSafeInteger(pause) && pause >= 0 ? pause * 1000 : undefined };
  }
  if (code >= 500) return { code, retry: true };
  if (response.ok && data?.ok !== false) throw new Problem('response', 'unknown');
  throw new Problem('telegram_' + code);
}

export async function send(config, target, text, io, deadline) {
  if (!config.personal) return sendTo(config, target, text, io, deadline, 'telegram');

  // A retry must only affect the destination that failed.
  const personal = { chat: config.personal, token: config.token, privateCopy: true };
  const results = await Promise.allSettled([
    sendTo(config, target, text, io, deadline, 'topic'),
    sendTo(personal, target, text, io, deadline, 'private'),
  ]);
  const [topic, direct] = results.map((result, index) => {
    if (result.status === 'fulfilled') return 'sent';
    const error = result.reason instanceof Problem ? result.reason : new Problem('input_or_runtime', 'unknown');
    io.log(index === 0 ? 'topic_error' : 'private_error', error.message);
    return error.status;
  });
  if (topic !== 'sent' || direct !== 'sent') {
    const status = [topic, direct].includes('unknown') ? 'unknown' : 'failed';
    throw new Problem(`topic_${topic}_private_${direct}`, status);
  }
}

async function sendTo(config, target, text, io, deadline, destination) {
  const body = JSON.stringify({
    chat_id: config.chat, message_thread_id: config.thread, text,
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{ text: target.label, url: target.url }]] },
  });
  const url = 'https://api.telegram.org/bot' + config.token + '/sendMessage';
  for (let n = 1; n <= 3; n++) {
    if (io.now() + 10000 > deadline) throw new Problem('budget');
    io.log(destination, 'start', n);
    const result = await attempt(io.http, url, body, config);
    io.log(destination, result.code, n);
    if (result.sent) return;
    if (!result.retry || n === 3) throw new Problem('telegram_' + result.code);
    const wait = result.wait ?? (n === 1 ? 2000 : 5000);
    if (io.now() + wait + 10000 > deadline) throw new Problem('budget');
    await io.sleep(wait);
  }
}
