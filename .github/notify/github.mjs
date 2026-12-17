export async function compare(target, token, http, warn) {
  if (!token) {
    warn('missing_token');
    return {};
  }
  const endpoint = 'https://api.github.com/repos/' + target.repo + '/compare/' + target.range;
  try {
    const response = await http(endpoint + '?per_page=1&page=1', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2026-03-10',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      warn('http_' + response.status);
      return {};
    }
    const { merge_base_commit, total_commits, files } = await response.json();
    if (merge_base_commit?.sha !== target.before) return {};
    const result = { total: Number.isSafeInteger(total_commits) && total_commits >= 0 ? total_commits : null };
    if (!Array.isArray(files)) return result;
    if (files.length >= 300) return { ...result, stats: 'Файлов не менее 300' };
    result.stats = 'Файлов ' + files.length;
    let added = 0, removed = 0;
    for (const file of files) {
      if (![file?.additions, file?.deletions].every(n => Number.isSafeInteger(n) && n >= 0)) return result;
      added += file.additions;
      removed += file.deletions;
    }
    result.stats += '  ·  +' + added + ' / −' + removed + ' строк';
    return result;
  } catch (error) {
    warn(error.name === 'TimeoutError' ? 'timeout' : 'unavailable');
    return {};
  }
}
