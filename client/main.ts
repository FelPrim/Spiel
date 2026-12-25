// client/main.ts
import { t, initClientI18n, localizeServerMessage } from '../shared/i18n/i18n';

document.addEventListener('DOMContentLoaded', () => {
  initClientI18n();

  const form = document.getElementById('auth') as HTMLFormElement;
  const mainMenu = document.getElementById('main-menu') as HTMLElement;

  function showLoggedIn(_username: string): void {
    form.style.display = 'none';
    mainMenu.style.display = 'flex';
  }
  function showLoginForm(): void {
    form.style.display = 'block';
    mainMenu.style.display = 'none';
  }

  fetch('/me')
    .then(response => {
      if (response.ok) return response.json();
      throw new Error('Not authenticated');
    })
    .then(data => {
      if (data.user) showLoggedIn(data.user.username);
      else showLoginForm();
    })
    .catch(() => showLoginForm());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const username = formData.get('username');
    const password = formData.get('password');
    try {
      const response = await fetch('/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const result = await response.json() as { success?: boolean; error?: string; user?: { username: string } };
      if (response.ok && result.success && result.user) {
        showLoggedIn(result.user.username);
      } else {
        alert(result.error ? localizeServerMessage(result.error) : t('err.auth'));
      }
    } catch (err) {
      console.error('Network error:', err);
      alert(t('err.connect'));
    }
  });

  // ================== Лобби ==================
  const lobbyCodeInput = document.getElementById('lobby-code') as HTMLInputElement;
  const createLobbyBtn = document.getElementById('create-lobby') as HTMLButtonElement;
  const joinLobbyBtn = document.getElementById('join-lobby') as HTMLButtonElement;
  const lobbyStatus = document.getElementById('lobby-status') as HTMLElement;

  function generateLobbyCode(): string {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += letters.charAt(Math.floor(Math.random() * letters.length));
    }
    return code;
  }

  lobbyCodeInput.placeholder = generateLobbyCode();
  lobbyCodeInput.addEventListener('input', () => {
    let value = lobbyCodeInput.value.toUpperCase().replace(/[^A-Z]/g, '');
    if (value.length > 6) value = value.slice(0, 6);
    lobbyCodeInput.value = value;
  });

  async function requestJson(url: string, options?: RequestInit): Promise<any> {
    const r = await fetch(url, options);
    let data: any = null;
    try { data = await r.json(); } catch { /* нет тела */ }
    if (!r.ok) {
      const msg = data && data.error
        ? localizeServerMessage(data.error)
        : t('err.http', { status: r.status });
      const err = new Error(msg) as Error & { status?: number };
      err.status = r.status;
      throw err;
    }
    return data;
  }

  function createLobby(code: string): Promise<any> {
    return requestJson('/lobby', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
  }
  function joinLobby(code: string): Promise<any> {
    return requestJson(`/lobby/${encodeURIComponent(code)}/join`, { method: 'POST' });
  }
  function goToLobby(code: string): void {
    sessionStorage.setItem('lobbyCode', code);
    window.location.href = `lobby/lobby.html?code=${encodeURIComponent(code)}`;
  }

  createLobbyBtn.addEventListener('click', async () => {
    const code = lobbyCodeInput.value || lobbyCodeInput.placeholder;
    if (code.length !== 6) {
      lobbyStatus.textContent = t('main.codeLength');
      return;
    }
    lobbyStatus.textContent = t('main.creating');
    try {
      const result = await createLobby(code);
      goToLobby(result.code);
    } catch (err) {
      lobbyStatus.textContent = err instanceof Error ? err.message : String(err);
    }
  });

  joinLobbyBtn.addEventListener('click', async () => {
    const code = lobbyCodeInput.value;
    if (code.length !== 6) {
      lobbyStatus.textContent = t('main.codeLength');
      return;
    }
    lobbyStatus.textContent = t('main.joining');
    try {
      const result = await joinLobby(code);
      goToLobby(result.code);
    } catch (err) {
      lobbyStatus.textContent = err instanceof Error ? err.message : String(err);
    }
  });

  // ================== Обучение (против бота) ==================
  const startTutorialBtn = document.getElementById('start-tutorial');
  const tutorialDifficultyEl = document.getElementById('tutorial-difficulty') as HTMLElement | null;
  const tutorialEasyBtn = document.getElementById('tutorial-easy');
  const tutorialHardBtn = document.getElementById('tutorial-hard');

  if (startTutorialBtn && tutorialDifficultyEl) {
    startTutorialBtn.addEventListener('click', () => {
      const isHidden = tutorialDifficultyEl.style.display === 'none';
      tutorialDifficultyEl.style.display = isHidden ? 'flex' : 'none';
    });
  }
  if (tutorialEasyBtn) {
    tutorialEasyBtn.addEventListener('click', () => {
      window.location.href = 'game/game.html?tutorial=1&difficulty=easy';
    });
  }
  if (tutorialHardBtn) {
    tutorialHardBtn.addEventListener('click', () => {
      window.location.href = 'game/game.html?tutorial=1&difficulty=hard';
    });
  }
});