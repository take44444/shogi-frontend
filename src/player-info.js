function request(path, { signal, ...options } = {}) {
  const timeout = AbortSignal.timeout(4000);
  return fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'manual',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...options,
  });
}

async function getJson(path, signal) {
  try {
    const response = await request(path, { signal });
    if (response.ok) return await response.json();
  } catch {}
}

export async function requestLocalPlayer(options) {
  const response = await request('/me', options);
  if (response.status === 401) return null;
  if (!response.ok) {
    throw Object.assign(new Error('Profile request failed'), { status: response.status });
  }
  const profile = await response.json();
  if (typeof profile?.id !== 'string' || !profile.id
    || (profile.display_name !== null && typeof profile.display_name !== 'string')) {
    throw new Error('Invalid player profile');
  }
  return profile;
}

export function renderPlayerName(card, displayName) {
  const name = card.querySelector('[data-player-name]');
  name.textContent = displayName ?? 'プレイヤー名';
  if (displayName === null) name.removeAttribute('title');
  else name.title = displayName;
}

export async function loadLocalPlayer(card) {
  const player = await requestLocalPlayer().catch(() => null);
  if (player?.display_name?.trim()) renderPlayerName(card, player.display_name);
  return player?.id;
}

export async function loadPlayerRating(card, userId, pool, signal) {
  if (typeof userId !== 'string' || !userId || typeof pool !== 'string') return;
  const ratings = await getJson(`/users/${encodeURIComponent(userId)}/ratings`, signal);
  const rating = ratings?.[pool]?.rating;
  if (!signal?.aborted && Number.isSafeInteger(rating)) card.querySelector('[data-player-rating]').textContent = String(rating);
}
