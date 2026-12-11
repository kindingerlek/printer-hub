import i18n from './i18n';

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    location.replace(`/login?next=${encodeURIComponent(location.hash)}`);
    throw new Error(i18n.t('Sign in required'));
  }
  if (!response.ok)
    throw new Error(
      data.error ? i18n.t(data.error) : i18n.t('Request failed ({{status}})', { status: response.status })
    );
  return data as T;
}

export function encodeFile(file: File): Promise<string> {
  if (!file.size || file.size > 20 * 1024 * 1024)
    return Promise.reject(new Error(i18n.t('Choose a file up to 20 MiB')));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error(i18n.t('Could not read the file')));
    reader.readAsDataURL(file);
  });
}
