import { MapView } from '../shared/mapview';
import type { SseEvent } from '../../shared/protocol';
import {
  createInitialState,
  toJSON,
  INITIAL_ECONOMY,
  INITIAL_TREASURY,
} from '../../shared/game';
import { t, initClientI18n, onLangChange, localizeServerMessage } from '../../shared/i18n/i18n';
import { initMapGallery } from './mapgallery';

const LOBBY_CODE: string | null =
    new URLSearchParams(location.search).get('code') ||
    sessionStorage.getItem('lobbyCode');

function requireEl<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Элемент #${id} не найден`);
    return el as T;
}

document.addEventListener('DOMContentLoaded', () => {

    // ================== Участники (SSE) ==================
    const codeDisplay = requireEl<HTMLSpanElement>('lobby-code-display');
    const countEl     = requireEl<HTMLSpanElement>('participants-count');
    const listEl      = requireEl<HTMLUListElement>('participants-list');

    codeDisplay.textContent = LOBBY_CODE || '—';

    // ================== Карта: UI-элементы ==================
    const loadMapBtn       = requireEl<HTMLButtonElement>('load-map');
    const mapFileInput     = requireEl<HTMLInputElement>('map-file');
    const mapStatus        = requireEl<HTMLDivElement>('map-status');
    const pickCountryBtn   = requireEl<HTMLButtonElement>('selection-mode');
	const startGameBtn     = requireEl<HTMLButtonElement>('start-game');
    const viewport         = requireEl<HTMLDivElement>('viewport');

    const mapView = new MapView(viewport);
    mapView.onStatus(text => { mapStatus.textContent = text; });
	 initClientI18n();

 // Кнопка галереи серверных карт — права те же, что у «Загрузить карту».
 initMapGallery({
     code: LOBBY_CODE ?? '',
     anchor: loadMapBtn,
     onStatus: (text) => { mapStatus.textContent = text; },
 });

 // Переключатель подписей экономик (по умолчанию включён).
 let showEconomies = true;
 const economyToggleBtn = document.createElement('button');
 economyToggleBtn.type = 'button';
 economyToggleBtn.id = 'economy-toggle';
 economyToggleBtn.textContent = '₵';
 economyToggleBtn.classList.add('active');
 pickCountryBtn.after(economyToggleBtn);

 function renderLobbyEconomies(): void {
     const info = mapView.loadedMapData?.info;
     if (!info) return;
     const byTile = new Map<number, { value: number }>();
     if (showEconomies) {
         const n = typeof info.tilecount === 'number' ? info.tilecount : info.colors.length;
         const eco = info.economies;
         for (let i = 0; i < n; i++) {
             const v = Array.isArray(eco) && typeof eco[i] === 'number' ? eco[i]! : INITIAL_ECONOMY;
             byTile.set(i, { value: Math.round(v) });
         }
     }
     mapView.setEconomies(byTile);
 }

 economyToggleBtn.addEventListener('click', () => {
     showEconomies = !showEconomies;
     economyToggleBtn.classList.toggle('active', showEconomies);
     renderLobbyEconomies();
 });

 function syncEconomyToggleLabel(): void {
     economyToggleBtn.title = t('lobby.economiesToggle');
     economyToggleBtn.setAttribute('aria-label', t('lobby.economiesToggle'));
     economyToggleBtn.setAttribute('aria-pressed', String(showEconomies));
 }
 syncEconomyToggleLabel();

 onLangChange(() => { renderParticipants(); renderStartButton(); syncEconomyToggleLabel(); });


    // ================== Состояние лобби (клиентская копия) ==================
    let myUsername: string | null = null;
	let lastHost: string | null = null;                // ← новое
    let lastParticipants: string[] = [];
    const countriesByUser = new Map<string, number>();   // username → tileId
    let pickingCountry = false;
    let lastMapVersion = -1;

    // ================== Рендер списка участников ==================
    function provinceColorHex(tileId: number): string | null {
        const info = mapView.loadedMapData?.info;
        if (!info || tileId < 0 || tileId >= info.colors.length) return null;
        const rgb = info.colors[tileId];
        return `#${rgb.toString(16).padStart(6, '0')}`;
    }

    function renderParticipants(): void {
        countEl.textContent = String(lastParticipants.length);
        listEl.innerHTML = '';
        for (const name of lastParticipants) {
            const li = document.createElement('li');

            const tileId = countriesByUser.get(name);
            const hex = tileId != null ? provinceColorHex(tileId) : null;
            if (hex) {
                const swatch = document.createElement('span');
                swatch.style.cssText =
                    'display:inline-block;width:10px;height:10px;' +
                    'border-radius:2px;margin-right:6px;vertical-align:middle;' +
                    'border:1px solid rgba(0,0,0,0.4);';
                swatch.style.background = hex;
                li.appendChild(swatch);
            }

            const label = tileId != null ? `${name} · #${tileId}` : name;
            li.appendChild(document.createTextNode(label));
            if (name === myUsername) {
                li.style.fontWeight = 'bold';
            }

            listEl.appendChild(li);
        }
    }

	function renderStartButton(): void {
  if (myUsername == null || !lastParticipants.length) {
    startGameBtn.style.display = '';
    startGameBtn.disabled = true;
    startGameBtn.textContent = t('lobby.start');
    startGameBtn.title = '';
    return;
  }
  if (myUsername !== lastHost) {
    startGameBtn.style.display = 'none';
    return;
  }
  startGameBtn.style.display = '';

  const info = mapView.loadedMapData?.info;
  if (!info) {
    startGameBtn.disabled = true;
    startGameBtn.textContent = t('lobby.start');
    startGameBtn.title = t('lobby.needMap');
    return;
  }

  const missing = lastParticipants.filter(u => !countriesByUser.has(u));
  if (missing.length > 0) {
    startGameBtn.disabled = true;
    startGameBtn.textContent = t('lobby.start');
    startGameBtn.title = t('lobby.waitingCountries', { names: missing.join(', ') });
    return;
  }

  startGameBtn.disabled = false;
  startGameBtn.textContent = t('lobby.start');
  startGameBtn.title = '';
}

    function repaintCountries(): void {
        const list = Array.from(countriesByUser.values()).map(tileId => ({ tileId }));
        mapView.setCountries(list);
    }

    // ================== Скачивание карты из лобби ==================
    async function downloadAndApplyMap(version: number): Promise<void> {
        if (!LOBBY_CODE) return;
        mapStatus.textContent = t('lobby.downloadingMap');
        try {
            const r = await fetch(`/lobby/${encodeURIComponent(LOBBY_CODE)}/map?v=${version}`);
            if (!r.ok) {
                mapStatus.textContent = t('map.downloadFailed', { status: r.status });
                return;
            }
            const blob = await r.blob();
            await mapView.loadFromBlob(blob);
            // Карта перерисована — восстановим оверлей стран и свотчи.
            repaintCountries();
            renderParticipants();
			renderStartButton();
            renderLobbyEconomies();
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            mapStatus.textContent = t('lobby.downloadError', { msg });
        }		
    }

    // ================== Выбор страны ==================
    async function postCountry(tileId: number | null): Promise<void> {
        if (!LOBBY_CODE) return;
        try {
            const r = await fetch(`/lobby/${encodeURIComponent(LOBBY_CODE)}/country`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tileId }),
            });
            if (!r.ok) {
                let msg = t('err.http', { status: r.status });
                try {
                    const j = await r.json() as { error?: string };
                    if (j && j.error) msg = localizeServerMessage(j.error);
                } catch { /* нет тела */ }
                mapStatus.textContent = msg;
                return;
            }
            const j = await r.json() as { success: boolean; tileId: number | null };
            mapStatus.textContent = j.tileId != null ? t('lobby.countrySelected', { id: j.tileId }) : t('lobby.countryCleared');
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            mapStatus.textContent = t('err.network', { msg });
        }
    }

    mapView.onTileClick((tileId) => {
        if (!pickingCountry) return;
        // Визуально снимаем белую подсветку «курсора» — выбор страны
        // показывается отдельным цветным оверлеем.
        mapView.clearSelection();
        void postCountry(tileId);
    });

    pickCountryBtn.addEventListener('click', () => {
        pickingCountry = !pickingCountry;
        mapView.setSelectionMode(pickingCountry ? 'tile' : 'none');
        pickCountryBtn.classList.toggle('active', pickingCountry);
    });

    // ================== Подключение к лобби (SSE) ==================
    let eventSource: EventSource | null = null;

    async function fetchMe(): Promise<string | null> {
        try {
            const r = await fetch('/me');
            if (!r.ok) return null;
            const j = await r.json() as { user?: { username?: string } };
            return j.user?.username ?? null;
        } catch {
            return null;
        }
    }

    async function initLobby(): Promise<void> {
        myUsername = await fetchMe();
        if (!myUsername) { location.href = '../index.html'; return; }

        if (!LOBBY_CODE) { location.href = '../index.html'; return; }

        try {
            const r = await fetch(`/lobby/${encodeURIComponent(LOBBY_CODE)}/join`, {
                method: 'POST'
            });
            if (!r.ok) {
                location.href = '../index.html';
                return;
            }
        } catch {
            location.href = '../index.html';
            return;
        }

        // Если игра уже началась — сразу в игру, не подключаемся к SSE лобби.
        try {
            const r = await fetch(`/lobby/${encodeURIComponent(LOBBY_CODE)}/whoami`);
            if (r.ok) {
                const who = await r.json() as { yourCountryIdx: number | null };
                if (who.yourCountryIdx !== null) {
                    location.href = `../game/game.html?code=${LOBBY_CODE}`;
                    return;
                }
            }
        } catch {
            // whoami не ответил — считаем, что игра не началась; SSE решит.
        }

        eventSource = new EventSource(`/lobby/${encodeURIComponent(LOBBY_CODE)}/events`);

        eventSource.onmessage = (e: MessageEvent<string>) => {
            let data: SseEvent;
            try {
                data = JSON.parse(e.data) as SseEvent;
            } catch (err) {
                console.error('Не удалось разобрать сообщение SSE:', err);
                return;
            }

            switch (data.type) {
                case 'participants':
                    lastParticipants = data.participants;
					lastHost = data.host;
                    renderParticipants();
					renderStartButton(); 
                    break;

                case 'mapVersion':
                    if (data.version !== lastMapVersion) {
                        lastMapVersion = data.version;
                        if (data.version > 0) {
                            void downloadAndApplyMap(data.version);
                        }
                    }
                    break;

                case 'countries': {
					countriesByUser.clear();
					for (const [u, t] of data.countries) {   // ← было Object.entries
						countriesByUser.set(u, t);
					}
					repaintCountries();
					renderParticipants();
					renderStartButton();                     // ← новое
					break;
				}

				case 'gameStart':
					location.href = `../game/game.html?code=${LOBBY_CODE}`;
					break;
                case 'turnStarted':
                case 'ordersBatch':
                case 'allReady':
                case 'turnResult':
                case 'hostChanged':
                case 'historyInfo':
                case 'renames':
				case 'countryColors':
				case 'endVoteState':
				case 'gameEnded':
                    // Лобби на игровые события пока не реагирует.
                    break;

                default: {
                    const _exhaustive: never = data;
                    console.warn('Неизвестное SSE-событие:', _exhaustive);
                }
            }
        };

        eventSource.onerror = () => {
            console.warn('SSE: соединение с лобби потеряно, попытка переподключения...');
        };

        window.addEventListener('beforeunload', () => {
            if (eventSource) eventSource.close();
        });
    }

    void initLobby();

    // ================== Кнопки ==================
    loadMapBtn.addEventListener('click', () => {
        mapFileInput.click();
    });

	startGameBtn.addEventListener('click', async () => {
	  if (!LOBBY_CODE) return;
	  const info = mapView.loadedMapData?.info;
	  if (!info) return;

	  // прим. 3: тот же порядок, что и на сервере в /start — сортировка
	  // по username. Гарантирует совпадение capitals[i] ↔ countryIdx=i.
	  const selected = [...countriesByUser.entries()]
		.sort((a, b) => a[0].localeCompare(b[0]));
	  const capitals = selected.map(([, tileId]) => tileId);

	  if (capitals.length === 0) return;

	  const tilecount = info.tilecount as number;
	  const neighbours = info.neighbours as number[][];
	  const economies = info.economies as number[] | undefined;
	  
	  let state;
	  try {
	  	state = createInitialState({
	  		tilecount,
	  		neighbours,
	  		capitals,
	  		startingEconomy: INITIAL_ECONOMY,
	  		startingTreasury: INITIAL_TREASURY,
	  		tileEconomies: economies,
	  	});
	  } catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		mapStatus.textContent = t('lobby.stateBuildError', { msg });
		return;
	  }

	  startGameBtn.disabled = true;
	  startGameBtn.textContent = t('lobby.starting');

	  try {
		const r = await fetch(`/lobby/${encodeURIComponent(LOBBY_CODE)}/start`, {
		  method: 'POST',
		  headers: { 'Content-Type': 'application/json' },
		  body: JSON.stringify({ state: toJSON(state) }),
		});
		if (!r.ok) {
		  let msg = t('err.http', { status: r.status });
		  try {
			const j = await r.json() as { error?: string };
			if (j && j.error) msg = localizeServerMessage(j.error);
		  } catch { /* нет тела */ }
		  mapStatus.textContent = msg;
		  startGameBtn.disabled = false;
		  startGameBtn.textContent = t('lobby.start');
		}
		// При успехе ждём gameStart по SSE.
	  } catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		mapStatus.textContent = t('err.network', { msg });
		startGameBtn.disabled = false;
		startGameBtn.textContent = t('lobby.start');
	  }
	});



    // ================== Загрузка архива → отправка в лобби ==================
    mapFileInput.addEventListener('change', async () => {
        if (!LOBBY_CODE) return;
        const file = mapFileInput.files?.[0];
        if (!file) return;

        if (!file.name.toLowerCase().endsWith('.spielmap')) {
            mapStatus.textContent = t('lobby.badExtension');
            mapFileInput.value = '';
            return;
        }

        mapStatus.textContent = t('lobby.uploadingMap');
        try {
            const r = await fetch(
                `/lobby/${encodeURIComponent(LOBBY_CODE)}/map`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body: file,
                }
            );
            if (!r.ok) {
                let msg = t('err.http', { status: r.status });
                try {
                    const j = await r.json() as { error?: string };
                    if (j && j.error) msg = localizeServerMessage(j.error);
                } catch { /* нет тела */ }
                mapStatus.textContent = msg;
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            mapStatus.textContent = t('err.network', { msg });
        } finally {
            mapFileInput.value = '';
        }
    });
});