import { requestLocalPlayer } from './player-info.js';

const forbidden = /[\p{Cc}\p{Surrogate}\u2028\u2029\u061c\u200b\u200e-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;
const nonVisible = /[\p{White_Space}\p{Mark}\p{Other}\p{Default_Ignorable_Code_Point}\u2800]/u;

function validationError(raw) {
  if (forbidden.test(raw)) return '改行や使用できない文字が含まれています。';
  const characters = Array.from(raw.trim());
  if (characters.length < 1 || characters.length > 80) return 'ニックネームを1〜80文字で入力してください。';
  if (characters.every(character => nonVisible.test(character))) return '画面に表示できる文字を入力してください。';
  return '';
}

export function promptForNickname(playerId) {
  const dialog = document.querySelector('.nickname-dialog');
  const form = dialog.querySelector('form');
  const input = form.querySelector('textarea');
  const error = form.querySelector('#nickname-error');
  const submit = form.querySelector('button');
  const login = form.querySelector('.nickname-login');
  const listeners = new AbortController();
  const { signal } = listeners;

  form.reset();
  error.textContent = '';
  input.removeAttribute('aria-invalid');
  input.readOnly = false;
  submit.disabled = false;
  login.hidden = true;

  dialog.addEventListener('cancel', event => event.preventDefault(), { signal });
  input.addEventListener('input', () => {
    if (input.hasAttribute('aria-invalid')) {
      input.removeAttribute('aria-invalid');
      error.textContent = '';
    }
  }, { signal });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  }, { signal });

  return new Promise(resolve => {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (input.readOnly) return;

      const message = validationError(input.value);
      if (message) {
        error.textContent = message;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }

      input.readOnly = true;
      submit.setAttribute('aria-disabled', 'true');
      submit.textContent = '保存しています…';
      error.textContent = '';

      let saved;
      try {
        saved = await requestLocalPlayer({
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ display_name: input.value }),
        });
        if (saved && (saved.id !== playerId || saved.display_name === null)) {
          throw new Error('Unexpected saved profile');
        }
      } catch (failure) {
        input.readOnly = false;
        const invalid = failure.status === 400 || failure.status === 422;
        error.textContent = invalid
          ? 'このニックネームは使用できません。入力内容を確認してください。'
          : 'ニックネームを保存できませんでした。もう一度お試しください。';
        if (invalid) {
          input.setAttribute('aria-invalid', 'true');
          input.focus();
        }
        return;
      } finally {
        submit.removeAttribute('aria-disabled');
        submit.textContent = '保存して続ける';
      }

      if (!saved) {
        error.textContent = 'ログインの有効期限が切れました。再ログインしてください。';
        submit.disabled = true;
        login.hidden = false;
        login.focus();
        return;
      }

      listeners.abort();
      dialog.close();
      resolve(saved);
    }, { signal });

    dialog.showModal();
  });
}
