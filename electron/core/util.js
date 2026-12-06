'use strict';

/**
 * Утилиты, не зависящие от Electron: сеть, JSON, файлы, хеши.
 * Всё, что можно протестировать в чистом Node.js, живёт здесь.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const USER_AGENT = 'ProtoPrismMC/2.0 (+https://github.com/UsmanMusav/ProtoPrismMC)';

class HttpError extends Error {
  constructor(message, status, url) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
  }
}

/**
 * Запрос с жёстким таймаутом. Без него заблокированный или «полуживой» хост
 * подвешивает весь лаунчер: промис не завершается никогда.
 */
async function fetchWithTimeout(url, opts = {}) {
  const {
    timeout = 20000,
    headers = {},
    fetchImpl = fetch,
    signal = null,
    method = 'GET',
    body,
    as = 'json'
  } = opts;

  const controller = new AbortController();
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);
  const abortOuter = () => controller.abort();
  if (signal) signal.addEventListener('abort', abortOuter, { once: true });

  try {
    const res = await fetchImpl(url, {
      method,
      body,
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal: controller.signal,
      redirect: 'follow'
    });
    if (!res.ok) {
      let detail = '';
      try {
        detail = await res.text();
      } catch {
        /* тело недоступно */
      }
      throw new HttpError(
        `Сервер ${host} вернул HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 120)}` : ''}`,
        res.status,
        url
      );
    }
    if (as === 'text') return res.text();
    if (as === 'none') return null;
    return res.json();
  } catch (err) {
    if (timedOut) {
      throw new Error(
        `Сервер ${host} не ответил за ${Math.round(timeout / 1000)} с. ` +
          'Возможно, доступ к нему заблокирован — включите VPN или смените DNS и повторите.'
      );
    }
    if (err && err.name === 'AbortError') throw new Error('Запрос отменён');
    if (err instanceof HttpError) throw err;
    throw new Error(`Не удалось соединиться с ${host}: ${err.message}`);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abortOuter);
  }
}

/**
 * Несколько адресов (зеркал) на выбор. Побеждает первый успешно ответивший.
 * @param {string[]} urls
 * @param {object} [opts] те же опции, что у fetchWithTimeout, плюс `parallel`
 */
async function fetchFirst(urls, opts = {}) {
  const list = (urls || []).filter(Boolean);
  if (!list.length) throw new Error('Нет доступных адресов');
  const { parallel = true, ...rest } = opts;

  if (parallel && list.length > 1) {
    const controllers = list.map(() => new AbortController());
    const errors = [];
    const attempts = list.map((url, index) =>
      fetchWithTimeout(url, { ...rest, signal: controllers[index].signal }).then(
        (value) => {
          // Гасим остальные запросы — незачем держать соединения.
          controllers.forEach((c, i) => i !== index && c.abort());
          return value;
        },
        (err) => {
          errors.push(err.message);
          throw err;
        }
      )
    );
    try {
      // Promise.any: первый успех; при полном провале — AggregateError.
      return await Promise.any(attempts);
    } catch {
      controllers.forEach((c) => c.abort());
      const first = errors[0] || 'Нет доступных адресов';
      throw new Error(errors.length > 1 ? `${first} (проверено адресов: ${errors.length})` : first);
    }
  }

  const errors = [];
  for (const url of list) {
    try {
      return await fetchWithTimeout(url, rest);
    } catch (err) {
      errors.push(err.message);
    }
  }
  const first = errors[0] || 'Нет доступных адресов';
  throw new Error(errors.length > 1 ? `${first} (проверено адресов: ${errors.length})` : first);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    // Битый JSON (например, оборванная запись) — не роняем лаунчер.
    return fallback;
  }
}

async function writeJson(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fsp.rename(tmp, file);
}

async function fileExists(file) {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

async function fileSize(file) {
  try {
    return (await fsp.stat(file)).size;
  } catch {
    return -1;
  }
}

async function sha1File(file) {
  const hash = crypto.createHash('sha1');
  await new Promise((resolve, reject) => {
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', resolve)
      .on('error', reject);
  });
  return hash.digest('hex');
}

/**
 * Потоковое скачивание с поддержкой отмены, ретраев и атомарной записи
 * (временный файл + rename), чтобы прерванная загрузка не портила кеш.
 */
async function download(url, dest, opts = {}) {
  const {
    onProgress = () => {},
    signal = null,
    timeout = 60000,
    retries = 2,
    headers = {},
    fetchImpl = fetch
  } = opts;

  await fsp.mkdir(path.dirname(dest), { recursive: true });
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal && signal.aborted) throw new Error('Загрузка отменена');
    const tmp = `${dest}.part`;
    let controller = new AbortController();
    const abortOuter = () => controller.abort();
    if (signal) signal.addEventListener('abort', abortOuter, { once: true });
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        signal: controller.signal,
        redirect: 'follow'
      });
      if (!res.ok) {
        throw new HttpError(`HTTP ${res.status} для ${url}`, res.status, url);
      }
      const total = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0) || 0;
      let received = 0;
      const out = fs.createWriteStream(tmp);

      await new Promise((resolve, reject) => {
        const body = res.body;
        out.on('finish', resolve);
        out.on('error', reject);

        // Тело может быть web-стримом (обычный случай Node 18+) или
        // асинхронным итератором — поддерживаем оба варианта.
        if (body && typeof body[Symbol.asyncIterator] === 'function' && typeof body.getReader !== 'function') {
          (async () => {
            let lastTick = 0;
            for await (const chunk of body) {
              const value = Buffer.from(chunk);
              received += value.length;
              const now = Date.now();
              if (now - lastTick > 100 || received === total) {
                lastTick = now;
                onProgress({ received, total, url });
              }
              if (!out.write(value)) await new Promise((r) => out.once('drain', r));
            }
            out.end();
          })().catch(reject);
          return;
        }

        if (!body || typeof body.getReader !== 'function') {
          // Пустое тело (например, 204) — создаём пустой файл.
          out.end(Buffer.alloc(0));
          return;
        }
        let lastTick = 0;
        const reader = body.getReader();
        const pump = () => {
          reader.read().then(({ done, value }) => {
            if (done) {
              out.end();
              return;
            }
            received += value.length;
            const now = Date.now();
            if (now - lastTick > 100 || received === total) {
              lastTick = now;
              onProgress({ received, total, url });
            }
            if (!out.write(Buffer.from(value))) {
              out.once('drain', pump);
            } else {
              pump();
            }
          }).catch(reject);
        };
        pump();
      });

      await fsp.rename(tmp, dest);
      onProgress({ received, total: total || received, url, done: true });
      return { ok: true, size: received, file: dest };
    } catch (err) {
      lastError = err;
      try {
        await fsp.unlink(`${dest}.part`);
      } catch {
        /* файла могло не быть */
      }
      // 404/403 повторять бессмысленно.
      if (err instanceof HttpError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        break;
      }
      if (signal && signal.aborted) break;
      await sleep(500 * (attempt + 1));
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abortOuter);
    }
  }

  throw lastError || new Error(`Не удалось скачать ${url}`);
}

/**
 * Скачивание с проверкой SHA1 и переиспользованием уже скачанного файла.
 *
 * `url` может быть списком адресов (официальный + зеркало): они пробуются по
 * очереди, пока не скачается файл с верной контрольной суммой. Без этого
 * провайдерская заглушка «200 OK» сохранялась как библиотека, и игра потом
 * падала на поиске класса загрузчика.
 */
async function downloadVerified(url, dest, sha1, opts = {}) {
  if (sha1 && (await fileExists(dest))) {
    const actual = await sha1File(dest);
    if (actual === sha1) {
      opts.onProgress && opts.onProgress({ received: 1, total: 1, url, done: true, cached: true });
      return { ok: true, file: dest, cached: true };
    }
    await fsp.unlink(dest).catch(() => {});
  }

  const urls = (Array.isArray(url) ? url : [url]).filter(Boolean);
  let lastError = null;

  for (const candidate of urls) {
    if (opts.signal && opts.signal.aborted) break;
    try {
      const result = await download(candidate, dest, opts);
      if (sha1) {
        const actual = await sha1File(dest);
        if (actual !== sha1) {
          await fsp.unlink(dest).catch(() => {});
          lastError = new Error(
            `Файл ${path.basename(dest)} скачался повреждённым (не совпала контрольная сумма). ` +
              'Похоже, вместо файла пришла страница-заглушка провайдера.'
          );
          continue;
        }
      }
      // Библиотеки загрузчиков часто приходят без контрольной суммы, поэтому
      // проверяем сам файл: если это не архив, значит провайдер подсунул
      // страницу-заглушку — пробуем следующий адрес (зеркало).
      if (opts.requireArchive !== false && /\.(jar|zip)$/i.test(dest) && !looksLikeArchive(dest)) {
        await fsp.unlink(dest).catch(() => {});
        lastError = new Error(
          `Файл ${path.basename(dest)} скачался повреждённым (вместо архива пришла страница провайдера).`
        );
        continue;
      }
      return { ...result, url: candidate };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error(`Не удалось скачать ${path.basename(dest)}`);
}

/** Похож ли файл на архив/zip (jar): сигнатура PK. */
function looksLikeArchive(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(4);
    const read = fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    if (read < 4) return false;
    return buf[0] === 0x50 && buf[1] === 0x4b;
  } catch {
    return false;
  }
}

/** Параллельное выполнение задач с ограничением количества и ошибками по элементу. */
async function runPool(items, limit, worker, onProgress) {
  const queue = items.slice();
  const errors = [];
  let done = 0;
  let index = 0;

  async function runner() {
    while (queue.length) {
      const item = queue.shift();
      const position = index++;
      try {
        await worker(item, position);
      } catch (err) {
        errors.push({ item, error: err });
      } finally {
        done++;
        onProgress && onProgress({ done, total: items.length });
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.max(1, Math.min(limit, items.length)); i++) workers.push(runner());
  await Promise.all(workers);
  return { errors, done };
}

module.exports = {
  USER_AGENT,
  HttpError,
  fetchWithTimeout,
  fetchFirst,
  sleep,
  readJson,
  writeJson,
  fileExists,
  fileSize,
  sha1File,
  download,
  downloadVerified,
  looksLikeArchive,
  runPool
};
