import './style.css'
import { Game } from './game/Game'

const app = document.querySelector<HTMLDivElement>('#app')!

app.innerHTML = `
  <main class="game-shell">
    <div id="game-root" class="game-root" aria-label="Cidade 3D do jogo"></div>

    <header class="topbar">
      <a class="brand" href="#" aria-label="Most Wanted Car home">
        <span class="brand-mark">MWC</span>
        <span class="brand-copy"><strong>MOST WANTED CAR</strong><small>DISTRICT 01</small></span>
      </a>
      <div class="run-stats">
        <div class="stat level-stat"><span class="stat-label">NÍVEL</span><strong id="header-level-value">NV 1</strong></div>
        <div class="stat xp-stat">
          <span class="stat-label">XP</span>
          <strong id="header-xp-value">0 / 4.000 XP</strong>
          <div class="xp-bar-mini"><div id="header-xp-bar-fill" class="xp-bar-fill" style="width: 0%"></div></div>
        </div>
        <div class="stat cash-stat"><span class="stat-label">DINHEIRO</span><strong id="header-cash-value">$ 0</strong></div>
        <div class="stat time-stat"><span class="stat-label">TEMPO</span><strong id="header-time-value">00:00</strong></div>
      </div>
      <div class="topbar-actions">
        <div id="mobile-level-badge" class="mobile-level-badge"><span class="ml-label">NV</span><strong id="mobile-header-level-value">1</strong></div>
        <button id="status-button" class="mode-button status-btn" type="button" title="Ver Estatísticas e Missões do Piloto"><span class="btn-icon">📊</span><span class="btn-text"> STATUS</span></button>
        <button id="garage-btn" class="mode-button garage-btn" type="button" title="Abrir Garagem e Concessionária de Veículos"><span class="btn-icon">🚗</span><span class="btn-text"> GARAGEM</span></button>
        <button id="shop-btn" class="mode-button shop-btn" type="button" title="Abrir Loja de Upgrades, Pinturas e Peças"><span class="btn-icon">🏪</span><span class="btn-text"> LOJA</span></button>
        <button id="leaderboard-btn" class="mode-button leaderboard-btn" type="button" title="Ver Ranking Diário de XP e Dinheiro"><span class="btn-icon">🏆</span><span class="btn-text"> RANKING</span></button>
        <button id="settings-button" class="mode-button settings-btn" type="button" title="Configurações de FPS, Som e Gráficos"><span class="btn-icon">⚙️</span><span class="btn-text"> AJUSTES</span></button>
        <button id="auth-button" class="mode-button auth-btn" type="button" title="Login com Google / Play Games"><span class="btn-icon">👤</span><span class="btn-text"> CONECTAR</span></button>
        <button id="camera-button" class="mode-button" type="button" aria-pressed="false" aria-label="Câmera 3D traseira ativada; alternar para visão três quartos" title="Alternar câmera (C)">3D</button>
        <button id="pause-button" class="icon-button pause-button" type="button" aria-label="Pausar jogo" title="Pausar jogo (P / ESC)">❚❚</button>
      </div>
    </header>

    <section class="wanted-panel" aria-label="Nível de perseguição">
      <div class="wanted-heading"><span class="wanted-dot"></span><span>PROCURADO</span><strong id="wanted-label">NÍVEL 0 / 10</strong></div>
      <div id="wanted-meter" class="wanted-meter" aria-hidden="true"></div>
      <div class="wanted-note" id="wanted-note">Mantenha a cidade em alerta.</div>
      <div id="capture-meter" class="capture-meter"><div class="capture-heading"><span>RISCO DE DETENÇÃO</span><strong id="capture-label">0%</strong></div><div class="capture-track"><div id="capture-fill" class="capture-fill"></div></div></div>
    </section>

    <section class="mission-panel" id="mission-panel">
      <div class="panel-heading" id="mission-panel-header">
        <div class="heading-left"><span class="heading-icon">◆</span><span>CONTRATOS</span></div>
        <div class="contracts-tabs">
          <button id="contracts-tab-active" class="contracts-tab-btn active" type="button" title="Ver contratos ativos">ATIVAS (<span id="active-contracts-count">0</span>)</button>
          <button id="contracts-tab-completed" class="contracts-tab-btn" type="button" title="Ver missões concluídas">CONCLUÍDAS (<span id="completed-contracts-count">0</span>)</button>
        </div>
        <button id="contracts-toggle-btn" class="contracts-toggle-btn" type="button" aria-label="Ocultar contratos">▲</button>
      </div>
      <div id="mission-list" class="mission-list"></div>
    </section>

    <div class="speedometer" aria-label="Velocidade e status do veículo">
      <div class="speed-reading"><strong id="speed-value">000</strong><span>KM/H</span></div>
      <div class="speed-track"><div id="speed-fill" class="speed-fill"></div></div>
      <div class="speed-caption"><span>0</span><span>240</span></div>

      <div class="vehicle-energy-section">
        <div class="energy-info">
          <span class="energy-badge" id="energy-vehicle-kind">SEDAN</span>
          <span class="energy-label">ENERGIA</span>
          <strong id="energy-value">100%</strong>
        </div>
        <div class="energy-track"><div id="energy-fill" class="energy-fill"></div></div>
        <div class="energy-caption">
          <span id="energy-hits">0 / 15 BATIDAS</span>
          <span id="energy-status" class="energy-status-safe">100%</span>
        </div>
      </div>
    </div>

    <div id="minimap-shell" class="minimap-shell" role="region" aria-label="Minimapa da cidade" title="Clique ou pressione M para expandir">
      <canvas id="minimap-canvas" class="minimap-canvas" width="296" height="296"></canvas>
      <div class="minimap-compass">N</div>
      <div class="minimap-label">RADAR // GPS</div>
      <button id="minimap-toggle" class="minimap-toggle" type="button" aria-label="Expandir mapa" title="Expandir mapa (M)">⤢</button>
      <div class="minimap-header">
        <span class="minimap-title">MAPA DA CIDADE // GPS</span>
        <span class="minimap-sub">[M] OU CLIQUE PARA FECHAR</span>
      </div>
    </div>

    <div id="tanker-mission-panel" class="tanker-mission-panel hidden" aria-label="Missão do Caminhão Tanque">
      <div class="tanker-mission-header">
        <span class="tanker-mission-badge">⛽ CARGA INFLAMÁVEL</span>
        <span id="tanker-mission-stage" class="tanker-mission-stage">MISSÃO 1</span>
      </div>
      <div class="tanker-mission-body">
        <div class="tanker-timer-row">
          <span id="tanker-timer-label" class="tanker-timer-label">CRONÔMETRO:</span>
          <strong id="tanker-timer-val" class="tanker-timer-val">60.0s</strong>
        </div>
        <div class="tanker-timer-track">
          <div id="tanker-timer-fill" class="tanker-timer-fill" style="width: 100%"></div>
        </div>
        <div class="tanker-info-row">
          <span id="tanker-durability">RESISTÊNCIA: 4 / 4 COLISÕES</span>
          <span id="tanker-instruction" class="tanker-instruction">SOBREVIVA SEM EXPLODIR!</span>
        </div>
      </div>
    </div>

    <div id="bus-mission-panel" class="bus-mission-panel hidden" aria-label="Missão do Ônibus">
      <div class="bus-mission-header">
        <span class="bus-mission-badge">🚌 LINHA DE ÔNIBUS</span>
        <span id="bus-mission-stage" class="bus-mission-stage">TRANSPORTE DE PASSAGEIROS</span>
      </div>
      <div class="bus-mission-body">
        <div class="bus-timer-row">
          <span class="bus-timer-label">PASSAGEIROS EMBARCADOS:</span>
          <strong id="bus-count-val" class="bus-timer-val">0 / 6</strong>
        </div>
        <div class="bus-timer-track">
          <div id="bus-timer-fill" class="bus-timer-fill" style="width: 0%"></div>
        </div>
        <div class="bus-info-row">
          <span id="bus-nearest-dist">PRÓXIMO PASSAGEIRO: -- m</span>
          <span id="bus-instruction" class="bus-instruction">PASSE POR CIMA DA PESSOA!</span>
        </div>
      </div>
    </div>

    <div id="toast" class="toast" role="status" aria-live="polite"></div>

    <div id="water-timer-panel" class="water-timer-panel hidden" aria-label="Tempo de fôlego na água">
      <div class="water-timer-header">
        <span class="water-timer-badge">🌊 EM ÁGUA PROFUNDA</span>
        <span class="water-timer-title">SAIA DO RIO!</span>
      </div>
      <div class="water-timer-body">
        <div class="water-timer-row">
          <span class="water-timer-label">FÔLEGO RESTANTE:</span>
          <strong id="water-timer-val" class="water-timer-val">30.0s</strong>
        </div>
        <div class="water-timer-track">
          <div id="water-timer-fill" class="water-timer-fill" style="width: 100%"></div>
        </div>
      </div>
    </div>

    <div id="kingkong-mission-panel" class="kingkong-mission-panel hidden" aria-label="Missões do Avião Bimotor">
      <div class="kingkong-mission-header">
        <span class="kingkong-mission-badge">🛩️ AVIÃO BIMOTOR</span>
        <span id="kingkong-mission-stage" class="kingkong-mission-stage">NO ARRANHA-CÉU</span>
      </div>
      <div class="kingkong-mission-body">
        <div class="kingkong-mission-item">
          <div class="kingkong-timer-row">
            <span class="kingkong-timer-label">⭕ MISSÃO 1: CÍRCULOS FLUTUANTES (CÉUS)</span>
            <strong id="plane-rings-val" class="kingkong-timer-val" style="color: #38bdf8; font-size: 13px;">0 / 7</strong>
          </div>
          <div class="kingkong-timer-track">
            <div id="plane-rings-fill" class="kingkong-timer-fill" style="width: 0%; background: linear-gradient(90deg, #0284c7, #38bdf8); box-shadow: 0 0 8px rgba(56, 189, 248, 0.5);"></div>
          </div>
        </div>
        <div class="kingkong-mission-item">
          <div class="kingkong-timer-row">
            <span class="kingkong-timer-label">🦍 MISSÃO 2: CHEFÃO KING KONG (PRÉDIO)</span>
            <strong id="kingkong-hp-val" class="kingkong-timer-val" style="font-size: 13px;">50 / 50 HP</strong>
          </div>
          <div class="kingkong-timer-track">
            <div id="kingkong-timer-fill" class="kingkong-timer-fill" style="width: 100%;"></div>
          </div>
        </div>
        <div class="kingkong-info-row">
          <span id="kingkong-dist-info">DISTÂNCIA KONG: -- m</span>
          <span id="kingkong-instruction" class="kingkong-instruction">PASSE PELOS CÍRCULOS OU ATIRE NO KONG! [F]</span>
        </div>
      </div>
    </div>

    <div id="monster-mission-panel" class="monster-mission-panel hidden" aria-label="Missões do Monster Truck Cyber">
      <div class="monster-mission-header">
        <div class="monster-header-left">
          <span class="monster-mission-badge">🛻 MONSTER TRUCK</span>
          <span id="monster-mode-label" class="monster-mode-label">MODO 4X4</span>
        </div>
        <button id="monster-panel-transform-btn" class="monster-quick-transform-btn" type="button" title="Transformar [T]">🤖 TRANSFORMAR [T]</button>
      </div>
      <div class="monster-mission-body">
        <div class="monster-mission-item">
          <div class="monster-row">
            <span class="monster-label">🚗 MISSÃO 1: ESMAGAR 10 CARROS</span>
            <strong id="monster-crush-val" class="monster-val">0 / 10</strong>
          </div>
          <div class="monster-track">
            <div id="monster-crush-fill" class="monster-fill crush" style="width: 0%"></div>
          </div>
        </div>
        <div class="monster-mission-item">
          <div class="monster-row">
            <span class="monster-label">🦍 MISSÃO 2: ATIRAR NO KING KONG (ARRANHA-CÉU)</span>
            <strong id="monster-kong-val" class="monster-val">50 / 50 HP</strong>
          </div>
          <div class="monster-track">
            <div id="monster-kong-fill" class="monster-fill kong" style="width: 100%"></div>
          </div>
        </div>
        <div class="monster-info-row">
          <span id="monster-dist-info">DISTÂNCIA DO KONG: -- m</span>
          <span id="monster-instruction" class="monster-instruction">ESMAGUE CARROS OU TRANSFORME EM ROBÔ! [T]</span>
        </div>
      </div>
    </div>

    <div id="hauler-mission-panel" class="hauler-mission-panel hidden" aria-label="Missão do Caminhão Cegonha">
      <div class="hauler-mission-header">
        <div class="hauler-header-left">
          <span class="hauler-mission-badge">🚚 CAMINHÃO CEGONHA</span>
          <span class="hauler-mode-label">RESGATE</span>
        </div>
      </div>
      <div class="hauler-mission-body">
        <div class="hauler-mission-item">
          <div class="hauler-row">
            <span class="hauler-label">🚗 RECOLHER CARROS PARADOS:</span>
            <strong id="hauler-collected-val" class="hauler-val">0 / 5</strong>
          </div>
          <div class="hauler-track">
            <div id="hauler-collected-fill" class="hauler-fill" style="width: 0%"></div>
          </div>
        </div>
        <div class="hauler-info-row">
          <span id="hauler-dist-info">PRÓXIMO CARRO: -- m</span>
          <span id="hauler-instruction" class="hauler-instruction">APROXIME-SE DO CARRO COM A RAMPA!</span>
        </div>
      </div>
    </div>

    <!-- CORRIDA DE RALLY NAS DUNAS (6 CARROS) -->
    <div id="rally-race-panel" class="rally-race-panel hidden" aria-label="Corrida de Rally das Dunas">
      <div class="rally-race-header">
        <span class="rally-race-badge">🏎️ RALLY DAS DUNAS</span>
        <span id="rally-race-stage" class="rally-race-stage">6 CARROS NA PISTA</span>
      </div>
      <div class="rally-race-body">
        <div class="rally-race-item">
          <div class="rally-row">
            <span class="rally-label">POSIÇÃO NA CORRIDA:</span>
            <strong id="rally-position-val" class="rally-val" style="color: #facc15; font-size: 14px;">1º / 6</strong>
          </div>
        </div>
        <div class="rally-race-item">
          <div class="rally-row">
            <span class="rally-label">VOLTA:</span>
            <strong id="rally-lap-val" class="rally-val" style="color: #38bdf8; font-size: 14px;">VOLTA 1 / 3</strong>
          </div>
        </div>
        <div class="rally-info-row">
          <span id="rally-tip-info" class="rally-tip-info" style="color: #fbbf24; font-size: 8.5px; font-weight: 700;">⚡ COLETE TURBOS E CRUZE OS ARCOS DE PONTUAÇÃO!</span>
        </div>
      </div>
    </div>

    <!-- RALLY COUNTDOWN OVERLAY (3, 2, 1, LARGADA!) -->
    <div id="rally-countdown" class="rally-countdown hidden" aria-live="assertive">
      <div class="countdown-tag">🏁 RALLY NAS DUNAS</div>
      <div id="countdown-val" class="countdown-val">3</div>
    </div>

    <!-- RALLY RESULT BANNER (VITÓRIA / MISSÃO CONCLUÍDA OU DERROTA / MISSÃO FRACASSADA) -->
    <div id="rally-result-banner" class="rally-result-banner hidden" role="alert">
      <div id="rally-result-title" class="rally-result-title">🏆 VITÓRIA! MISSÃO CONCLUÍDA!</div>
      <div id="rally-result-subtitle" class="rally-result-subtitle">Você terminou em 1º lugar!</div>
      <div class="rally-result-actions" style="margin-top: 10px; display: flex; gap: 8px; justify-content: center;">
        <button id="rally-replay-btn" class="rally-replay-btn" type="button" style="background: #10b981; color: #fff; border: none; padding: 7px 14px; font-weight: 800; border-radius: 4px; cursor: pointer; font-size: 11px;">🔄 CORRER NOVAMENTE</button>
        <button id="rally-close-btn" class="rally-close-btn" type="button" style="background: rgba(255,255,255,0.18); color: #fff; border: 1px solid rgba(255,255,255,0.3); padding: 7px 12px; font-weight: 700; border-radius: 4px; cursor: pointer; font-size: 11px;">FECHAR</button>
      </div>
    </div>

    <!-- MISSÃO DE TÁXI / CORRIDA MALUCA (GTA VICE CITY / SAN ANDREAS) -->
    <div id="taxi-mission-panel" class="taxi-mission-panel hidden" aria-label="Missão de Táxi">
      <div class="taxi-mission-header">
        <div class="taxi-header-left">
          <span class="taxi-mission-badge">🚕 TÁXI // CORRIDA MALUCA</span>
          <span id="taxi-stage-label" class="taxi-stage-label">PROCURANDO PASSAGEIRO</span>
        </div>
      </div>
      <div class="taxi-mission-body">
        <div class="taxi-mission-item">
          <div class="taxi-row">
            <span class="taxi-label" id="taxi-dest-label">📍 DESTINO: AGUARDANDO</span>
            <strong id="taxi-timer-val" class="taxi-val">50.0s</strong>
          </div>
          <div class="taxi-track">
            <div id="taxi-timer-fill" class="taxi-fill" style="width: 100%"></div>
          </div>
        </div>
        <div class="taxi-info-row">
          <span id="taxi-tip-val">💰 GORJETA: $ 1.000</span>
          <span id="taxi-dist-val">DISTÂNCIA: -- m</span>
        </div>
        <div class="taxi-instruction" id="taxi-instruction">PARE JUNTO AO PASSAGEIRO NA CALÇADA!</div>
      </div>
    </div>

    <!-- CARRO-BOMBA / VELOCIDADE MÁXIMA (GTA III MIKE LIPS / SPEED) -->
    <div id="bomb-mission-panel" class="bomb-mission-panel hidden" aria-label="Missão Carro-Bomba">
      <div class="bomb-mission-header">
        <span class="bomb-mission-badge">💣 CARRO-BOMBA</span>
        <span class="bomb-speed-target">MIN: 75 KM/H</span>
      </div>
      <div class="bomb-mission-body">
        <div class="bomb-row">
          <span class="bomb-label">VELOCIDADE:</span>
          <strong id="bomb-speed-val" class="bomb-val">0 KM/H</strong>
        </div>
        <div class="bomb-track">
          <div id="bomb-speed-fill" class="bomb-fill" style="width: 0%"></div>
        </div>
        <div class="bomb-timer-row">
          <span>TEMPO SOBREVIVÊNCIA:</span>
          <strong id="bomb-countdown-val">45.0s</strong>
        </div>
        <div id="bomb-warning-box" class="bomb-warning-box hidden">
          ⚠️ VELOCIDADE BAIXA! DETONAÇÃO EM <span id="bomb-grace-val">3.0s</span>!
        </div>
      </div>
    </div>

    <!-- MODO FÚRIA / RAMPAGE (GTA 2 / GTA VICE CITY) -->
    <div id="rampage-mission-panel" class="rampage-mission-panel hidden" aria-label="Modo Fúria Rampage">
      <div class="rampage-mission-header">
        <span class="rampage-mission-badge">💀 MODO FÚRIA // RAMPAGE</span>
        <strong id="rampage-timer-val" class="rampage-timer">60s</strong>
      </div>
      <div class="rampage-mission-body">
        <div class="rampage-row">
          <span class="rampage-label">🚓 VIATURAS DESTRUÍDAS:</span>
          <strong id="rampage-count-val" class="rampage-val">0 / 15</strong>
        </div>
        <div class="rampage-track">
          <div id="rampage-fill" class="rampage-fill" style="width: 0%"></div>
        </div>
        <div class="rampage-hint">ESMAGUE 15 VIATURAS POLICIAIS EM 60 SEGUNDOS!</div>
      </div>
    </div>

    <!-- ARENA ZUMBI & MONSTROS (MISSÃO DE SOBREVIVÊNCIA DE 4 PRÉDIOS) -->
    <div id="zombie-mission-panel" class="zombie-mission-panel hidden" aria-label="Arena Zumbi e Monstros">
      <div class="zombie-mission-header">
        <div class="zombie-header-left">
          <span class="zombie-mission-badge">☣️ ARENA ZUMBI</span>
          <span id="zombie-wave-label" class="zombie-wave-label">ONDA 1/4</span>
        </div>
        <button id="zombie-exit-btn" class="zombie-exit-btn" type="button" title="Sair da arena">SAIR ✕</button>
      </div>
      <div class="zombie-mission-body">
        <div class="zombie-stats-grid">
          <div class="zombie-stat-col">
            <span class="zombie-stat-title">VIDAS DO PALITO:</span>
            <div id="zombie-hearts-container" style="font-size: 15px; letter-spacing: 2px;">❤️❤️❤️</div>
            <strong id="zombie-hp-val" style="font-size: 9px; opacity: 0.85;">3 / 3 VIDAS</strong>
          </div>
          <div class="zombie-stat-col">
            <span class="zombie-stat-title">XP DOS 3 CARDS:</span>
            <div class="zombie-xp-track">
              <div id="zombie-xp-fill" class="zombie-xp-fill" style="width: 0%"></div>
            </div>
            <strong id="zombie-xp-val">0 / 5 ABATES</strong>
          </div>
        </div>
        <div class="zombie-info-footer">
          <span id="zombie-weapon-label">🔫 ARMA: REVÓLVER</span>
          <span id="zombie-kills-label">💀 ABATES: 0</span>
        </div>
      </div>
    </div>

    <!-- BANNER DE RESULTADO DA ARENA ZUMBI (VITÓRIA OU FRACASSO) -->
    <div id="zombie-result-banner" class="zombie-result-banner hidden" role="alert" style="position: absolute; top: 22%; left: 50%; transform: translateX(-50%); background: rgba(15, 23, 42, 0.95); border: 2px solid #ef4444; border-radius: 8px; padding: 18px 26px; text-align: center; color: #fff; z-index: 120; box-shadow: 0 0 30px rgba(0,0,0,0.85); min-width: 300px; pointer-events: auto;">
      <div id="zombie-result-title" style="font-size: 16px; font-weight: 900; color: #22c55e; margin-bottom: 6px;">🏆 VITÓRIA! SOBREVIVENTE DA ARENA!</div>
      <div id="zombie-result-subtitle" style="font-size: 11px; opacity: 0.9; margin-bottom: 14px;">Você completou as 4 ondas de ataque!</div>
      <div style="display: flex; gap: 8px; justify-content: center; flex-wrap: wrap;">
        <button id="zombie-replay-btn" type="button" style="background: #22c55e; color: #000; border: none; padding: 8px 14px; font-weight: 800; border-radius: 4px; cursor: pointer; font-size: 11px;">🔄 JOGAR NOVAMENTE</button>
        <button id="zombie-replay-hard-btn" type="button" style="background: #ef4444; color: #fff; border: none; padding: 8px 14px; font-weight: 800; border-radius: 4px; cursor: pointer; font-size: 11px;">🔥 MODO DIFÍCIL (10 ONDAS)</button>
        <button id="zombie-result-exit-btn" type="button" style="background: rgba(255,255,255,0.2); color: #fff; border: 1px solid rgba(255,255,255,0.4); padding: 8px 14px; font-weight: 700; border-radius: 4px; cursor: pointer; font-size: 11px;">SAIR DA ARENA</button>
      </div>
    </div>

    <!-- BANNER DE ENTRADA NA ARENA ZUMBI -->
    <div id="zombie-arena-prompt" class="zombie-arena-prompt hidden">
      <div class="zombie-prompt-icon">☣️</div>
      <div class="zombie-prompt-text">
        <strong>ARENA DE SOBREVIVÊNCIA ZUMBI (4 PRÉDIOS)</strong>
        <span>ESCOLHA O NÍVEL DE DIFICULDADE:</span>
      </div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <button id="zombie-start-easy-btn" class="primary-button zombie-start-btn" type="button" style="background: #22c55e; border-color: #4ade80;">🟢 FÁCIL (5 ONDAS)</button>
        <button id="zombie-start-hard-btn" class="primary-button zombie-start-btn" type="button" style="background: #ef4444; border-color: #f87171;">🔥 DIFÍCIL (10 ONDAS)</button>
        <button id="zombie-start-btn" class="primary-button zombie-start-btn hidden" type="button">INICIAR [E]</button>
      </div>
    </div>

    <!-- CORRIDA CONTRA O TEMPO (3 ETAPAS PELAS RUAS COM ARCOS E CRONÔMETRO) -->
    <div id="time-trial-panel" class="time-trial-panel hidden" aria-label="Corrida Contra o Tempo">
      <div class="time-trial-header">
        <div class="time-trial-header-left">
          <span class="time-trial-badge">⏱️ CORRIDA CONTRA O TEMPO</span>
          <span id="time-trial-stage-label" class="time-trial-stage-label">ETAPA 1/3</span>
        </div>
      </div>
      <div class="time-trial-body">
        <div class="time-trial-timer-row">
          <span class="time-trial-timer-label">CRONÔMETRO REGRESSIVO:</span>
          <strong id="time-trial-timer-val" class="time-trial-timer-val">35.0s</strong>
        </div>
        <div class="time-trial-track">
          <div id="time-trial-fill" class="time-trial-fill" style="width: 100%"></div>
        </div>
        <div id="time-trial-turn-box" class="time-trial-turn-box hidden" aria-live="polite">
          <span id="time-trial-turn-arrow" class="time-trial-turn-arrow">⬅️</span>
          <div class="time-trial-turn-info">
            <strong id="time-trial-turn-text">DOBRE À ESQUERDA</strong>
            <small id="time-trial-turn-dist">NO CRUZAMENTO (18m)</small>
          </div>
        </div>
        <div class="time-trial-hint" id="time-trial-hint">SIGA A LINHA NO CHÃO DAS RUAS ATÉ O PRÓXIMO ARCO!</div>
      </div>
    </div>

    <!-- BANNER DE RESULTADO DA CORRIDA CONTRA O TEMPO -->
    <div id="time-trial-result-banner" class="time-trial-result-banner hidden" role="alert">
      <div id="time-trial-result-title" class="time-trial-result-title">🏆 VITÓRIA! CORRIDA CONCLUÍDA!</div>
      <div id="time-trial-result-subtitle" class="time-trial-result-subtitle">Você completou as 3 etapas contra o relógio no trânsito!</div>
      <button id="time-trial-close-banner-btn" type="button" class="time-trial-banner-btn">FECHAR</button>
    </div>

    <!-- AUTH MODAL (LOGIN COM GOOGLE & PLAY GAMES & BANCO USERS.TS) -->
    <div id="auth-modal" class="auth-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Login de Jogador">
      <div class="auth-card">
        <div class="title-kicker" id="auth-modal-kicker"><span></span> CONEXÃO DE JOGADOR & NUVEM</div>
        <h2 id="auth-modal-title">PERFIL DO PILOTO</h2>
        
        <div id="profile-card-section" class="profile-card-section">
          <div class="profile-header-row">
            <span class="profile-user-name" id="profile-user-name">ANÔNIMO</span>
            <span class="sync-badge sync-badge-guest" id="profile-sync-badge">⚪ Anônimo</span>
          </div>
          <div class="profile-stats-grid">
            <div class="profile-stat-box"><span id="profile-stat-level-label">NÍVEL ATUAL</span><strong id="profile-level-val">Nível 1</strong></div>
            <div class="profile-stat-box"><span id="profile-stat-xp-label">XP TOTAL</span><strong id="profile-xp-val">0 XP</strong></div>
            <div class="profile-stat-box"><span id="profile-stat-cash-label">SALDO EM NUVEM</span><strong id="profile-cash-val">$ 0</strong></div>
            <div class="profile-stat-box"><span id="profile-stat-record-label">RECORDE DISTÂNCIA</span><strong id="profile-highscore-val">0 m</strong></div>
          </div>
        </div>

        <div id="guest-warning-banner" class="guest-warning-banner">
          ⚠️ <b>Modo Anônimo:</b> Seus níveis, XP, dinheiro e missões só são salvos na nuvem quando você se autenticar com o <b>Google</b> ou <b>Play Games</b>. Conecte-se abaixo para salvar e sincronizar seu progresso entre dispositivos!
        </div>
        
        <div class="auth-buttons-list" id="auth-buttons-list">
          <button id="google-sign-in-btn" class="auth-provider-btn google-btn" type="button">
            <svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.15z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.24v3.15C3.26 21.36 7.33 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.24C.45 8.15 0 9.92 0 12s.45 3.85 1.24 5.42l4.04-3.15z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.24 6.58l4.04 3.15c.95-2.83 3.6-4.98 6.72-4.98z"/></svg>
            <span id="google-sign-in-label">Entrar com Google</span>
          </button>
          
          <button id="playgames-sign-in-btn" class="auth-provider-btn playgames-btn" type="button">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="#00C853"><path d="M21.58 16.09l-1.09-7.66C20.25 6.64 18.72 5 16.89 5H7.11C5.28 5 3.75 6.64 3.51 8.43l-1.09 7.66C2.18 17.84 3.57 19 5.1 19c.77 0 1.51-.31 2.05-.85L9.4 16h5.2l2.25 2.15c.54.54 1.28.85 2.05.85 1.53 0 2.92-1.16 2.68-2.91zM9 13H8v1c0 .55-.45 1-1 1s-1-.45-1-1v-1H5c-.55 0-1-.45-1-1s.45-1 1-1h1V9c0-.55.45-1 1-1s1 .45 1 1v1h1c.55 0 1 .45 1 1s-.45 1-1 1zm6-1.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm2.5 3c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg>
            <span id="playgames-sign-in-label">Login com Google Play Games</span>
          </button>
        </div>

        <div id="auth-status-msg" class="auth-status-msg">Conecte-se para salvar contratos e ranking no Firebase Firestore.</div>

        <button id="sync-now-btn" class="secondary-button sync-now-btn hidden" type="button">🔄 SINCRONIZAR COM FIRESTORE AGORA</button>
        <button id="sign-out-btn" class="secondary-button signout-btn hidden" type="button">🚪 DESCONECTAR DA CONTA</button>
        <button id="close-auth-modal-btn" class="secondary-button" type="button" style="margin-top: 10px;">FECHAR PAINEL</button>
      </div>
    </div>

    <!-- STATUS MODAL -->
    <div id="status-modal" class="status-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Status do Piloto">
      <div class="settings-card" style="text-align: center;">
        <div class="title-kicker"><span></span> TELEMETRIA & ESTATÍSTICAS</div>
        <h2 style="font-size: 24px; color: #facc15; margin: 6px 0 16px;">📊 STATUS DO PILOTO</h2>
        
        <div class="status-grid" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin: 16px 0; text-align: left;">
          <div class="stat-card" style="background: rgba(255,255,255,0.05); padding: 12px 14px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px;">
            <span class="stat-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 4px;">NÍVEL DO PILOTO</span>
            <strong id="status-level-value" style="font: 700 22px/1.1 var(--mono); color: #ff5d31;">NV 1</strong>
            <div style="margin-top: 8px;">
              <span id="status-xp-value" style="font: 500 10px var(--mono); color: #94a3b8; display: block; margin-bottom: 3px;">0 / 150 XP</span>
              <div class="xp-bar-mini" style="height: 5px; background: rgba(255,255,255,0.15); border-radius: 3px; overflow: hidden;">
                <div id="status-xp-bar-fill" class="xp-bar-fill" style="width: 0%; height: 100%; background: #ff5d31; transition: width 0.3s ease;"></div>
              </div>
            </div>
          </div>

          <div class="stat-card" style="background: rgba(255,255,255,0.05); padding: 12px 14px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px;">
            <span class="stat-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 4px;">DINHEIRO ACUMULADO</span>
            <strong id="status-cash-value" style="font: 700 22px/1.1 var(--mono); color: #f7bf4a;">$ 0</strong>
            <small style="display: block; font-size: 10px; color: #64748b; margin-top: 8px;">Saldo para compra e tunagem de carros</small>
          </div>

          <div class="stat-card" style="background: rgba(255,255,255,0.05); padding: 12px 14px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px;">
            <span class="stat-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 4px;">DISTÂNCIA PERCORRIDA</span>
            <strong id="status-distance-value" style="font: 700 22px/1.1 var(--mono); color: #38bdf8;">0 m</strong>
            <small style="display: block; font-size: 10px; color: #64748b; margin-top: 8px;">Distância nesta perseguição</small>
          </div>

          <div class="stat-card" style="background: rgba(255,255,255,0.05); padding: 12px 14px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px;">
            <span class="stat-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 4px;">TEMPO DE SOBREVIVÊNCIA</span>
            <strong id="status-time-value" style="font: 700 22px/1.1 var(--mono); color: #4ade80;">00:00</strong>
            <small style="display: block; font-size: 10px; color: #64748b; margin-top: 8px;">Tempo em fuga ativa</small>
          </div>
        </div>

        <!-- LISTA COM TODAS AS MISSÕES DO JOGO (CONCLUÍDAS NO INÍCIO) -->
        <div class="status-missions-section" style="margin-top: 16px; text-align: left; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 14px 16px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 6px;">
            <span style="font: 700 11px var(--mono); color: #facc15; letter-spacing: .08em;">📜 TODAS AS MISSÕES & CONTRATOS DO JOGO</span>
            <span id="status-missions-counter" style="font: 700 11px var(--mono); color: #4ade80;">0 CONCLUÍDAS</span>
          </div>
          <div id="status-missions-list" class="status-missions-list" style="max-height: 250px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px;">
            <!-- Renderizado dinamicamente via TypeScript -->
          </div>
        </div>

        <!-- Elementos ocultos para retrocompatibilidade de seletores de estatísticas -->
        <span id="level-value" class="hidden" style="display:none;"></span>
        <span id="xp-value" class="hidden" style="display:none;"></span>
        <div id="xp-bar-fill" class="hidden" style="display:none;"></div>
        <span id="distance-value" class="hidden" style="display:none;"></span>
        <span id="time-value" class="hidden" style="display:none;"></span>
        <span id="cash-value" class="hidden" style="display:none;"></span>

        <button id="close-status-btn" class="primary-button" type="button" style="margin-top: 16px; width: 100%;">FECHAR ✕</button>
      </div>
    </div>

    <!-- CONFIGURAÇÕES MODAL -->
    <div id="settings-modal" class="settings-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Ajustes Gráficos">
      <div class="settings-card" style="text-align: center;">
        <div class="title-kicker"><span></span> PERFORMANCE & VÍDEO</div>
        <h2 style="font-size: 24px; color: #facc15; margin: 6px 0 14px;">⚙️ AJUSTES</h2>
        
        <div class="settings-group" style="margin-top: 16px; text-align: left;">
          <label id="sound-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">ÁUDIO & EFEITOS SONOROS</label>
          <div class="settings-options" id="sound-options-container" style="display: flex; gap: 8px; margin-bottom: 6px;">
            <button id="sound-button" class="settings-option-btn active" type="button" style="flex: 1; height: 36px;" aria-label="Ativar ou desativar som">🔊 SOM: ATIVADO</button>
          </div>
          <span id="sound-settings-help" class="settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Ative ou silencie os efeitos de aceleração, colisões, sirenes policiais e turbos.</span>
        </div>

        <div class="settings-group" style="margin-top: 16px; text-align: left;">
          <label id="fps-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">LIMITAR TAXA DE QUADROS (FPS)</label>
          <div class="settings-options" id="fps-options-container" style="display: flex; gap: 8px; margin-bottom: 6px;">
            <button class="settings-option-btn active" data-fps="30" type="button">30 FPS</button>
            <button class="settings-option-btn" data-fps="60" type="button">60 FPS</button>
            <button class="settings-option-btn" data-fps="90" type="button">90 FPS</button>
            <button class="settings-option-btn" data-fps="120" type="button">120 FPS</button>
          </div>
          <span id="fps-settings-help" class="settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Nota: O jogo sempre inicia no menor FPS (30) para economizar bateria/energia.</span>
        </div>

        <div class="settings-group" style="margin-top: 20px; text-align: left;">
          <label id="shadow-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">SOMBRAS PROJETADAS</label>
          <div class="settings-options" id="shadow-options-container" style="display: flex; gap: 8px; margin-bottom: 6px;">
            <button class="settings-option-btn active" data-shadow="true" type="button">COM SOMBRAS</button>
            <button class="settings-option-btn" data-shadow="false" type="button">SEM SOMBRAS</button>
          </div>
          <span id="shadow-settings-help" class="settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Desative as sombras projetadas se o jogo apresentar travamento.</span>
        </div>

        <div class="settings-group" style="margin-top: 20px; text-align: left;">
          <label id="accel-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">ACELERAÇÃO AUTOMÁTICA</label>
          <div class="settings-options" id="accel-options-container" style="display: flex; gap: 8px; margin-bottom: 6px;">
            <button class="settings-option-btn" data-accel="true" type="button">LIGADA</button>
            <button class="settings-option-btn active" data-accel="false" type="button">DESLIGADA</button>
          </div>
          <span id="accel-settings-help" class="settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Acelera de forma automática quando você não estiver freando ou dando ré.</span>
        </div>

        <div class="settings-group" style="margin-top: 20px; text-align: left;">
          <label id="control-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">MODO DE DIREÇÃO NO CELULAR</label>
          <div class="settings-options" id="control-options-container" style="display: flex; gap: 8px; margin-bottom: 6px; flex-wrap: wrap;">
            <button class="settings-option-btn active" data-controls-mode="joystick" type="button">🕹️ JOYSTICK REDONDO</button>
            <button class="settings-option-btn" data-controls-mode="tilt" type="button">📱 INCLINAÇÃO (SENSOR)</button>
            <button class="settings-option-btn" data-controls-mode="touch" type="button">👆 TOQUE ESQ / DIR</button>
          </div>
          <span id="control-settings-help" class="settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Escolha entre o joystick redondo com as 4 setas, sensor de inclinação do aparelho (giroscópio) ou toques nas laterais esquerda e direita da tela.</span>
        </div>

        <div class="settings-group" style="margin-top: 20px; text-align: left;">
          <label id="graphics-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">MODO DE DESIGN GRÁFICO</label>
          <div class="settings-options" id="graphics-options-container" style="display: flex; gap: 8px; margin-bottom: 6px;">
            <button class="settings-option-btn" data-graphics="low" type="button">BAIXA</button>
            <button class="settings-option-btn active" data-graphics="medium" type="button">MÉDIA</button>
            <button class="settings-option-btn" data-graphics="high" type="button">ALTA</button>
            <button class="settings-option-btn" data-graphics="ultra" type="button" style="color: #ec4899; font-weight: 700;">ULTRA ⚡</button>
          </div>
          <span class="settings-help" id="graphics-settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Baixa: Low Poly otimizado. Média: Greeble clássico. Alta: High Poly + SSAO. Ultra ⚡: Iluminação PBR HD (DirectionalLight + Hemisphere/Ambient), Oclusão Ambiental SSAO nos cantos dos blocos (Minecraft / MagicaVoxel), Path Tracing em tempo real (three-gpu-pathtracer) e Ciclo Dia/Noite (20 min).</span>
        </div>

        <div class="settings-group" style="margin-top: 20px; text-align: left;">
          <label id="interface-mode-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">MODO DA INTERFACE PRINCIPAL</label>
          <div class="settings-options" id="interface-options-container" style="display: flex; gap: 8px; margin-bottom: 6px;">
            <button class="settings-option-btn active" data-ui-mode="default" type="button">🖥️ INTERFACE ATUAL</button>
            <button class="settings-option-btn" data-ui-mode="compact" type="button">✨ INTERFACE COMPACTA</button>
          </div>
          <span class="settings-help" id="interface-mode-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Atual (padrão): exibe todos os painéis, contratos, dicas e botões na interface principal. Compacta: oculta painéis secundários e botões extras para deixar a visão da cidade mais limpa.</span>
        </div>

        <div class="settings-group" style="margin-top: 20px; text-align: left;">
          <label id="lang-settings-label" class="settings-label" style="display: block; font: 700 9px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 8px;">IDIOMA DO JOGO // GAME LANGUAGE</label>
          <div class="settings-options" id="lang-options-container" style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
            <button class="settings-option-btn" data-lang="pt" type="button">🇧🇷 PORTUGUÊS</button>
            <button class="settings-option-btn" data-lang="en" type="button">🇺🇸 ENGLISH</button>
            <button class="settings-option-btn" data-lang="ru" type="button">🇷🇺 РУССКИЙ</button>
            <button class="settings-option-btn" data-lang="zh" type="button">🇨🇳 中文</button>
          </div>
          <span class="settings-help" id="lang-settings-help" style="display: block; font-size: 10px; color: #64748b; margin-top: 4px;">Escolha o idioma dos textos do jogo / Choose the game language.</span>
        </div>

        <button id="close-settings-btn" class="primary-button" type="button" style="margin-top: 24px; width: 100%;">CONFIRMAR E SALVAR</button>
      </div>
    </div>

    <!-- DAILY LEADERBOARD MODAL (RANKING DIÁRIO DE XP & DINHEIRO) -->
    <div id="leaderboard-modal" class="leaderboard-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Ranking Diário">
      <div class="leaderboard-card">
        <div class="title-kicker"><span></span> CLASSIFICAÇÃO // TEMPORADA DIÁRIA</div>
        <h2>🏆 RANKING DIÁRIO</h2>
        <p class="intro-copy" id="leaderboard-date-label">Top pilotos de hoje</p>

        <div class="leaderboard-tabs">
          <button id="lb-tab-xp" class="lb-tab-btn active" type="button">⭐ MAIS XP HOJE</button>
          <button id="lb-tab-cash" class="lb-tab-btn" type="button">💰 MAIS DINHEIRO HOJE</button>
        </div>

        <div id="leaderboard-my-rank-box" class="leaderboard-my-rank-box">
          <span class="my-rank-label">SUA PONTUAÇÃO HOJE:</span>
          <strong id="leaderboard-my-stat-val">0 XP</strong>
        </div>

        <div class="leaderboard-table-header">
          <span>POS</span>
          <span>PILOTO</span>
          <span>NÍVEL</span>
          <span id="lb-col-score">XP HOJE</span>
        </div>

        <div id="leaderboard-list" class="leaderboard-list">
          <div class="leaderboard-loading">Carregando pilotos do Firestore...</div>
        </div>

        <div class="leaderboard-actions">
          <button id="refresh-leaderboard-btn" class="secondary-button" type="button" style="width: auto;">↻ ATUALIZAR</button>
          <button id="close-leaderboard-btn" class="primary-button" type="button" style="margin-top: 0; width: auto; flex: 1;">FECHAR RANKING ✕</button>
        </div>
      </div>
    </div>

    <!-- GARAGE MODAL (GARAGEM DE VEÍCULOS & CONCESSIONÁRIA) -->
    <div id="garage-modal" class="garage-modal shop-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Garagem de Veículos">
      <div class="shop-card">
        <div class="shop-header">
          <div>
            <div class="title-kicker"><span></span> CONCESSIONÁRIA & COLEÇÃO DE CARROS</div>
            <h2>🚗 GARAGEM DO PILOTO</h2>
          </div>
          <div class="shop-cash-badge">
            <span class="shop-cash-label">SEU SALDO</span>
            <strong id="garage-user-cash">$ 0</strong>
          </div>
        </div>

        <p class="intro-copy" style="margin: 0; font-size: 11px; color: #94a3b8; text-align: left;">
          Selecione qual veículo dirigir na cidade ou adquira novos modelos e viaturas com o dinheiro das suas missões:
        </p>

        <div id="garage-content-area" class="shop-content-area" style="max-height: 58vh; overflow-y: auto;">
          <!-- Conteúdo dinâmico de veículos renderizado via TypeScript -->
        </div>

        <div class="shop-footer">
          <div id="garage-feedback-msg" class="shop-feedback-msg">Selecione o veículo desejado para acelerar pelas ruas.</div>
          <button id="close-garage-btn" class="primary-button" type="button" style="margin-top: 0; width: auto; min-width: 180px;">SAIR DA GARAGEM ✕</button>
        </div>
      </div>
    </div>

    <!-- CUSTOMIZATION SHOP MODAL (OFICINA, UPGRADES, PINTURAS & PEÇAS) -->
    <div id="shop-modal" class="shop-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Loja de Upgrades e Peças">
      <div class="shop-card">
        <div class="shop-header">
          <div>
            <div class="title-kicker"><span></span> OFICINA & TUNING DE ALTA PERFORMANCE</div>
            <h2>🏪 LOJA SMASH MOTORSPORT</h2>
          </div>
          <div class="shop-cash-badge">
            <span class="shop-cash-label">SEU SALDO</span>
            <strong id="shop-user-cash">$ 0</strong>
          </div>
        </div>

        <div class="shop-tabs">
          <button id="shop-tab-engine" class="shop-tab-btn active" type="button">⚡ MOTOR</button>
          <button id="shop-tab-armor" class="shop-tab-btn" type="button">🛡️ BLINDAGEM</button>
          <button id="shop-tab-paints" class="shop-tab-btn" type="button">🎨 PINTURAS</button>
          <button id="shop-tab-decals" class="shop-tab-btn" type="button">🏷️ ADESIVOS</button>
          <button id="shop-tab-parts" class="shop-tab-btn" type="button">🔧 PEÇAS EXCLUSIVAS</button>
          <button id="shop-tab-teleport" class="shop-tab-btn" type="button">✈️ TELETRANSPORTE</button>
        </div>

        <div id="shop-content-area" class="shop-content-area" style="max-height: 58vh; overflow-y: auto;">
          <!-- Conteúdo dinâmico de upgrades renderizado via TypeScript -->
        </div>

        <div class="shop-footer">
          <div id="shop-feedback-msg" class="shop-feedback-msg">Escolha melhorias de motor, blindagem, cores e itens especiais com suas moedas.</div>
          <button id="close-shop-btn" class="primary-button" type="button" style="margin-top: 0; width: auto; min-width: 180px;">SAIR DA LOJA ✕</button>
        </div>
      </div>
    </div>

    <!-- ZOMBIE UPGRADE CARDS MODAL (3 CARDS ROGUELITE) -->
    <div id="zombie-cards-modal" class="zombie-cards-modal overlay hidden" role="dialog" aria-modal="true" aria-label="Escolha de Melhoria e Booster">
      <div class="zombie-cards-card">
        <div class="title-kicker"><span></span> EVOLUÇÃO DE SOBREVIVÊNCIA // NÍVEL <span id="zombie-card-level-num">1</span></div>
        <h2>⭐ ESCOLHA SEU UPGRADE</h2>
        <p class="intro-copy">Selecione uma arma melhor ou booster tático para enfrentar as hordas:</p>
        <div id="zombie-cards-row" class="zombie-cards-row">
          <!-- 3 Cards dynamically rendered here -->
        </div>
      </div>
    </div>

    <div id="slow-motion-banner" class="slow-motion-banner hidden" aria-live="polite">⚡ SALTO ACROBÁTICO // CÂMERA LENTA ⚡</div>

    <button id="cancel-auto-enter-btn" class="cancel-auto-enter-btn hidden" type="button" aria-label="Cancelar entrada automática no veículo">CANCELAR ENTRADA (10s)</button>

    <section id="start-overlay" class="overlay">
      <button id="close-app-btn" class="close-app-btn" type="button" aria-label="Fechar aplicativo">✕</button>
      <div class="title-kicker"><span></span> UMA CIDADE. DEZ NÍVEIS DE CAOS.</div>
      <h1>MOST<br><em>WANTED CAR.</em></h1>
      <p class="intro-copy">Pegue a estrada com carro ou decole com o avião bimotor ou com o transformer, despiste a polícia e sobreviva!</p>
      <div class="start-details">
      </div>
      <button id="start-button" class="primary-button" type="button">INICIAR PERSEGUIÇÃO <span>↗</span></button>
      <div style="margin-top: 14px; text-align: left;">
        <label style="display: block; font: 700 8.5px var(--mono); color: #94a3b8; letter-spacing: .08em; margin-bottom: 6px;">QUALIDADE VISUAL</label>
        <div id="start-graphics-options" style="display: flex; gap: 8px;">
          <button class="settings-option-btn" data-graphics="low" type="button" style="flex:1; height: 32px; font-size: 9px;">BAIXA</button>
          <button class="settings-option-btn active" data-graphics="medium" type="button" style="flex:1; height: 32px; font-size: 9px;">MÉDIA</button>
          <button class="settings-option-btn" data-graphics="high" type="button" style="flex:1; height: 32px; font-size: 9px;">ALTA</button>
          <button class="settings-option-btn" data-graphics="ultra" type="button" style="flex:1; height: 32px; font-size: 9px; color: #ec4899; font-weight: 700;">ULTRA ⚡</button>
        </div>
      </div>
      <p class="control-hint" style="margin-top: 14px;">WASD / SETAS DIRIGIR / PILOTAR <i>·</i> E ENTRAR NO CARRO OU AVIÃO <i>·</i> C CÂMERA <i>·</i> M MAPA <i>·</i> P PAUSA</p>
    </section>

    <section id="end-overlay" class="overlay end-overlay hidden">
      <div class="title-kicker"><span></span> FIM DE CORRIDA</div>
      <h2 id="end-title">VOCÊ FOI<br><em>ALCANÇADO.</em></h2>
      <p id="end-summary" class="intro-copy">A cidade vai lembrar dessa.</p>
      <div class="results-row end-results-row">
        <div><small>PONTUAÇÃO</small><strong id="final-score">0</strong></div>
        <div><small>MELHOR PONTUAÇÃO</small><strong id="best-score">0</strong></div>
        <div><small>TEMPO</small><strong id="final-time">00:00</strong></div>
        <div><small>MAIOR TEMPO</small><strong id="best-time">00:00</strong></div>
      </div>
      <button id="retry-button" class="primary-button" type="button">TENTAR DE NOVO <span>↗</span></button>
    </section>

    <section id="pause-overlay" class="overlay pause-overlay hidden">
      <div class="title-kicker"><span></span> PAUSA</div>
      <h2>JOGO<br><em>PAUSADO.</em></h2>
      <p class="intro-copy">A perseguição está congelada. Ajuste sua estratégia ou respire fundo antes de retomar a fuga.</p>
      <div class="results-row pause-stats">
        <div><small>DISTÂNCIA</small><strong id="pause-distance">0 m</strong></div>
        <div><small>TEMPO</small><strong id="pause-time">00:00</strong></div>
        <div><small>PROCURADO</small><strong id="pause-wanted">NÍVEL 0</strong></div>
      </div>
      <div class="pause-actions">
        <button id="resume-button" class="primary-button" type="button">CONTINUAR <span>▶</span></button>
        <div class="pause-quick-links">
          <button id="pause-status-btn" class="secondary-button pause-quick-btn" type="button" title="Status">📊</button>
          <button id="pause-garage-btn" class="secondary-button pause-quick-btn" type="button" title="Garagem">🚗</button>
          <button id="pause-shop-btn" class="secondary-button pause-quick-btn" type="button" title="Loja">🏪</button>
          <button id="pause-leaderboard-btn" class="secondary-button pause-quick-btn" type="button" title="Ranking">🏆</button>
          <button id="pause-auth-btn" class="secondary-button pause-quick-btn" type="button" title="Perfil">👤</button>
        </div>
        <button id="pause-settings-button" class="secondary-button" type="button">⚙️ CONFIGURAÇÕES</button>
        <button id="restart-button" class="secondary-button" type="button">REINICIAR CORRIDA <span>↻</span></button>
      </div>
      <p class="control-hint">PRESSIONE P OU ESC PARA CONTINUAR</p>
    </section>

    <div class="controls-hint"><span class="keycap">W</span><span class="keycap">A</span><span class="keycap">S</span><span class="keycap">D</span><span>MOVER / DIRIGIR</span><span class="keycap space-key">SPACE</span><span>FREIO</span><span class="keycap camera-key">C</span><span>CÂMERA</span><span class="keycap action-key">E</span><span>ENTRAR / SAIR</span><span class="keycap map-key">M</span><span>MAPA</span><span class="keycap pause-key">P</span><span>PAUSAR</span></div>

    <!-- TOUCH ZONES (MODO 3: TOQUE ESQUERDA / DIREITA) -->
    <div id="touch-zones" class="touch-zones hidden" aria-hidden="true">
      <div id="touch-zone-left" class="touch-zone touch-zone-left">
        <div class="touch-indicator-icon">◀</div>
        <span class="touch-indicator-label">VIRAR ESQUERDA</span>
      </div>
      <div id="touch-zone-right" class="touch-zone touch-zone-right">
        <div class="touch-indicator-icon">▶</div>
        <span class="touch-indicator-label">VIRAR DIREITA</span>
      </div>
    </div>

    <!-- TILT HUD INDICATOR (MODO 2: SENSOR DE INCLINAÇÃO) -->
    <div id="tilt-indicator" class="tilt-indicator hidden" aria-live="polite">
      <div class="tilt-badge">📱 SENSOR DE INCLINAÇÃO</div>
      <div class="tilt-bar">
        <span class="tilt-arrow-left">◀ ESQ</span>
        <div class="tilt-track"><div id="tilt-bubble" class="tilt-bubble"></div></div>
        <span class="tilt-arrow-right">DIR ▶</span>
      </div>
    </div>

    <!-- CONTROLES MOBILE -->
    <div class="mobile-controls" aria-label="Controles de pilotagem no celular">
      <!-- MODO 1: JOYSTICK VIRTUAL REDONDO COM 4 SETAS -->
      <div id="mobile-joystick" class="mobile-joystick" aria-label="Joystick direcional">
        <div class="joystick-ring">
          <span id="joystick-arrow-up" class="joystick-dir joystick-up">▲</span>
          <span id="joystick-arrow-down" class="joystick-dir joystick-down">▼</span>
          <span id="joystick-arrow-left" class="joystick-dir joystick-left">◀</span>
          <span id="joystick-arrow-right" class="joystick-dir joystick-right">▶</span>
          <div id="joystick-knob" class="joystick-knob">
            <div class="knob-core"></div>
          </div>
        </div>
      </div>

      <!-- BOTÕES DE DIREITA: ACELERAR, FREIO, RÉ E ACELERAÇÃO AUTOMÁTICA -->
      <div class="mobile-right-controls">
        <button id="mobile-auto-accel-btn" class="mobile-auto-accel-btn" type="button" aria-label="Alternar Aceleração Automática">
          <span class="auto-bolt">⚡</span>
          <strong id="auto-accel-text">AUTO: OFF</strong>
        </button>

        <div class="mobile-driving-btns">
          <button class="mobile-control handbrake" data-control="handbrake" type="button" aria-label="Freio de mão" title="Freio de mão">⤓</button>
          <button class="mobile-control reverse" data-control="reverse" type="button" aria-label="Marcha ré e freio" title="Ré">−</button>
          <button id="mobile-accelerate-btn" class="mobile-control accelerate" data-control="accelerate" type="button" aria-label="Acelerar" title="Acelerar">
            <span class="accel-sym">↑</span>
            <small class="accel-txt">ACELERAR</small>
          </button>
        </div>
      </div>
    </div>
    <button id="vehicle-button" class="vehicle-button hidden" type="button" aria-label="Sair do carro (E)">SAIR DO CARRO · E</button>
    <button id="hydraulic-jump-btn" class="hydraulic-jump-btn hidden" type="button" aria-label="Salto com Suspensão Hidráulica (ESPAÇO)">🦘 SALTO HIDRÁULICO · ESPAÇO</button>
    <button id="plane-shoot-btn" class="plane-shoot-btn hidden" data-control="shoot" type="button" aria-label="Disparar metralhadoras do avião bimotor">🎯 ATIRAR · F</button>
    <button id="monster-transform-btn" class="monster-transform-btn hidden" type="button" aria-label="Transformar veículo em robô Transformers (T)">🤖 TRANSFORMAR · T</button>
    <button id="monster-thrust-btn" class="monster-thrust-btn hidden" data-control="thrust" type="button" aria-label="Ativar propulsão a jato para voar e mirar no King Kong (ESPAÇO / SHIFT)">🚀 PROPULSÃO · ESPAÇO</button>
    <button id="monster-shoot-btn" class="monster-shoot-btn hidden" data-control="shoot" type="button" aria-label="Usar Espada Transformers e Canhão Blaster (F)">⚔️ ESPADA & CANHÃO · F</button>
    <div class="corner-label">38° 31' 12.4" N <span>·</span> EASTSIDE</div>
  </main>
`

import { initCapacitorBridge } from './native/capacitor'

new Game(document.querySelector<HTMLDivElement>('#game-root')!)
void initCapacitorBridge()
