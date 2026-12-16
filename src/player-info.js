async function getJson(path) {
  try {
    const response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) return await response.json();
  } catch {}
}

export async function loadLocalPlayer(card) {
  const player = await getJson('/me');
  if (typeof player?.display_name === 'string' && player.display_name.trim()) {
    const name = card.querySelector('[data-player-name]');
    name.textContent = player.display_name;
    name.title = player.display_name;
  }
  return typeof player?.id === 'string' && player.id ? player.id : undefined;
}

export async function loadPlayerRating(card, userId, pool) {
  if (typeof userId !== 'string' || !userId || typeof pool !== 'string') return;
  const ratings = await getJson(`/users/${encodeURIComponent(userId)}/ratings`);
  const rating = ratings?.[pool]?.rating;
  if (Number.isSafeInteger(rating)) card.querySelector('[data-player-rating]').textContent = String(rating);
}
