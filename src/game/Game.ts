import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { SSAOPass } from 'three/examples/jsm/postprocessing/SSAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js'
import { WebGLPathTracer } from 'three-gpu-pathtracer'

const VoxelPathTracingShader = {
  name: 'VoxelPathTracingShader',
  uniforms: {
    tDiffuse: { value: null },
    resolution: { value: new THREE.Vector2(512, 512) },
    aoIntensity: { value: 1.45 },
    cornerIntensity: { value: 1.6 },
    bounceIntensity: { value: 0.1 },
    isNight: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 resolution;
    uniform float aoIntensity;
    uniform float cornerIntensity;
    uniform float bounceIntensity;
    uniform float isNight;
    varying vec2 vUv;

    // Matriz de dispersão 64x64 para Raymarching suave e sem ruído/banding
    float dither64(vec2 p) {
      vec2 m = mod(p, 64.0);
      return fract(sin(dot(m, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 texel = 1.0 / resolution;
      vec4 centerTex = texture2D(tDiffuse, vUv);
      vec3 centerColor = centerTex.rgb;
      float centerLum = dot(centerColor, vec3(0.2126, 0.7152, 0.0722));

      // 64 Amostras de Raymarching (8 direções radiais x 8 passos de profundidade por raio)
      float jitter = dither64(gl_FragCoord.xy);
      float baseAngle = jitter * 6.2831853;

      float totalOcclusion = 0.0;
      float cornerOcclusion = 0.0;
      vec3 accumulatedBounce = vec3(0.0);
      float totalWeight = 0.0;

      // 8 Direções de raios no plano da tela
      for (int i = 0; i < 8; i++) {
        float angle = baseAngle + float(i) * 0.78539816; // 2 * PI / 8
        vec2 rayDir = vec2(cos(angle), sin(angle));
        float prevLum = centerLum;

        // 8 Passos de Raymarching ao longo de cada raio (totalizando 64 passos)
        for (int j = 1; j <= 8; j++) {
          float stepFrac = float(j) * 0.125;
          // Distribuição não-linear: passos concentrados em quinas próximas e alcance amplo
          float stepDist = (stepFrac * stepFrac * 6.5 + stepFrac * 1.5);
          vec2 sampleUv = vUv + rayDir * (stepDist * texel);

          vec3 sCol = texture2D(tDiffuse, sampleUv).rgb;
          float sLum = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
          float lumDiff = abs(sLum - centerLum);

          // Detecção de quinas e cantos (descontinuidade angular em junções ortogonais de voxels)
          float creviceStep = abs(sLum - prevLum);
          prevLum = sLum;

          float distWeight = 1.0 / (1.0 + stepDist * 0.32);

          // Oclusão focada em quinas e cantos
          float cornerStep = smoothstep(0.04, 0.36, lumDiff + creviceStep * 1.5) * distWeight;
          cornerOcclusion += cornerStep;

          // Oclusão ambiental contínua
          float rayStep = smoothstep(0.02, 0.30, lumDiff) * distWeight;
          totalOcclusion += rayStep;

          // Rebote difuso de luz indireta ao longo do raio
          accumulatedBounce += sCol * distWeight;
          totalWeight += distWeight;
        }
      }

      totalOcclusion /= 64.0;
      cornerOcclusion /= 64.0;
      vec3 avgBounce = accumulatedBounce / max(0.001, totalWeight);

      // Oclusão ambiental acentuada em quinas, fendas e cantos
      float cornerFactor = smoothstep(0.05, 0.52, cornerOcclusion * cornerIntensity);
      float finalOcclusion = 1.0 - (totalOcclusion * 0.40 * aoIntensity + cornerFactor * 0.60 * aoIntensity);
      finalOcclusion = clamp(finalOcclusion, 0.35, 1.0);

      // Rebote de luz indireta rebatida
      vec3 bounceTint = mix(vec3(1.0, 0.94, 0.82), vec3(0.42, 0.65, 0.98), isNight);
      vec3 bounce = avgBounce * bounceTint * bounceIntensity * max(0.0, 0.85 - centerLum);

      vec3 finalColor = centerColor * finalOcclusion + bounce;
      gl_FragColor = vec4(clamp(finalColor, 0.0, 1.0), centerTex.a);
    }
  `,
}

const ColorCorrectionShader = {
  name: 'ColorCorrectionShader',
  uniforms: {
    tDiffuse: { value: null },
    contrast: { value: 1.05 },
    saturation: { value: 1.08 },
    brightness: { value: 1.0 },
    vignetteIntensity: { value: 0.35 },
    vignetteWarmth: { value: 1.02 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float contrast;
    uniform float saturation;
    uniform float brightness;
    uniform float vignetteIntensity;
    uniform float vignetteWarmth;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 color = tex.rgb;

      // Brightness & Exposure
      color *= brightness;

      // Filmic S-curve Contrast
      color = (color - 0.5) * contrast + 0.5;

      // Vibrant Saturation
      float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(lum), color, saturation);

      // Warm Golden Highlight Grading
      color.r *= vignetteWarmth;
      color.g *= (1.0 + (vignetteWarmth - 1.0) * 0.5);

      // Subtle Radial Vignette
      vec2 dist = (vUv - 0.5) * 1.25;
      float vig = 1.0 - dot(dist, dist) * vignetteIntensity;
      color *= clamp(vig, 0.0, 1.0);

      gl_FragColor = vec4(clamp(color, 0.0, 1.0), tex.a);
    }
  `,
}
import { BusPassengers } from './BusPassengers'
import { Car, type DriveInput } from './Car'
import { City, type GraphicsDesignMode } from './City'
import { Cockpit } from './Cockpit'
import { FloatingRings } from './FloatingRings'
import { Helicopter } from './Helicopter'
import { Input, type MobileControlMode } from './Input'
import { KingKong } from './KingKong'
import { Minimap } from './Minimap'
import { Missions, type MissionEvent, type MissionState } from './Missions'
import { Pedestrians } from './Pedestrians'
import { Plane } from './Plane'
import { Projectiles } from './Projectiles'
import { Pursuit } from './Pursuit'
import { RallyRace } from './RallyRace'
import { Sparks } from './Sparks'
import { Sound } from './Sound'
import { StickPerson } from './StickPerson'
import { Tank } from './Tank'
import { TimeTrial } from './TimeTrial'
import { Traffic } from './Traffic'
import { WantedSystem } from './WantedSystem'
import { ZombieArena, type UpgradeCard } from './ZombieArena'
import { usersDB, getXpRequiredForLevel, SHOP_CATALOG, type UserProfile } from '../db/users'
import { triggerHapticImpact, triggerHapticNotification } from '../native/capacitor'

const CASH_KEY = 'smash-city-cash'
const BEST_KEY = 'smash-city-best'
const BEST_TIME_KEY = 'smash-city-best-time'

export class Game {
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(61, 1, 0.1, 700)
  private readonly sun = new THREE.DirectionalLight(0xffe6bf, 3.2)
  private readonly hemisphere = new THREE.HemisphereLight(0xe0f2fe, 0x334137, 2.15)
  private readonly ambient = new THREE.AmbientLight(0xfff7ed, 0.42)
  private readonly renderer: THREE.WebGLRenderer
  private readonly city: City
  private readonly pedestrians: Pedestrians
  private readonly minimap: Minimap
  private readonly plane: Plane
  private readonly floatingRings: FloatingRings
  private readonly rallyRace: RallyRace
  private readonly tanks: Tank[] = []
  private readonly helicopters: Helicopter[] = []
  private readonly projectiles: Projectiles
  private tankSpawnTimer = 0
  private heliSpawnTimer = 0
  private player: Car
  private readonly abandonedCars: Car[] = []
  private readonly character: StickPerson
  private readonly cockpit: Cockpit
  private readonly input = new Input()
  private readonly wanted = new WantedSystem()
  private readonly pursuit: Pursuit
  private readonly sparks: Sparks
  private readonly traffic: Traffic
  private readonly vehicleButton = document.querySelector<HTMLButtonElement>('#vehicle-button')!
  private readonly pauseButton = document.querySelector<HTMLButtonElement>('#pause-button')
  private readonly pauseOverlay = document.querySelector<HTMLElement>('#pause-overlay')!
  private readonly resumeButton = document.querySelector<HTMLButtonElement>('#resume-button')
  private readonly restartButton = document.querySelector<HTMLButtonElement>('#restart-button')
  private readonly pauseDistance = document.querySelector<HTMLElement>('#pause-distance')
  private readonly pauseTime = document.querySelector<HTMLElement>('#pause-time')
  private readonly pauseWanted = document.querySelector<HTMLElement>('#pause-wanted')
  private readonly missions = new Missions()
  private readonly sound = new Sound()
  private readonly wantedPanel = document.querySelector<HTMLElement>('.wanted-panel')!
  private readonly wantedLabel = document.querySelector<HTMLElement>('#wanted-label')!
  private readonly wantedNote = document.querySelector<HTMLElement>('#wanted-note')!
  private readonly wantedMeter = document.querySelector<HTMLElement>('#wanted-meter')!
  private readonly captureLabel = document.querySelector<HTMLElement>('#capture-label')!
  private readonly captureFill = document.querySelector<HTMLElement>('#capture-fill')!
  private readonly missionList = document.querySelector<HTMLElement>('#mission-list')!
  private readonly speedValue = document.querySelector<HTMLElement>('#speed-value')!
  private readonly speedFill = document.querySelector<HTMLElement>('#speed-fill')!
  private readonly energyVehicleKind = document.querySelector<HTMLElement>('#energy-vehicle-kind')!
  private readonly energyValue = document.querySelector<HTMLElement>('#energy-value')!
  private readonly energyFill = document.querySelector<HTMLElement>('#energy-fill')!
  private readonly energyHits = document.querySelector<HTMLElement>('#energy-hits')!
  private readonly energyStatus = document.querySelector<HTMLElement>('#energy-status')!
  private readonly timeValue = document.querySelector<HTMLElement>('#status-time-value') || document.querySelector<HTMLElement>('#time-value')!
  private readonly cashValue = document.querySelector<HTMLElement>('#status-cash-value') || document.querySelector<HTMLElement>('#cash-value')!
  private readonly toastElement = document.querySelector<HTMLElement>('#toast')!
  private readonly tankerMissionPanel = document.querySelector<HTMLElement>('#tanker-mission-panel')!
  private readonly tankerMissionStageEl = document.querySelector<HTMLElement>('#tanker-mission-stage')!
  private readonly tankerTimerLabelEl = document.querySelector<HTMLElement>('#tanker-timer-label')!
  private readonly tankerTimerValEl = document.querySelector<HTMLElement>('#tanker-timer-val')!
  private readonly tankerTimerFillEl = document.querySelector<HTMLElement>('#tanker-timer-fill')!
  private readonly tankerDurabilityEl = document.querySelector<HTMLElement>('#tanker-durability')!
  private readonly tankerInstructionEl = document.querySelector<HTMLElement>('#tanker-instruction')!
  private tankerMissionStage: 'none' | 'survive' | 'deliver' | 'completed' = 'none'
  private tankerMissionTimer = 60.0
  private tankerCompletedBannerTimer = 0
  private readonly busMissionPanel = document.querySelector<HTMLElement>('#bus-mission-panel')!
  private readonly busMissionStageEl = document.querySelector<HTMLElement>('#bus-mission-stage')!
  private readonly busCountValEl = document.querySelector<HTMLElement>('#bus-count-val')!
  private readonly busTimerFillEl = document.querySelector<HTMLElement>('#bus-timer-fill')!
  private readonly busNearestDistEl = document.querySelector<HTMLElement>('#bus-nearest-dist')!
  private readonly busInstructionEl = document.querySelector<HTMLElement>('#bus-instruction')!
  private readonly busPassengers: BusPassengers
  private busMissionStage: 'none' | 'active' | 'completed' = 'none'
  private busCompletedBannerTimer = 0
  private readonly kingKong: KingKong
  private readonly kingKongMissionPanel = document.querySelector<HTMLElement>('#kingkong-mission-panel')!
  private readonly kingKongMissionStageEl = document.querySelector<HTMLElement>('#kingkong-mission-stage')!
  private readonly kingKongHpValEl = document.querySelector<HTMLElement>('#kingkong-hp-val')!
  private readonly kingKongTimerFillEl = document.querySelector<HTMLElement>('#kingkong-timer-fill')!
  private readonly planeRingsValEl = document.querySelector<HTMLElement>('#plane-rings-val')
  private readonly planeRingsFillEl = document.querySelector<HTMLElement>('#plane-rings-fill')
  private readonly kingKongDistInfoEl = document.querySelector<HTMLElement>('#kingkong-dist-info')!
  private readonly kingKongInstructionEl = document.querySelector<HTMLElement>('#kingkong-instruction')!
  private readonly planeShootBtn = document.querySelector<HTMLButtonElement>('#plane-shoot-btn')
  private kingKongMissionStage: 'none' | 'active' | 'completed' = 'none'
  private kingKongCompletedBannerTimer = 0
  private planeShootCooldown = 0
  private planeKingKongHitCooldown = 0

  // Monster Truck Vehicle & Dual Missions
  private readonly monsterTruck: Car
  private readonly monsterMissionPanel = document.querySelector<HTMLElement>('#monster-mission-panel')!
  private readonly monsterModeLabel = document.querySelector<HTMLElement>('#monster-mode-label')!
  private readonly monsterPanelTransformBtn = document.querySelector<HTMLButtonElement>('#monster-panel-transform-btn')
  private readonly monsterCrushValEl = document.querySelector<HTMLElement>('#monster-crush-val')!
  private readonly monsterCrushFillEl = document.querySelector<HTMLElement>('#monster-crush-fill')!
  private readonly monsterKongValEl = document.querySelector<HTMLElement>('#monster-kong-val')!
  private readonly monsterKongFillEl = document.querySelector<HTMLElement>('#monster-kong-fill')!
  private readonly monsterDistInfoEl = document.querySelector<HTMLElement>('#monster-dist-info')!
  private readonly monsterInstructionEl = document.querySelector<HTMLElement>('#monster-instruction')!
  private readonly monsterTransformBtn = document.querySelector<HTMLButtonElement>('#monster-transform-btn')
  private readonly monsterThrustBtn = document.querySelector<HTMLButtonElement>('#monster-thrust-btn')
  private readonly monsterShootBtn = document.querySelector<HTMLButtonElement>('#monster-shoot-btn')
  private monsterCrushCount = 0
  private readonly monsterCrushedCars = new Set<Car>()
  private monsterMissionCrushCompleted = false
  private monsterMissionKongCompleted = false
  private monsterBlasterCooldown = 0
  // Contracts Tabs
  private contractsTab: 'active' | 'completed' = 'active'
  private readonly contractsTabActiveBtn = document.querySelector<HTMLButtonElement>('#contracts-tab-active')
  private readonly contractsTabCompletedBtn = document.querySelector<HTMLButtonElement>('#contracts-tab-completed')
  private readonly activeContractsCountEl = document.querySelector<HTMLElement>('#active-contracts-count')
  private readonly completedContractsCountEl = document.querySelector<HTMLElement>('#completed-contracts-count')

  // Car Hauler Stunt Jump & Slow Motion
  private rampJumpActive = false
  private jumpVerticalVelocity = 0
  private slowMotionActive = false
  private readonly slowMotionBanner = document.querySelector<HTMLElement>('#slow-motion-banner')

  // Car Hauler Truck Collection Mission
  private haulerMissionStage: 'none' | 'active' | 'completed' = 'none'
  private haulerCollectedCount = 0
  private readonly haulerMissionPanel = document.querySelector<HTMLElement>('#hauler-mission-panel')!
  private readonly haulerCollectedValEl = document.querySelector<HTMLElement>('#hauler-collected-val')!
  private readonly haulerCollectedFillEl = document.querySelector<HTMLElement>('#hauler-collected-fill')!
  private readonly haulerDistInfoEl = document.querySelector<HTMLElement>('#hauler-dist-info')!
  private readonly haulerInstructionEl = document.querySelector<HTMLElement>('#hauler-instruction')!
  private readonly strandedCars: { car: Car; marker: THREE.Group; collected: boolean; x: number; z: number }[] = []
  private parkedHauler: Car | null = null

  // 1. Taxi Mission (GTA Vice City / San Andreas)
  private readonly taxiMissionPanel = document.querySelector<HTMLElement>('#taxi-mission-panel')
  private readonly taxiStageLabel = document.querySelector<HTMLElement>('#taxi-stage-label')
  private readonly taxiDestLabel = document.querySelector<HTMLElement>('#taxi-dest-label')
  private readonly taxiTimerVal = document.querySelector<HTMLElement>('#taxi-timer-val')
  private readonly taxiTimerFill = document.querySelector<HTMLElement>('#taxi-timer-fill')
  private readonly taxiTipVal = document.querySelector<HTMLElement>('#taxi-tip-val')
  private readonly taxiDistVal = document.querySelector<HTMLElement>('#taxi-dist-val')
  private readonly taxiInstruction = document.querySelector<HTMLElement>('#taxi-instruction')
  private taxiCar: Car | null = null
  private taxiFareActive = false
  private taxiPassengerOnboard = false
  private taxiCurrentDestination: { name: string; x: number; z: number } | null = null
  private taxiFareTimer = 55.0
  private taxiFareTip = 1000
  private taxiPassengerMesh: THREE.Group | null = null
  private taxiPassengerTargetPos = new THREE.Vector3()
  private taxiWaypointBeacon: THREE.Mesh | null = null
  private taxiFaresCompleted = 0
  private hasFastestCabbieTitle = false
  private tokenMultiplier = 1.0

  // 2. Bomb Car / Speed Mission (GTA III Mike Lips Lunch / Speed)
  private readonly bombMissionPanel = document.querySelector<HTMLElement>('#bomb-mission-panel')
  private readonly bombSpeedVal = document.querySelector<HTMLElement>('#bomb-speed-val')
  private readonly bombSpeedFill = document.querySelector<HTMLElement>('#bomb-speed-fill')
  private readonly bombCountdownVal = document.querySelector<HTMLElement>('#bomb-countdown-val')
  private readonly bombWarningBox = document.querySelector<HTMLElement>('#bomb-warning-box')
  private readonly bombGraceVal = document.querySelector<HTMLElement>('#bomb-grace-val')
  private bombCar: Car | null = null
  private bombMissionActive = false
  private bombMissionSurvived = 0
  private bombGraceTimer = 3.0
  private bombMissionCompleted = false
  private hasExclusiveSpeedPaint = localStorage.getItem('smash_speed_paint') === 'true'

  // 3. Rampage / Modo Furia (GTA 2 / GTA Vice City)
  private readonly rampageMissionPanel = document.querySelector<HTMLElement>('#rampage-mission-panel')
  private readonly rampageTimerVal = document.querySelector<HTMLElement>('#rampage-timer-val')
  private readonly rampageCountVal = document.querySelector<HTMLElement>('#rampage-count-val')
  private readonly rampageFill = document.querySelector<HTMLElement>('#rampage-fill')
  private rampageSkull: THREE.Group | null = null
  private rampageActive = false
  private rampageTimer = 60.0
  private rampagePoliceDestroyed = 0
  private rampageTargetPolice = 15
  private rampageCompleted = false
  private hasUrbanDestroyerTrophy = localStorage.getItem('smash_trophy_urban') === 'true'

  // 3.5. Corrida de Rally nas Dunas
  private readonly rallyRacePanel = document.querySelector<HTMLElement>('#rally-race-panel')
  private readonly rallyPositionValEl = document.querySelector<HTMLElement>('#rally-position-val')
  private readonly rallyLapValEl = document.querySelector<HTMLElement>('#rally-lap-val')
  private readonly rallyCountdownEl = document.querySelector<HTMLElement>('#rally-countdown')
  private readonly countdownValEl = document.querySelector<HTMLElement>('#countdown-val')
  private readonly rallyResultBannerEl = document.querySelector<HTMLElement>('#rally-result-banner')
  private readonly rallyResultTitleEl = document.querySelector<HTMLElement>('#rally-result-title')
  private readonly rallyResultSubtitleEl = document.querySelector<HTMLElement>('#rally-result-subtitle')
  private readonly rallyReplayBtn = document.querySelector<HTMLButtonElement>('#rally-replay-btn')
  private readonly rallyCloseBtn = document.querySelector<HTMLButtonElement>('#rally-close-btn')
  // Estado do Looping 360° Hot Wheels da Corrida de Rally
  private rallyLoopActive = false
  private rallyLoopU = 0
  private rallyLoopLateral = 0
  private rallyLoopFalling = false
  private rallyLoopFallVy = 0
  private rallyLoopFallPitch = 0

  // 3.7. Missão de Ataque de Zumbis e Monstros (Arena 4 Prédios)
  private readonly zombieArena: ZombieArena
  private readonly zombieMissionPanel = document.querySelector<HTMLElement>('#zombie-mission-panel')
  private readonly zombieWaveLabel = document.querySelector<HTMLElement>('#zombie-wave-label')
  private readonly zombieHpFill = document.querySelector<HTMLElement>('#zombie-hp-fill')
  private readonly zombieHpVal = document.querySelector<HTMLElement>('#zombie-hp-val')
  private readonly zombieHeartsContainer = document.querySelector<HTMLElement>('#zombie-hearts-container')
  private readonly zombieXpFill = document.querySelector<HTMLElement>('#zombie-xp-fill')
  private readonly zombieXpVal = document.querySelector<HTMLElement>('#zombie-xp-val')
  private readonly zombieWeaponLabel = document.querySelector<HTMLElement>('#zombie-weapon-label')
  private readonly zombieKillsLabel = document.querySelector<HTMLElement>('#zombie-kills-label')
  private readonly zombieExitBtn = document.querySelector<HTMLButtonElement>('#zombie-exit-btn')
  private readonly zombieArenaPrompt = document.querySelector<HTMLElement>('#zombie-arena-prompt')
  private readonly zombieStartBtn = document.querySelector<HTMLButtonElement>('#zombie-start-btn')
  private readonly zombieStartEasyBtn = document.querySelector<HTMLButtonElement>('#zombie-start-easy-btn')
  private readonly zombieStartHardBtn = document.querySelector<HTMLButtonElement>('#zombie-start-hard-btn')
  private readonly zombieCardsModal = document.querySelector<HTMLElement>('#zombie-cards-modal')
  private readonly zombieCardLevelNum = document.querySelector<HTMLElement>('#zombie-card-level-num')
  private readonly zombieCardsRow = document.querySelector<HTMLElement>('#zombie-cards-row')
  private readonly zombieResultBanner = document.querySelector<HTMLElement>('#zombie-result-banner')
  private readonly zombieResultTitle = document.querySelector<HTMLElement>('#zombie-result-title')
  private readonly zombieResultSubtitle = document.querySelector<HTMLElement>('#zombie-result-subtitle')
  private readonly zombieReplayBtn = document.querySelector<HTMLButtonElement>('#zombie-replay-btn')
  private readonly zombieReplayHardBtn = document.querySelector<HTMLButtonElement>('#zombie-replay-hard-btn')
  private readonly zombieResultExitBtn = document.querySelector<HTMLButtonElement>('#zombie-result-exit-btn')

  // 3.8. Corrida Contra o Tempo (3 etapas pelas ruas com arcos e cronômetro)
  private readonly timeTrial: TimeTrial
  private readonly timeTrialPanel = document.querySelector<HTMLElement>('#time-trial-panel')
  private readonly timeTrialStageLabel = document.querySelector<HTMLElement>('#time-trial-stage-label')
  private readonly timeTrialTimerVal = document.querySelector<HTMLElement>('#time-trial-timer-val')
  private readonly timeTrialFill = document.querySelector<HTMLElement>('#time-trial-fill')
  private readonly timeTrialTurnBox = document.querySelector<HTMLElement>('#time-trial-turn-box')
  private readonly timeTrialTurnArrow = document.querySelector<HTMLElement>('#time-trial-turn-arrow')
  private readonly timeTrialTurnText = document.querySelector<HTMLElement>('#time-trial-turn-text')
  private readonly timeTrialTurnDist = document.querySelector<HTMLElement>('#time-trial-turn-dist')
  private readonly timeTrialResultBanner = document.querySelector<HTMLElement>('#time-trial-result-banner')
  private readonly timeTrialResultTitle = document.querySelector<HTMLElement>('#time-trial-result-title')
  private readonly timeTrialResultSubtitle = document.querySelector<HTMLElement>('#time-trial-result-subtitle')
  private readonly timeTrialCloseBannerBtn = document.querySelector<HTMLButtonElement>('#time-trial-close-banner-btn')

  // 4. Auth & Progression (Google & Play Games via users.ts)
  private readonly authButton = document.querySelector<HTMLButtonElement>('#auth-button')
  private readonly authModal = document.querySelector<HTMLElement>('#auth-modal')
  private readonly googleSignInBtn = document.querySelector<HTMLButtonElement>('#google-sign-in-btn')
  private readonly playGamesSignInBtn = document.querySelector<HTMLButtonElement>('#playgames-sign-in-btn')
  private readonly closeAuthModalBtn = document.querySelector<HTMLButtonElement>('#close-auth-modal-btn')
  private readonly authStatusMsg = document.querySelector<HTMLElement>('#auth-status-msg')
  private readonly levelValue = document.querySelector<HTMLElement>('#status-level-value') || document.querySelector<HTMLElement>('#level-value')
  private readonly xpValue = document.querySelector<HTMLElement>('#status-xp-value') || document.querySelector<HTMLElement>('#xp-value')
  private readonly xpBarFill = document.querySelector<HTMLElement>('#status-xp-bar-fill') || document.querySelector<HTMLElement>('#xp-bar-fill')
  private readonly profileUserName = document.querySelector<HTMLElement>('#profile-user-name')
  private readonly profileSyncBadge = document.querySelector<HTMLElement>('#profile-sync-badge')
  private readonly profileLevelVal = document.querySelector<HTMLElement>('#profile-level-val')
  private readonly profileXpVal = document.querySelector<HTMLElement>('#profile-xp-val')
  private readonly profileCashVal = document.querySelector<HTMLElement>('#profile-cash-val')
  private readonly profileHighscoreVal = document.querySelector<HTMLElement>('#profile-highscore-val')
  private readonly guestWarningBanner = document.querySelector<HTMLElement>('#guest-warning-banner')
  private readonly syncNowBtn = document.querySelector<HTMLButtonElement>('#sync-now-btn')
  private readonly signOutBtn = document.querySelector<HTMLButtonElement>('#sign-out-btn')
  private readonly authButtonsList = document.querySelector<HTMLElement>('#auth-buttons-list')
  private currentAuthUser: UserProfile = usersDB.getCurrentUser()
  private distanceXpAccumulator = 0

  // 5. Daily Leaderboard (XP & Dinheiro)
  private readonly leaderboardBtn = document.querySelector<HTMLButtonElement>('#leaderboard-btn')
  private readonly leaderboardModal = document.querySelector<HTMLElement>('#leaderboard-modal')
  private readonly closeLeaderboardBtn = document.querySelector<HTMLButtonElement>('#close-leaderboard-btn')
  private readonly lbTabXp = document.querySelector<HTMLButtonElement>('#lb-tab-xp')
  private readonly lbTabCash = document.querySelector<HTMLButtonElement>('#lb-tab-cash')
  private readonly refreshLeaderboardBtn = document.querySelector<HTMLButtonElement>('#refresh-leaderboard-btn')
  private readonly leaderboardList = document.querySelector<HTMLElement>('#leaderboard-list')
  private readonly leaderboardDateLabel = document.querySelector<HTMLElement>('#leaderboard-date-label')
  private readonly leaderboardMyStatVal = document.querySelector<HTMLElement>('#leaderboard-my-stat-val')
  private readonly lbColScore = document.querySelector<HTMLElement>('#lb-col-score')
  private currentLeaderboardTab: 'xp' | 'cash' = 'xp'

  // 5.5 Settings / Ajustes Gráficos
  private readonly settingsButton = document.querySelector<HTMLButtonElement>('#settings-button')
  private readonly pauseSettingsBtn = document.querySelector<HTMLButtonElement>('#pause-settings-button')
  private readonly settingsModal = document.querySelector<HTMLElement>('#settings-modal')
  private readonly closeSettingsBtn = document.querySelector<HTMLButtonElement>('#close-settings-btn')
  private readonly fpsOptionsContainer = document.querySelector<HTMLElement>('#fps-options-container')
  private readonly shadowOptionsContainer = document.querySelector<HTMLElement>('#shadow-options-container')
  private readonly graphicsOptionsContainer = document.querySelector<HTMLElement>('#graphics-options-container')
  private readonly startGraphicsContainer = document.querySelector<HTMLElement>('#start-graphics-options')
  private readonly accelOptionsContainer = document.querySelector<HTMLElement>('#accel-options-container')
  private readonly controlOptionsContainer = document.querySelector<HTMLElement>('#control-options-container')
  private readonly uiModeOptionsContainer = document.querySelector<HTMLElement>('#interface-options-container')
  private readonly gameShell = document.querySelector<HTMLElement>('.game-shell')
  private readonly pauseStatusBtn = document.querySelector<HTMLButtonElement>('#pause-status-btn')
  private readonly pauseGarageBtn = document.querySelector<HTMLButtonElement>('#pause-garage-btn')
  private readonly pauseShopBtn = document.querySelector<HTMLButtonElement>('#pause-shop-btn')
  private readonly pauseLeaderboardBtn = document.querySelector<HTMLButtonElement>('#pause-leaderboard-btn')
  private readonly pauseAuthBtn = document.querySelector<HTMLButtonElement>('#pause-auth-btn')
  private uiMode: 'default' | 'compact' = 'default'
  private readonly langOptionsContainer = document.querySelector<HTMLElement>('#lang-options-container')
  private currentGameLang: 'pt' | 'en' | 'ru' | 'zh' = 'pt'
  private readonly mobileControlsEl = document.querySelector<HTMLElement>('.mobile-controls')
  private readonly touchZoneLeft = document.querySelector<HTMLElement>('#touch-zone-left')
  private readonly touchZoneRight = document.querySelector<HTMLElement>('#touch-zone-right')
  private readonly tiltIndicator = document.querySelector<HTMLElement>('#tilt-indicator')
  private readonly tiltBubble = document.querySelector<HTMLElement>('#tilt-bubble')
  private readonly mobileJoystick = document.querySelector<HTMLElement>('#mobile-joystick')
  private readonly joystickKnob = document.querySelector<HTMLElement>('#joystick-knob')
  private readonly joystickArrowUp = document.querySelector<HTMLElement>('#joystick-arrow-up')
  private readonly joystickArrowDown = document.querySelector<HTMLElement>('#joystick-arrow-down')
  private readonly joystickArrowLeft = document.querySelector<HTMLElement>('#joystick-arrow-left')
  private readonly joystickArrowRight = document.querySelector<HTMLElement>('#joystick-arrow-right')
  private readonly mobileAutoAccelBtn = document.querySelector<HTMLButtonElement>('#mobile-auto-accel-btn')
  private readonly autoAccelText = document.querySelector<HTMLElement>('#auto-accel-text')
  private readonly mobileAccelerateBtn = document.querySelector<HTMLButtonElement>('#mobile-accelerate-btn')
  private wasPausedBeforeSettings = false
  private targetFps = 30
  private fpsInterval = 1000 / 30
  private lastRenderTime = 0
  private autoAccelEnabled = false
  private mobileControlsMode: MobileControlMode = 'joystick'

  // 6. Garage Modal (Garagem de Veículos)
  private readonly garageBtn = document.querySelector<HTMLButtonElement>('#garage-btn')
  private readonly garageModal = document.querySelector<HTMLElement>('#garage-modal')
  private readonly closeGarageBtn = document.querySelector<HTMLButtonElement>('#close-garage-btn')
  private readonly garageUserCash = document.querySelector<HTMLElement>('#garage-user-cash')
  private readonly garageFeedbackMsg = document.querySelector<HTMLElement>('#garage-feedback-msg')
  private readonly garageContentArea = document.querySelector<HTMLElement>('#garage-content-area')
  private wasPausedBeforeGarage = false

  // 7. Customization Shop (Loja de Upgrades & Oficina)
  private readonly shopBtn = document.querySelector<HTMLButtonElement>('#shop-btn')
  private readonly shopModal = document.querySelector<HTMLElement>('#shop-modal')
  private readonly closeShopBtn = document.querySelector<HTMLButtonElement>('#close-shop-btn')
  private readonly shopUserCash = document.querySelector<HTMLElement>('#shop-user-cash')
  private readonly shopFeedbackMsg = document.querySelector<HTMLElement>('#shop-feedback-msg')
  private readonly shopContentArea = document.querySelector<HTMLElement>('#shop-content-area')
  private readonly shopTabEngine = document.querySelector<HTMLButtonElement>('#shop-tab-engine')
  private readonly shopTabArmor = document.querySelector<HTMLButtonElement>('#shop-tab-armor')
  private readonly shopTabPaints = document.querySelector<HTMLButtonElement>('#shop-tab-paints')
  private readonly shopTabDecals = document.querySelector<HTMLButtonElement>('#shop-tab-decals')
  private readonly shopTabParts = document.querySelector<HTMLButtonElement>('#shop-tab-parts')
  private readonly shopTabTeleport = document.querySelector<HTMLButtonElement>('#shop-tab-teleport')
  private readonly hydraulicJumpBtn = document.querySelector<HTMLButtonElement>('#hydraulic-jump-btn')
  private currentShopTab: 'engine' | 'armor' | 'paints' | 'decals' | 'parts' | 'teleport' = 'engine'
  private wasPausedBeforeShop = false

  // Status Modal: lista de missões existentes e concluídas
  private readonly statusMissionsList = document.querySelector<HTMLElement>('#status-missions-list')
  private readonly statusMissionsCounter = document.querySelector<HTMLElement>('#status-missions-counter')

  private readonly startOverlay = document.querySelector<HTMLElement>('#start-overlay')!
  private readonly endOverlay = document.querySelector<HTMLElement>('#end-overlay')!
  private readonly wantedSegments: HTMLElement[] = []
  private readonly cameraTarget = new THREE.Vector3()
  private readonly cameraOffset = new THREE.Vector3(0, 6.2, 12.5)
  private readonly lookTarget = new THREE.Vector3()
  private readonly occlusionTarget = new THREE.Vector3()
  private readonly verticalAxis = new THREE.Vector3(0, 1, 0)
  private cameraMode: 'chase' | 'quarter' | 'cockpit' = 'chase'
  private characterCameraYaw = 0
  private inVehicle = true
  private inPlane = false
  private running = false
  private ended = false
  private paused = false
  private lastFrame = 0
  private hudTimer = 0
  private toastTimer = 0
  private elapsed = 0
  private distance = 0
  private cash = Number(localStorage.getItem(CASH_KEY) ?? 0) || 0
  private bestScore = Number(localStorage.getItem(BEST_KEY) ?? 0) || 0
  private bestTime = Number(localStorage.getItem(BEST_TIME_KEY) ?? 0) || 0
  private lastImpact = 0
  private lastPoliceCollision = -999
  private autoApproachCar: Car | null = null
  private autoApproachTimer = 0
  private readonly cancelAutoEnterBtn = document.querySelector<HTMLButtonElement>('#cancel-auto-enter-btn')
  private readonly contractsToggleBtn = document.querySelector<HTMLButtonElement>('#contracts-toggle-btn')
  private readonly missionPanel = document.querySelector<HTMLElement>('#mission-panel')
  private waterTimer = 30.0
  private readonly waterTimerPanel = document.querySelector<HTMLElement>('#water-timer-panel')!
  private readonly waterTimerValEl = document.querySelector<HTMLElement>('#water-timer-val')!
  private readonly waterTimerFillEl = document.querySelector<HTMLElement>('#water-timer-fill')!

  private graphicsMode: GraphicsDesignMode = 'medium'
  private composer?: EffectComposer
  private ssaoPass?: SSAOPass
  private voxelPathTracingPass?: ShaderPass
  private bloomPass?: UnrealBloomPass
  private colorCorrectionPass?: ShaderPass
  private smaaPass?: SMAAPass
  private ultraEnvMap?: THREE.Texture
  private pathTracer?: WebGLPathTracer
  private pathTracingMode = false
  private pathTracerNeedsUpdate = true

  constructor(host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.06
    const shadowsEnabled = localStorage.getItem('smash_shadows_enabled') !== 'false'
    this.renderer.shadowMap.enabled = shadowsEnabled
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.appendChild(this.renderer.domElement)
    this.cockpit = new Cockpit(this.scene)

    this.scene.background = new THREE.Color(0xa6c2a1)
    this.scene.fog = new THREE.Fog(0xa6c2a1, 140, 380)
    this.createLighting()
    this.sun.castShadow = shadowsEnabled
    this.targetFps = 30
    this.fpsInterval = 1000 / 30
    this.city = new City(this.scene, this.graphicsMode)

    this.graphicsMode = (localStorage.getItem('smash_graphics_mode') as GraphicsDesignMode) || 'medium'
    this.initPostProcessing()
    this.applyGraphicsMode(this.graphicsMode)
    this.pedestrians = new Pedestrians(this.scene)
    this.plane = new Plane(this.scene, 168, -120, 0)
    this.floatingRings = new FloatingRings(this.scene)
    this.projectiles = new Projectiles(this.scene)
    this.player = this.createPlayerVehicle(0, 0, 0)
    this.character = new StickPerson(this.scene)
    this.character.setUltraModelEnabled(this.graphicsMode === 'ultra')
    this.pursuit = new Pursuit(this.scene, this.wanted)
    this.sparks = new Sparks(this.scene)
    this.traffic = new Traffic(this.scene)
    this.busPassengers = new BusPassengers(this.scene)
    this.kingKong = new KingKong(this.scene)
    const initialKongLoc = this.city.getKingKongLocation()
    this.kingKong.reset(initialKongLoc.blockX, initialKongLoc.centerZ)

    // Monster Truck parked in Praça Central
    this.monsterTruck = new Car(this.scene, { kind: 'monster_truck', scale: 1.15 })
    const mtLoc = this.city.getMonsterTruckPlazaLocation()
    this.monsterTruck.setPosition(mtLoc.x, mtLoc.z, 0)
    this.abandonedCars.push(this.monsterTruck)

    // Caminhão Cegonha parked on street near starting spawn
    this.parkedHauler = new Car(this.scene, { kind: 'car_hauler', color: 0x2563eb, scale: 0.98 })
    this.parkedHauler.setPosition(48 + 4.2, 18, 0)
    this.abandonedCars.push(this.parkedHauler)

    // 1. Táxi Amarelo da Missão de Táxi / Corrida Maluca
    this.taxiCar = new Car(this.scene, { kind: 'taxi', color: 0xfacc15 })
    this.taxiCar.setPosition(-48 - 4.2, 16, Math.PI)
    this.abandonedCars.push(this.taxiCar)

    // 2. Carro-Bomba Esportivo (Velocidade Máxima)
    this.bombCar = new Car(this.scene, { kind: 'bomb_car', color: 0x18181b })
    this.bombCar.setPosition(0 + 4.2, -48, 0)
    this.abandonedCars.push(this.bombCar)

    // 3. Ícone 3D de Caveira para Modo Fúria / Rampage
    this.initRampageSkull()
    this.initTaxiMission()

    this.initStrandedCars()

    // Corrida de Rally nas Dunas (6 Carros, Pista Oval com Grade, Arcos e Turbos)
    this.rallyRace = new RallyRace(this.scene, this.city, this.sound, this.sparks)
    this.rallyRace.onScoreCollected = (points, cash) => {
      this.distance += points
      this.cash += cash
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.updateHud()
      this.showToast(`✨ ARCO DE PONTUAÇÃO! +${points} PTS`)
    }
    this.rallyRace.onCountdownTick = (count) => {
      if (this.rallyCountdownEl && this.countdownValEl) {
        this.rallyCountdownEl.classList.remove('hidden')
        this.countdownValEl.textContent = String(count)
        this.countdownValEl.style.color = '#facc15'
      }
    }
    this.rallyRace.onCountdownGo = () => {
      if (this.rallyCountdownEl && this.countdownValEl) {
        this.countdownValEl.textContent = 'LARGADA! 🏁'
        this.countdownValEl.style.color = '#22c55e'
        setTimeout(() => {
          this.rallyCountdownEl?.classList.add('hidden')
        }, 900)
      }
    }
    this.rallyRace.onRaceStarted = () => {
      this.pursuit.removeAll() // Viaturas da policia desaparecem quando a missão inicia!
      this.pursuit.setRallyMissionActive(true)
      this.showToast('🏁 MISSÃO RALLY INICIADA! A POLÍCIA SE AFASTOU.')
    }
    this.rallyRace.onTurboCollected = () => {
      this.showToast('⚡ TURBO BOOST ATIVADO!')
    }
    this.rallyRace.onMessage = (msg) => {
      this.showToast(msg)
    }
    this.rallyRace.onLapCompleted = (lap, position) => {
      this.distance += 1000
      this.updateHud()
      this.showToast(`🏁 VOLTA ${lap} COMPLETADA! (POSIÇÃO: ${position}º)`)
    }
    this.rallyRace.onRaceWon = (rewardCash, rewardPoints) => {
      this.cash += rewardCash
      this.distance += rewardPoints
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.pursuit.setRallyMissionActive(false)
      const justCompleted = this.missions.recordRallyRaceWin()
      if (justCompleted.length > 0) {
        this.rewardXp(justCompleted[0].reward / 2)
      }
      this.updateHud()
      this.updateMissionCards()
      this.sound.effect('upgrade')
      if (this.rallyResultBannerEl && this.rallyResultTitleEl && this.rallyResultSubtitleEl) {
        this.rallyResultBannerEl.classList.remove('hidden', 'defeat')
        this.rallyResultTitleEl.textContent = '🏆 VITÓRIA! MISSÃO CONCLUÍDA!'
        this.rallyResultSubtitleEl.textContent = `Você terminou em ${this.rallyRace.playerRacePosition}º lugar! +$6.000 +10.000 PTS`
        setTimeout(() => {
          this.rallyResultBannerEl?.classList.add('hidden')
        }, 8000)
      }
      this.showToast('🏆 VITÓRIA! MISSÃO CONCLUÍDA! (Você terminou em 1º/2º lugar!) +$6.000 +10.000 PTS')
    }
    this.rallyRace.onRaceLost = (position) => {
      this.pursuit.setRallyMissionActive(false)
      this.updateHud()
      this.sound.effect('crash')
      if (this.rallyResultBannerEl && this.rallyResultTitleEl && this.rallyResultSubtitleEl) {
        this.rallyResultBannerEl.classList.remove('hidden')
        this.rallyResultBannerEl.classList.add('defeat')
        this.rallyResultTitleEl.textContent = '❌ DERROTA! MISSÃO FRACASSADA!'
        this.rallyResultSubtitleEl.textContent = `Você terminou em ${position}º lugar (necessário 1º ou 2º).`
        setTimeout(() => {
          this.rallyResultBannerEl?.classList.add('hidden')
        }, 8000)
      this.showToast(`❌ DERROTA! MISSÃO FRACASSADA! Você terminou em ${position}º lugar (necessário 1º ou 2º).`)
      }
    }

    this.rallyReplayBtn?.addEventListener('click', () => {
      this.rallyResultBannerEl?.classList.add('hidden')
      const playerRallyCar = (this.inVehicle && this.player.kind === 'rally_car') ? this.player : undefined
      this.rallyRace.resetRace(playerRallyCar)
    })
    this.rallyCloseBtn?.addEventListener('click', () => {
      this.rallyResultBannerEl?.classList.add('hidden')
    })

    // Inicialização da Arena Zumbi
    this.zombieArena = new ZombieArena(this.scene, this.sound, this.sparks)
    this.zombieArena.setGraphicsMode(this.graphicsMode)
    this.initZombieArena()

    // Inicialização da Corrida Contra o Tempo
    this.timeTrial = new TimeTrial(this.scene, this.sound, this.sparks, this.city)
    this.timeTrial.setGraphicsMode(this.graphicsMode)
    this.initTimeTrial()

    this.minimap = new Minimap(document.querySelector<HTMLElement>('#minimap-shell')!)
    this.city.ensureAround(this.player.root.position.z, this.player.root.position.x, true)
    this.pedestrians.ensureAround(this.player.root.position.z)
    this.createHud()
    this.bindControls()
    this.resize()
    this.updateCameraButton()
    this.updateCamera(1)
    this.updateHud()
    this.updateMissionCards()
    window.addEventListener('resize', this.resize)
    document.addEventListener('visibilitychange', this.onVisibilityChange)

    // Setup mobile controls in Input engine
    this.input.setupMobileControls({
      joystick: this.mobileJoystick,
      joystickKnob: this.joystickKnob,
      joystickArrows: {
        up: this.joystickArrowUp,
        down: this.joystickArrowDown,
        left: this.joystickArrowLeft,
        right: this.joystickArrowRight,
      },
      tiltIndicator: this.tiltIndicator,
      tiltBubble: this.tiltBubble,
      touchZoneLeft: this.touchZoneLeft,
      touchZoneRight: this.touchZoneRight,
    })

    // Load saved graphics, auto-acceleration, and control preferences
    this.autoAccelEnabled = localStorage.getItem('smash_auto_accel') === 'true'
    const savedMode = localStorage.getItem('smash_mobile_control_mode') as MobileControlMode | 'full' | 'arrows'
    if (savedMode === 'tilt' || savedMode === 'touch' || savedMode === 'joystick') {
      this.mobileControlsMode = savedMode
    } else if (savedMode === 'arrows') {
      this.mobileControlsMode = 'touch'
    } else {
      this.mobileControlsMode = 'joystick'
    }
    this.applyMobileControlsMode()
    this.input.setAutoAccel(this.autoAccelEnabled)
    this.updateAutoAccelUI()

    // Apply saved graphics mode (shadows, unlit vehicle materials, fog, and greeble mode)
    this.applyGraphicsMode(this.graphicsMode)

    // Load and apply UI interface mode preference (default: current full interface)
    const savedUiMode = localStorage.getItem('smash_ui_mode')
    this.uiMode = savedUiMode === 'compact' ? 'compact' : 'default'
    this.applyUiMode(this.uiMode)

    // Load and apply game language preference
    const savedLang = localStorage.getItem('smash_lang')
    if (savedLang === 'pt' || savedLang === 'en' || savedLang === 'ru' || savedLang === 'zh') {
      this.currentGameLang = savedLang
    } else {
      this.currentGameLang = 'pt'
    }
    this.applyLanguage()

    // Collapse contracts panel on mobile by default on start
    const isMobile = window.innerWidth <= 760 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    if (isMobile && this.missionPanel) {
      this.missionPanel.classList.add('collapsed')
      if (this.contractsToggleBtn) {
        this.contractsToggleBtn.textContent = '▼'
        this.contractsToggleBtn.setAttribute('aria-label', 'Expandir contratos')
      }
    }

    requestAnimationFrame(this.frame)
  }

  private createLighting(): void {
    this.scene.add(this.hemisphere)
    this.scene.add(this.ambient)

    this.sun.position.set(-42, 68, -32)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.left = -78
    this.sun.shadow.camera.right = 78
    this.sun.shadow.camera.top = 78
    this.sun.shadow.camera.bottom = -78
    this.sun.shadow.camera.near = 1
    this.sun.shadow.camera.far = 220
    this.sun.shadow.bias = -0.0003
    this.sun.shadow.normalBias = 0.035
    this.scene.add(this.sun, this.sun.target)
  }

  private createProceduralEnvironmentMap(): THREE.Texture {
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer)
    pmremGenerator.compileEquirectangularShader()

    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 512
    const ctx = canvas.getContext('2d')
    if (ctx) {
      // Sky gradient with sun and city horizon
      const skyGrad = ctx.createLinearGradient(0, 0, 0, 512)
      skyGrad.addColorStop(0.0, '#38bdf8') // Vibrant sky
      skyGrad.addColorStop(0.46, '#bae6fd') // Soft horizon haze
      skyGrad.addColorStop(0.5, '#fef08a') // Warm sunlight line
      skyGrad.addColorStop(0.54, '#334155') // Ground asphalt bounce
      skyGrad.addColorStop(1.0, '#0f172a') // Deep road shadow
      ctx.fillStyle = skyGrad
      ctx.fillRect(0, 0, 1024, 512)

      // Sun highlight flare
      const sunGrad = ctx.createRadialGradient(512, 180, 5, 512, 180, 130)
      sunGrad.addColorStop(0, 'rgba(255, 255, 255, 1.0)')
      sunGrad.addColorStop(0.25, 'rgba(254, 240, 138, 0.85)')
      sunGrad.addColorStop(0.65, 'rgba(251, 146, 60, 0.4)')
      sunGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = sunGrad
      ctx.fillRect(0, 0, 1024, 512)

      // Distant city silhouette reflections
      ctx.fillStyle = 'rgba(30, 41, 59, 0.6)'
      for (let x = 0; x < 1024; x += 32) {
        const h = 24 + Math.sin(x * 0.05) * 18 + ((x * 13) % 30)
        ctx.fillRect(x, 256 - h, 28, h)
      }
    }

    const texture = new THREE.CanvasTexture(canvas)
    texture.mapping = THREE.EquirectangularReflectionMapping
    texture.colorSpace = THREE.SRGBColorSpace
    const envMap = pmremGenerator.fromEquirectangular(texture).texture
    texture.dispose()
    pmremGenerator.dispose()
    return envMap
  }

  private initPostProcessing(): void {
    try {
      this.composer = new EffectComposer(this.renderer)
      const renderPass = new RenderPass(this.scene, this.camera)
      this.composer.addPass(renderPass)

      this.ssaoPass = new SSAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight, 64)
      this.ssaoPass.kernelRadius = 16
      this.ssaoPass.minDistance = 0.0006
      this.ssaoPass.maxDistance = 0.09
      this.composer.addPass(this.ssaoPass)

      this.voxelPathTracingPass = new ShaderPass(VoxelPathTracingShader)
      this.voxelPathTracingPass.uniforms.resolution.value.set(window.innerWidth, window.innerHeight)
      this.voxelPathTracingPass.enabled = false
      this.composer.addPass(this.voxelPathTracingPass)

      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        0.35, // strength calibrado para eliminar clarão cegante
        0.28, // radius
        1.05  // threshold elevado para que calçadas e asfalto jamais emitam bloom
      )
      this.bloomPass.enabled = false
      this.composer.addPass(this.bloomPass)

      this.colorCorrectionPass = new ShaderPass(ColorCorrectionShader)
      this.colorCorrectionPass.enabled = false
      this.composer.addPass(this.colorCorrectionPass)

      this.smaaPass = new SMAAPass()
      this.smaaPass.enabled = false
      this.composer.addPass(this.smaaPass)

      const outputPass = new OutputPass()
      this.composer.addPass(outputPass)
    } catch (err) {
      console.warn('EffectComposer initialization note:', err)
    }
  }

  private initPathTracer(): void {
    try {
      this.pathTracer = new WebGLPathTracer(this.renderer)
      this.pathTracer.bounces = 2
      this.pathTracer.renderScale = 0.85
      this.pathTracer.dynamicLowRes = true
      this.pathTracer.tiles.set(1, 1)
      this.pathTracer.enablePathTracing = true
    } catch (err) {
      console.warn('WebGLPathTracer init note:', err)
    }
  }

  public togglePathTracing(enable?: boolean): void {
    this.pathTracingMode = enable !== undefined ? enable : !this.pathTracingMode
    if (this.pathTracingMode) {
      if (!this.pathTracer) this.initPathTracer()
      this.pathTracerNeedsUpdate = true
      this.showToast('⚡ PATH TRACING (RTX / MAGICAVOXEL) ATIVADO!')
    } else {
      this.showToast('RENDERIZADOR EM TEMPO REAL ATIVADO')
    }
  }

  private applyGraphicsMode(mode: GraphicsDesignMode): void {
    this.graphicsMode = mode
    localStorage.setItem('smash_graphics_mode', mode)

    const playerZ = this.player ? this.player.root.position.z : 0
    this.city.setGraphicsMode(mode, playerZ)

    const isUltra = mode === 'ultra'
    const isHigh = mode === 'high'
    const isLow = mode === 'low'
    this.character?.setUltraModelEnabled(isUltra)

    if (isLow) {
      // 1. Remova as sombras dos objetos
      this.renderer.shadowMap.enabled = false
      this.sun.castShadow = false
      this.sun.intensity = 3.2
      this.hemisphere.intensity = 2.15

      // 2. Remova a nevoa do horizonte
      this.scene.fog = null

      this.scene.environment = null
      this.scene.environmentIntensity = 1.0

      this.renderer.setPixelRatio(1.0)
      if (this.smaaPass) this.smaaPass.enabled = false
      if (this.bloomPass) this.bloomPass.enabled = false
      if (this.colorCorrectionPass) this.colorCorrectionPass.enabled = false
      if (this.ssaoPass) this.ssaoPass.enabled = false
      if (this.voxelPathTracingPass) this.voxelPathTracingPass.enabled = false
      this.pathTracingMode = false
    } else if (isUltra) {
      // Modo ULTRA: Iluminação física DirectionalLight + Hemisphere + Ambient, Sombras PCFSoft 2048x2048, SSAO e Raymarching
      const shadowsEnabled = localStorage.getItem('smash_shadows_enabled') !== 'false'
      this.renderer.shadowMap.enabled = shadowsEnabled
      this.sun.castShadow = shadowsEnabled
      this.sun.shadow.mapSize.set(2048, 2048)
      this.sun.shadow.bias = -0.0003
      this.sun.shadow.normalBias = 0.035

      // Aumentar o Antialiasing com Super-Sampling (pixel ratio até 2.0x) e SMAA Pass
      const ultraRatio = Math.min(window.devicePixelRatio || 1, 2.0)
      this.renderer.setPixelRatio(Math.max(ultraRatio, 1.75))
      if (this.smaaPass) {
        this.smaaPass.enabled = true
        const pr = this.renderer.getPixelRatio()
        this.smaaPass.setSize(window.innerWidth * pr, window.innerHeight * pr)
      }

      // Intensidades balanceadas para evitar saturação e ofuscamento
      this.sun.intensity = 2.3
      this.hemisphere.intensity = 1.35

      this.scene.fog = new THREE.Fog(0xa6c2a1, 180, 480)

      if (!this.ultraEnvMap) {
        this.ultraEnvMap = this.createProceduralEnvironmentMap()
      }
      this.scene.environment = this.ultraEnvMap
      this.scene.environmentIntensity = 0.55

      if (this.bloomPass) {
        this.bloomPass.enabled = true
        this.bloomPass.threshold = 1.05
        this.bloomPass.strength = 0.35
        this.bloomPass.radius = 0.28
      }
      if (this.colorCorrectionPass) this.colorCorrectionPass.enabled = true

      // Oclusão ambiental acentuada em quinas e cantos com matriz de 64 amostras
      if (this.ssaoPass) {
        this.ssaoPass.enabled = true
        this.ssaoPass.kernelRadius = 16
        this.ssaoPass.minDistance = 0.0006
        this.ssaoPass.maxDistance = 0.09
      }
      // Raymarching em shaders com 64 passos e detecção de cantos/quinas
      if (this.voxelPathTracingPass) {
        this.voxelPathTracingPass.enabled = true
        this.voxelPathTracingPass.uniforms.aoIntensity.value = 1.45
        this.voxelPathTracingPass.uniforms.cornerIntensity.value = 1.6
      }
      if (!this.pathTracer) {
        this.initPathTracer()
      }
    } else {
      // Restore shadows and fog for medium / high
      const shadowsEnabled = localStorage.getItem('smash_shadows_enabled') !== 'false'
      this.renderer.shadowMap.enabled = shadowsEnabled
      this.sun.castShadow = shadowsEnabled
      this.sun.intensity = 3.0
      this.hemisphere.intensity = 2.0
      this.sun.shadow.mapSize.set(1536, 1536)
      this.sun.shadow.bias = -0.0002
      this.sun.shadow.normalBias = 0.0

      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35))
      if (this.smaaPass) this.smaaPass.enabled = false

      this.scene.fog = new THREE.Fog(0xa6c2a1, 140, 380)

      this.scene.environment = null
      this.scene.environmentIntensity = 1.0

      if (this.bloomPass) {
        this.bloomPass.enabled = isHigh
        if (isHigh) {
          this.bloomPass.threshold = 1.15
          this.bloomPass.strength = 0.28
          this.bloomPass.radius = 0.22
        }
      }
      if (this.colorCorrectionPass) this.colorCorrectionPass.enabled = false
      if (this.ssaoPass) {
        this.ssaoPass.enabled = isHigh
        this.ssaoPass.kernelRadius = 18
      }
      if (this.voxelPathTracingPass) this.voxelPathTracingPass.enabled = false
      this.pathTracingMode = false
    }

    // 3. Atualiza iluminação, reflexos PBR e geometria de todos os veículos e da arena
    this.updateAllVehiclesGraphicsMode(mode)
  }

  private updateAllVehiclesGraphicsMode(mode: GraphicsDesignMode): void {
    if (this.player) this.player.setGraphicsMode(mode)
    if (this.monsterTruck) this.monsterTruck.setGraphicsMode(mode)
    if (this.parkedHauler) this.parkedHauler.setGraphicsMode(mode)
    if (this.taxiCar) this.taxiCar.setGraphicsMode(mode)
    if (this.bombCar) this.bombCar.setGraphicsMode(mode)
    for (const car of this.abandonedCars) car.setGraphicsMode(mode)
    for (const sc of this.strandedCars) sc.car.setGraphicsMode(mode)
    if (this.pursuit) this.pursuit.setGraphicsMode(mode)
    if (this.traffic) this.traffic.setGraphicsMode(mode)
    for (const tank of this.tanks) tank.setGraphicsMode(mode)
    for (const heli of this.helicopters) heli.setGraphicsMode(mode)
    if (this.plane) this.plane.setGraphicsMode(mode)
    if (this.zombieArena) this.zombieArena.setGraphicsMode(mode)
    if (this.timeTrial) this.timeTrial.setGraphicsMode(mode)
  }

  private createHud(): void {
    this.wantedMeter.innerHTML = Array.from({ length: 10 }, (_, index) => `<span class="wanted-segment" data-level="${index + 1}"></span>`).join('')
    this.wantedSegments.push(...this.wantedMeter.querySelectorAll<HTMLElement>('.wanted-segment'))
    this.updateMissionCards()

    this.contractsTabActiveBtn?.addEventListener('click', () => {
      this.contractsTab = 'active'
      this.contractsTabActiveBtn?.classList.add('active')
      this.contractsTabCompletedBtn?.classList.remove('active')
      this.updateMissionCards()
    })

    this.contractsTabCompletedBtn?.addEventListener('click', () => {
      this.contractsTab = 'completed'
      this.contractsTabCompletedBtn?.classList.add('active')
      this.contractsTabActiveBtn?.classList.remove('active')
      this.updateMissionCards()
    })

    document.querySelector<HTMLButtonElement>('#close-app-btn')?.addEventListener('click', () => {
      try {
        const Capacitor = (window as any).Capacitor;
        // Only attempt exitApp on native platforms (not 'web')
        if (Capacitor && Capacitor.getPlatform() !== 'web' && Capacitor.isPluginAvailable('App')) {
          Capacitor.Plugins.App.exitApp();
        } else {
          window.close();
        }
      } catch (e) {
        window.close();
      }
    })

    document.querySelector<HTMLButtonElement>('#start-button')!.addEventListener('click', () => this.start())
    document.querySelector<HTMLButtonElement>('#retry-button')!.addEventListener('click', () => this.start())
    document.querySelector<HTMLButtonElement>('#camera-button')!.addEventListener('click', () => this.toggleCamera())
    this.pauseButton?.addEventListener('click', () => this.togglePause())
    this.resumeButton?.addEventListener('click', () => this.togglePause())
    this.restartButton?.addEventListener('click', () => {
      this.setPaused(false)
      this.start()
    })
    this.vehicleButton.addEventListener('click', () => this.toggleVehicle())
    this.contractsToggleBtn?.addEventListener('click', () => {
      if (this.missionPanel) {
        const isCollapsed = this.missionPanel.classList.toggle('collapsed')
        if (this.contractsToggleBtn) {
          this.contractsToggleBtn.textContent = isCollapsed ? '▼' : '▲'
          this.contractsToggleBtn.setAttribute('aria-label', isCollapsed ? 'Expandir contratos' : 'Ocultar contratos')
        }
      }
    })
    this.cancelAutoEnterBtn?.addEventListener('click', () => {
      this.cancelAutoApproach('ENTRADA AUTOMÁTICA CANCELADA')
    })

    const statusModal = document.querySelector<HTMLElement>('#status-modal')
    document.querySelector<HTMLButtonElement>('#status-button')?.addEventListener('click', () => {
      this.updateHud()
      this.renderStatusMissionsList()
      statusModal?.classList.remove('hidden')
    })
    document.querySelector<HTMLButtonElement>('#close-status-btn')?.addEventListener('click', () => {
      statusModal?.classList.add('hidden')
    })
    statusModal?.addEventListener('click', (e) => {
      if (e.target === statusModal) {
        statusModal.classList.add('hidden')
      }
    })

    const soundButton = document.querySelector<HTMLButtonElement>('#sound-button')
    if (soundButton) {
      const updateSoundBtn = (enabled: boolean) => {
        soundButton.classList.toggle('active', enabled)
        soundButton.classList.toggle('muted', !enabled)
        soundButton.setAttribute('aria-label', enabled ? 'Desativar som' : 'Ativar som')
        soundButton.textContent = enabled ? '🔊 SOM: ATIVADO' : '🔈 SOM: SILENCIADO'
      }
      updateSoundBtn(!this.sound.muted)
      soundButton.addEventListener('click', () => {
        const enabled = this.sound.toggle()
        updateSoundBtn(enabled)
      })
    }
    this.planeShootBtn?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (this.inPlane && this.kingKongMissionStage === 'active') {
        this.firePlaneCannons()
      }
    })
    this.monsterTransformBtn?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (this.inVehicle && this.player.kind === 'monster_truck') {
        this.toggleMonsterTransformation()
      }
    })
    this.monsterPanelTransformBtn?.addEventListener('click', (e) => {
      e.preventDefault()
      if (this.inVehicle && this.player.kind === 'monster_truck') {
        this.toggleMonsterTransformation()
      }
    })
    this.monsterShootBtn?.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      if (this.inVehicle && this.player.kind === 'monster_truck' && this.player.isRobotMode) {
        this.fireMonsterBlaster()
      }
    })

    // Auth Button & Modal Events
    this.authButton?.addEventListener('click', () => {
      this.updateProfileModalUI()
      this.authModal?.classList.remove('hidden')
    })
    this.closeAuthModalBtn?.addEventListener('click', () => {
      this.authModal?.classList.add('hidden')
    })
    this.googleSignInBtn?.addEventListener('click', () => {
      void this.handleSignIn('Google')
    })
    this.playGamesSignInBtn?.addEventListener('click', () => {
      void this.handleSignIn('Google Play Games')
    })
    this.syncNowBtn?.addEventListener('click', () => {
      void this.handleManualSync()
    })
    this.signOutBtn?.addEventListener('click', () => {
      void this.handleSignOut()
    })

    // Daily Leaderboard Events
    this.leaderboardBtn?.addEventListener('click', () => {
      this.openDailyLeaderboard()
    })
    this.closeLeaderboardBtn?.addEventListener('click', () => {
      this.leaderboardModal?.classList.add('hidden')
    })
    this.lbTabXp?.addEventListener('click', () => {
      this.switchLeaderboardTab('xp')
    })
    this.lbTabCash?.addEventListener('click', () => {
      this.switchLeaderboardTab('cash')
    })
    this.refreshLeaderboardBtn?.addEventListener('click', () => {
      void this.loadDailyLeaderboardData()
    })

    // Garage Events
    this.garageBtn?.addEventListener('click', () => {
      this.openGarage()
    })
    this.closeGarageBtn?.addEventListener('click', () => {
      this.closeGarage()
    })
    this.garageModal?.addEventListener('click', (e) => {
      if (e.target === this.garageModal) this.closeGarage()
    })

    // Customization Shop Events
    this.shopBtn?.addEventListener('click', () => {
      this.openShop()
    })
    this.closeShopBtn?.addEventListener('click', () => {
      this.closeShop()
    })
    this.shopModal?.addEventListener('click', (e) => {
      if (e.target === this.shopModal) this.closeShop()
    })
    this.shopTabEngine?.addEventListener('click', () => this.switchShopTab('engine'))
    this.shopTabArmor?.addEventListener('click', () => this.switchShopTab('armor'))
    this.shopTabPaints?.addEventListener('click', () => this.switchShopTab('paints'))
    this.shopTabDecals?.addEventListener('click', () => this.switchShopTab('decals'))
    this.shopTabParts?.addEventListener('click', () => this.switchShopTab('parts'))
    this.shopTabTeleport?.addEventListener('click', () => this.switchShopTab('teleport'))

    // Hydraulic Jump Mobile Button
    this.hydraulicJumpBtn?.addEventListener('click', () => {
      this.triggerHydraulicJump()
    })

    // Settings Modal UI Events
    this.settingsButton?.addEventListener('click', () => {
      this.openSettings()
    })
    this.pauseSettingsBtn?.addEventListener('click', () => {
      this.openSettings()
    })

    this.fpsOptionsContainer?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      this.fpsOptionsContainer?.querySelectorAll('.settings-option-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      const fpsVal = Number(btn.getAttribute('data-fps'))
      this.targetFps = fpsVal
      this.fpsInterval = 1000 / fpsVal
    })

    this.shadowOptionsContainer?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      this.shadowOptionsContainer?.querySelectorAll('.settings-option-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      const shadowsVal = btn.getAttribute('data-shadow') === 'true'
      localStorage.setItem('smash_shadows_enabled', String(shadowsVal))
      this.renderer.shadowMap.enabled = shadowsVal
      this.sun.castShadow = shadowsVal
      
      // Traverse scene and update shadow receiving on materials
      this.scene.traverse((object) => {
        if (object instanceof THREE.Mesh && object.material) {
          if (Array.isArray(object.material)) {
            for (const mat of object.material) mat.needsUpdate = true
          } else {
            object.material.needsUpdate = true
          }
        }
      })
      this.renderer.shadowMap.needsUpdate = true
    })

    // Mobile on-screen Auto-Acceleration toggle button
    this.mobileAutoAccelBtn?.addEventListener('click', () => {
      this.toggleAutoAcceleration()
    })

    this.closeSettingsBtn?.addEventListener('click', () => {
      this.closeSettings()
    })

    this.settingsModal?.addEventListener('click', (e) => {
      if (e.target === this.settingsModal) {
        this.closeSettings()
      }
    })

    const handleGraphicsClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      const graphicsVal = (btn.getAttribute('data-graphics') || 'medium') as GraphicsDesignMode
      this.applyGraphicsMode(graphicsVal)

      const allContainers = [this.graphicsOptionsContainer, this.startGraphicsContainer]
      for (const container of allContainers) {
        container?.querySelectorAll('.settings-option-btn').forEach(b => {
          if (b.getAttribute('data-graphics') === graphicsVal) b.classList.add('active')
          else b.classList.remove('active')
        })
      }

      let modeDesc = ''
      if (graphicsVal === 'low') {
        modeDesc = this.getLangText(
          'BAIXA: Low Poly sem iluminação, sombras, detalhes nem névoa',
          'LOW: Low Poly without lighting, shadows, details or fog',
          'НИЗКАЯ: Low Poly без освещения, теней, деталей и тумана',
          '低画质: 无光照、阴影、细节与雾效的低多边形优化模式'
        )
      } else if (graphicsVal === 'medium') {
        modeDesc = this.getLangText(
          'MÉDIA: Voxels com Greeble clássico',
          'MEDIUM: Classic Greeble Voxels',
          'СРЕДНЯЯ: Классический Greeble воксели',
          '中画质: 经典Greeble体素风格'
        )
      } else if (graphicsVal === 'high') {
        modeDesc = this.getLangText(
          'ALTA: Greeble High Poly + Merged Geo + SSAO',
          'HIGH: High Poly Greeble + Merged Geo + SSAO',
          'ВЫСОКАЯ: High Poly Greeble + Merged Geo + SSAO',
          '高画质: 高面Greeble体素 + 几何合并 + 环境光遮蔽'
        )
      } else {
        modeDesc = this.getLangText(
          'ULTRA ⚡: Bloom neon, Lightmaps HD, Reflexos PBR e Voxels Arredondados',
          'ULTRA ⚡: Neon Bloom, HD Lightmaps, PBR Reflections & Rounded Voxels',
          'УЛЬТРА ⚡: Неоновый Bloom, HD карты света, PBR отражения и сглаженные воксели',
          'ULTRA ⚡: 霓虹辉光、HD光照贴图、PBR物理反射与圆角体素'
        )
      }
      this.showToast(`🎨 ${modeDesc}`)
    }

    this.graphicsOptionsContainer?.addEventListener('click', handleGraphicsClick)
    this.startGraphicsContainer?.addEventListener('click', handleGraphicsClick)

    this.accelOptionsContainer?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      this.accelOptionsContainer?.querySelectorAll('.settings-option-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      const accelVal = btn.getAttribute('data-accel') === 'true'
      this.autoAccelEnabled = accelVal
      this.input.setAutoAccel(accelVal)
      localStorage.setItem('smash_auto_accel', String(accelVal))
      this.updateAutoAccelUI()
    })

    this.controlOptionsContainer?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      this.controlOptionsContainer?.querySelectorAll('.settings-option-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      const modeVal = btn.getAttribute('data-controls-mode') as MobileControlMode
      if (modeVal) {
        this.mobileControlsMode = modeVal
        localStorage.setItem('smash_mobile_control_mode', modeVal)
        this.applyMobileControlsMode()
        if (modeVal === 'tilt') {
          void this.input.requestTiltPermission()
        }
      }
    })

    this.uiModeOptionsContainer?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      const modeVal = btn.getAttribute('data-ui-mode') === 'compact' ? 'compact' : 'default'
      this.uiMode = modeVal
      localStorage.setItem('smash_ui_mode', modeVal)
      this.applyUiMode(modeVal)
      this.uiModeOptionsContainer?.querySelectorAll('.settings-option-btn').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-ui-mode') === modeVal)
      })
      this.showToast(modeVal === 'compact'
        ? this.getLangText('✨ INTERFACE COMPACTA ATIVADA', '✨ COMPACT INTERFACE ENABLED', '✨ КОМПАКТНЫЙ ИНТЕРФЕЙС ВКЛЮЧЁН', '✨ 已启用精简紧凑界面')
        : this.getLangText('🖥️ INTERFACE ATUAL RESTAURADA', '🖥️ DEFAULT INTERFACE RESTORED', '🖥️ СТАНДАРТНЫЙ ИНТЕРФЕЙС ВОССТАНОВЛЕН', '🖥️ 已恢复默认完整界面')
      )
    })

    // Pause quick access buttons (for Compact UI convenience)
    this.pauseStatusBtn?.addEventListener('click', () => {
      this.updateHud()
      this.renderStatusMissionsList()
      statusModal?.classList.remove('hidden')
    })
    this.pauseGarageBtn?.addEventListener('click', () => {
      this.openGarage()
    })
    this.pauseShopBtn?.addEventListener('click', () => {
      this.openShop()
    })
    this.pauseLeaderboardBtn?.addEventListener('click', () => {
      this.openDailyLeaderboard()
    })
    this.pauseAuthBtn?.addEventListener('click', () => {
      this.updateProfileModalUI()
      this.authModal?.classList.remove('hidden')
    })

    this.langOptionsContainer?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.settings-option-btn')
      if (!btn) return
      this.langOptionsContainer?.querySelectorAll('.settings-option-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      const langVal = btn.getAttribute('data-lang')
      if (langVal === 'pt' || langVal === 'en' || langVal === 'ru' || langVal === 'zh') {
        this.currentGameLang = langVal
        localStorage.setItem('smash_lang', langVal)
        this.applyLanguage()
      }
    })

    // Listen to usersDB updates in real time
    usersDB.onUserStateChanged((user) => {
      this.onUserDataUpdated(user)
    })
  }

  private triggerHydraulicJump(): void {
    if (this.inVehicle && !this.inPlane && this.player.hasHydraulicJump) {
      if (this.player.hydraulicJump()) {
        this.sound.effect('jump')
        this.sparks.emit(new THREE.Vector3(this.player.root.position.x, 0.1, this.player.root.position.z))
        this.showToast('🦘 SALTO HIDRÁULICO!')
      }
    }
  }

  private bindControls(): void {
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.minimap.isExpanded && !event.repeat) {
        this.minimap.toggleExpand(false)
        return
      }
      if (event.key === 'Escape' && this.settingsModal && !this.settingsModal.classList.contains('hidden') && !event.repeat) {
        this.closeSettings()
        return
      }
      const statusModal = document.querySelector<HTMLElement>('#status-modal')
      if (event.key === 'Escape' && statusModal && !statusModal.classList.contains('hidden') && !event.repeat) {
        statusModal.classList.add('hidden')
        return
      }
      if (event.key === 'Escape' && this.garageModal && !this.garageModal.classList.contains('hidden') && !event.repeat) {
        this.closeGarage()
        return
      }
      if (event.key === 'Escape' && this.shopModal && !this.shopModal.classList.contains('hidden') && !event.repeat) {
        this.closeShop()
        return
      }
      if ((event.key.toLowerCase() === 'p' || event.key === 'Escape') && !event.repeat) {
        this.togglePause()
        return
      }
      if (event.key.toLowerCase() === 'm' && !event.repeat) {
        this.minimap.toggleExpand()
        return
      }
      if (event.key.toLowerCase() === 'c' && !event.repeat && !this.paused) this.toggleCamera()
      if (event.key.toLowerCase() === 'e' && !event.repeat && !this.paused) {
        const actorPos = this.inPlane ? this.plane.root.position : this.inVehicle ? this.player.root.position : this.character.root.position
        if (!this.zombieArena.active && this.city.isNearZombieArenaEntrance(actorPos.x, actorPos.z)) {
          this.startZombieArenaMission()
          return
        }
        this.toggleVehicle()
      }
      if (event.code === 'Space' && !event.repeat && !this.paused) {
        if (this.inVehicle && !this.inPlane && this.player.hasHydraulicJump) {
          this.triggerHydraulicJump()
        }
      }
      if (event.key.toLowerCase() === 't' && !event.repeat && !this.paused) {
        if (this.inVehicle && this.player.kind === 'monster_truck') {
          this.toggleMonsterTransformation()
        }
      }
      if (event.key === 'Enter') {
        if (!this.running && !this.ended) this.start()
        else if (this.running && this.paused) this.togglePause()
      }
    })
  }

  private start(): void {
    this.setPaused(false)
    this.input.clear()
    this.pursuit.reset()
    this.wanted.setLevel(1)
    this.missions.reset()
    this.city.clear()
    this.pedestrians.clear()
    this.traffic.reset()
    this.plane.reset(168, -120, 0)
    this.floatingRings.reset()
    this.projectiles.reset()
    for (const tank of this.tanks) tank.dispose()
    this.tanks.length = 0
    for (const heli of this.helicopters) heli.dispose()
    this.helicopters.length = 0
    this.tankSpawnTimer = 0
    this.heliSpawnTimer = 0
    for (const car of this.abandonedCars) {
      if (car !== this.monsterTruck && car !== this.parkedHauler) car.dispose()
    }
    this.abandonedCars.length = 0
    const mtLoc = this.city.getMonsterTruckPlazaLocation()
    this.monsterTruck.setPosition(mtLoc.x, mtLoc.z, 0)
    this.monsterTruck.resetDamage()
    this.monsterTruck.toggleRobotMode(false)
    this.abandonedCars.push(this.monsterTruck)
    if (this.parkedHauler) {
      this.parkedHauler.setPosition(48 + 4.2, 18, 0)
      this.parkedHauler.resetDamage()
      this.parkedHauler.setHaulerCollectedCount(0)
      this.abandonedCars.push(this.parkedHauler)
    }
    if (this.taxiCar) {
      this.taxiCar.setPosition(-48 - 4.2, 16, Math.PI)
      this.taxiCar.resetDamage()
      this.abandonedCars.push(this.taxiCar)
    }
    if (this.bombCar) {
      this.bombCar.setPosition(0 + 4.2, -48, 0)
      this.bombCar.resetDamage()
      this.abandonedCars.push(this.bombCar)
    }
    this.initRampageSkull()
    this.initTaxiMission()
    this.bombMissionActive = false
    this.bombMissionSurvived = 0
    this.bombGraceTimer = 3.0
    this.bombMissionCompleted = false
    this.updateBombMissionUI()
    this.rampageActive = false
    this.rampageTimer = 60.0
    this.rampagePoliceDestroyed = 0
    this.rampageCompleted = false
    this.updateRampageMissionUI()
    this.rampJumpActive = false
    this.jumpVerticalVelocity = 0
    this.slowMotionActive = false
    this.haulerMissionStage = 'none'
    this.haulerCollectedCount = 0
    this.initStrandedCars()
    this.updateHaulerMissionUI()
    this.monsterCrushCount = 0
    this.monsterCrushedCars.clear()
    this.monsterMissionCrushCompleted = false
    this.monsterMissionKongCompleted = false
    this.monsterBlasterCooldown = 0
    this.planeKingKongHitCooldown = 0
    this.player.dispose()
    this.player = this.createPlayerVehicle(0, 0, 0)
    this.character.setPosition(-1.8, 0, 0)
    this.character.root.visible = false
    this.inVehicle = true
    this.inPlane = false
    this.city.ensureAround(0)
    this.pedestrians.ensureAround(0)
    this.elapsed = 0
    this.distance = 0
    this.hudTimer = 0
    this.lastImpact = 0
    this.lastPoliceCollision = -999
    this.running = true
    this.ended = false
    this.cancelAutoApproach(null)
    this.waterTimer = 30.0
    this.updateWaterTimerUI(false)
    this.tankerMissionStage = 'none'
    this.tankerMissionTimer = 60.0
    this.tankerCompletedBannerTimer = 0
    this.updateTankerMissionUI()
    this.busPassengers.clear()
    this.busMissionStage = 'none'
    this.busCompletedBannerTimer = 0
    this.updateBusMissionUI()
    const kongLoc = this.city.selectRandomKingKongLocation()
    this.kingKong.reset(kongLoc.blockX, kongLoc.centerZ)
    this.kingKongMissionStage = 'none'
    this.kingKongCompletedBannerTimer = 0
    this.planeShootCooldown = 0
    this.updateKingKongMissionUI()
    this.updateMonsterMissionUI()
    this.rallyRace.playerLap = 1
    this.rallyRace.playerHasWon = false
    this.rallyRacePanel?.classList.add('hidden')
    this.pursuit.setRallyMissionActive(false)
    this.stopZombieArenaMission()
    this.timeTrial.setIdleState()
    this.timeTrialPanel?.classList.add('hidden')
    this.timeTrialResultBanner?.classList.add('hidden')
    this.updateVehicleButton()
    this.startOverlay.classList.add('hidden')
    this.endOverlay.classList.add('hidden')
    this.pauseOverlay.classList.add('hidden')
    if (this.pauseButton) {
      this.pauseButton.textContent = '❚❚'
      this.pauseButton.setAttribute('aria-label', 'Pausar jogo')
    }

    // Collapse contracts panel on mobile by default on start/restart
    const isMobile = window.innerWidth <= 760 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    if (isMobile && this.missionPanel) {
      this.missionPanel.classList.add('collapsed')
      if (this.contractsToggleBtn) {
        this.contractsToggleBtn.textContent = '▼'
        this.contractsToggleBtn.setAttribute('aria-label', 'Expandir contratos')
      }
    }

    void this.sound.start()
    this.updateMissionCards()
    this.updateHud()
    this.showToast('PERSEGUIÇÃO INICIADA')
  }

  private readonly frame = (timestamp: number): void => {
    if (this.lastFrame === 0) {
      this.lastFrame = timestamp
      this.lastRenderTime = timestamp
      requestAnimationFrame(this.frame)
      return
    }

    const elapsed = timestamp - this.lastRenderTime
    if (elapsed < this.fpsInterval) {
      requestAnimationFrame(this.frame)
      return
    }

    // Adjust lastRenderTime by subtract-residue to maintain timing precision
    this.lastRenderTime = timestamp - (elapsed % this.fpsInterval)

    const rawDt = Math.min((timestamp - this.lastFrame) / 1000, 0.05)
    this.lastFrame = timestamp
    const dt = this.slowMotionActive ? rawDt * 0.30 : rawDt

    if (this.slowMotionBanner) {
      this.slowMotionBanner.classList.toggle('hidden', !this.slowMotionActive)
    }

    if (this.running && !this.paused) this.update(dt)
    this.updateCamera(Math.min(1, (this.paused ? 0.016 : dt) * (this.cameraMode === 'cockpit' ? 12 : 5)))
    const actorPosition = this.inPlane
      ? this.plane.root.position
      : this.inVehicle
        ? this.player.root.position
        : this.character.root.position
    const actorYaw = this.inPlane
      ? this.plane.yaw
      : this.inVehicle
        ? this.player.yaw
        : this.character.yaw
    this.occlusionTarget.set(actorPosition.x, actorPosition.y + (this.inPlane ? 1.5 : this.inVehicle ? 1.15 : 1.1), actorPosition.z)
    this.city.updateOcclusion(this.camera.position, this.occlusionTarget)
    if (!this.paused) this.sparks.update(dt)
    this.minimap.update(
      dt,
      actorPosition,
      actorYaw,
      this.inVehicle,
      this.pursuit.getCars(),
      this.traffic.getCars(),
      this.city,
      {
        position: this.plane.root.position,
        yaw: this.plane.yaw,
        inPlane: this.inPlane,
        state: this.plane.state,
      },
      this.floatingRings.rings,
      this.tanks,
      this.helicopters,
      this.tankerMissionStage,
      this.busPassengers.getPassengerLocations(),
      {
        position: this.monsterTruck.root.position,
        inMonsterTruck: this.inVehicle && this.player === this.monsterTruck,
      },
      this.getStationaryCarLocations(),
      this.rallyRace,
      this.zombieArena.active,
    )
    if (this.graphicsMode === 'ultra' && this.pathTracingMode && this.pathTracer) {
      if (this.pathTracerNeedsUpdate) {
        this.pathTracer.setScene(this.scene, this.camera)
        this.pathTracerNeedsUpdate = false
      }
      this.pathTracer.renderSample()
    } else if ((this.graphicsMode === 'high' || this.graphicsMode === 'ultra') && this.composer) {
      this.composer.render()
    } else {
      this.renderer.render(this.scene, this.camera)
    }
    requestAnimationFrame(this.frame)
  }

  private update(dt: number): void {
    this.elapsed += dt

    // Tracking shadow camera around active player for high-density voxel shadows
    const actorPos = this.inPlane
      ? this.plane.root.position
      : this.inVehicle
        ? this.player.root.position
        : this.character.root.position

    this.sun.target.position.set(actorPos.x, actorPos.y, actorPos.z)
    this.sun.position.set(actorPos.x - 42, actorPos.y + 68, actorPos.z - 32)

    // No modo Ultra, ciclo de dia e noite (20 min dia = 1200s, 20 min noite = 1200s, total 40 min / 2400s)
    if (this.graphicsMode === 'ultra') {
      const timeInCycle = this.elapsed % 2400
      const isNight = timeInCycle >= 1200

      const targetSunColor = new THREE.Color(isNight ? 0x60a5fa : 0xffe6bf)
      const targetBgColor = new THREE.Color(isNight ? 0x090d16 : 0xa6c2a1)
      const targetFogColor = new THREE.Color(isNight ? 0x0f172a : 0xa6c2a1)
      const targetSunIntensity = isNight ? 0.65 : 3.2

      const targetHemiSky = new THREE.Color(isNight ? 0x1e293b : 0xe0f2fe)
      const targetHemiGround = new THREE.Color(isNight ? 0x090d16 : 0x334137)
      const targetHemiIntensity = isNight ? 0.75 : 1.95
      const targetAmbientColor = new THREE.Color(isNight ? 0x172554 : 0xfff7ed)
      const targetAmbientIntensity = isNight ? 0.22 : 0.42

      this.sun.color.lerp(targetSunColor, dt * 0.5)
      this.sun.intensity = THREE.MathUtils.lerp(this.sun.intensity, targetSunIntensity, dt * 0.5)
      this.hemisphere.color.lerp(targetHemiSky, dt * 0.5)
      this.hemisphere.groundColor.lerp(targetHemiGround, dt * 0.5)
      this.hemisphere.intensity = THREE.MathUtils.lerp(this.hemisphere.intensity, targetHemiIntensity, dt * 0.5)
      this.ambient.color.lerp(targetAmbientColor, dt * 0.5)
      this.ambient.intensity = THREE.MathUtils.lerp(this.ambient.intensity, targetAmbientIntensity, dt * 0.5)

      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.lerp(targetBgColor, dt * 0.5)
      }
      if (this.scene.fog) {
        this.scene.fog.color.lerp(targetFogColor, dt * 0.5)
      }
      if (this.voxelPathTracingPass) {
        this.voxelPathTracingPass.uniforms.isNight.value = isNight ? 1.0 : 0.0
      }
    }

    const controls = this.input.read((this.inVehicle || this.inPlane) && this.autoAccelEnabled)
    let collided = false

    if (this.inPlane) {
      const prevAltitude = this.plane.altitude
      collided = this.plane.driveFlight(
        controls,
        dt,
        (x, y, z, radius) => this.city.collides3D(x, y, z, radius),
        (x, y, z, radius) => this.city.resolveCollision(x, z, radius, y)
      )
      if (this.plane.state === 'flying' && prevAltitude <= 0.6 && this.plane.altitude > 0.6) {
        this.sound.effect('takeoff')
        this.showToast('DECOLAGEM! // USE W/S/A/D PARA PILOTAR NO AR')
      }
      this.cockpit.update(controls.steer, dt)
    } else if (this.inVehicle) {
      // 3.5 Looping 360° Hot Wheels para o Carro de Rally Elétrico nas Dunas
      const isRallyCar = this.player.kind === 'rally_car'
      const loopCenterX = this.rallyRace.loopCenterX // 1350
      const loopStartZ = this.rallyRace.loopStartZ   // -27.5
      const loopEndZ = this.rallyRace.loopEndZ       // +32.5
      const playerPos = this.player.root.position
      const inLoopCorridor = Math.abs(playerPos.x - loopCenterX) <= (this.rallyRace.trackWidth / 2 + 1.5)
      
      // forwardZ = -cos(yaw): positivo quando o carro está apontando no sentido Norte (+Z) da pista
      const forwardZ = -Math.cos(this.player.yaw)
      const movingNorth = (forwardZ > -0.25 && this.player.speed > 0.3) || (forwardZ < -0.25 && this.player.speed < -0.3)
      const inLoopEntryWindow = playerPos.z >= loopStartZ - 5.0 && playerPos.z <= loopEndZ - 4.0

      // Ativação do looping quando o jogador entra no vão do portal 360° no sentido da pista
      if ((isRallyCar || inLoopCorridor) && !this.rallyLoopActive && !this.rallyLoopFalling && inLoopCorridor && inLoopEntryWindow && movingNorth) {
        this.rallyLoopActive = true
        const initialU = THREE.MathUtils.clamp((playerPos.z - loopStartZ) / this.rallyRace.loopZLength, 0.005, 0.95)
        this.rallyLoopU = initialU
        this.rallyLoopLateral = THREE.MathUtils.clamp(playerPos.x - loopCenterX, -7.2, 7.2)
        // Garante impulso e potência dos motores elétricos na subida vertical do looping
        this.player.speed = Math.max(34.0, Math.abs(this.player.speed) * 1.15)
        this.sound.effect('upgrade')
        this.showToast('🌀 SUBINDO NO LOOPING 360°! ACELERE NO MOTOR ELÉTRICO!')
      }

      if (this.rallyLoopActive) {
        const theta = this.rallyLoopU * Math.PI * 2

        // Aceleração potente com motor elétrico (W / toque / acelerador)
        if (controls.throttle > 0) {
          const maxLoopSpeed = this.player.inRallyMission ? 85.0 : 54.0
          this.player.speed = Math.min(maxLoopSpeed, this.player.speed + 45.0 * controls.throttle * dt)
        } else if (controls.throttle < 0 || controls.handbrake) {
          this.player.speed = Math.max(-10.0, this.player.speed - (controls.handbrake ? 38.0 : 24.0) * dt)
        } else {
          // Atrito natural do asfalto vermelho de alta aderência
          this.player.speed *= Math.max(0, 1 - 0.22 * dt)
        }

        // FÍSICA GRAVITACIONAL TANGENCIAL AO LONGO DO LOOPING 360°:
        // - Na subida (0 a 0.25): puxa para trás (-22 * sin(theta))
        // - No topo invertido (0.25 a 0.75): ponto de inversão
        // - Na descida (0.5 a 1.0): sin(theta) negativo -> acelera fortemente para a frente!
        const gravityTangent = -22.0 * Math.sin(theta)
        this.player.speed += gravityTangent * dt

        // Avanço dinâmico ao longo do arco do looping
        this.rallyLoopU += (this.player.speed * dt) / this.rallyRace.loopArcLength

        // Controle lateral do volante limitado rigidamente pelos muros de proteção esquerdo e direito
        this.rallyLoopLateral += controls.steer * 14.0 * Math.sign(this.player.speed || 1) * dt
        if (this.rallyLoopLateral < -7.3) {
          this.rallyLoopLateral = -7.3
          this.player.speed *= Math.max(0, 1 - 0.7 * dt)
          if (Math.random() < 0.35) {
            this.sparks.emit(this.player.root.position)
            this.sound.effect('crash')
          }
        } else if (this.rallyLoopLateral > 7.3) {
          this.rallyLoopLateral = 7.3
          this.player.speed *= Math.max(0, 1 - 0.7 * dt)
          if (Math.random() < 0.35) {
            this.sparks.emit(this.player.root.position)
            this.sound.effect('crash')
          }
        }

        // Transformação 3D exata do looping (posição, yaw e rotação de pitch contínua de 0° a 360°)
        const loopTr = this.rallyRace.getLoopTransform(this.rallyLoopU, this.rallyLoopLateral)
        this.player.root.position.copy(loopTr.position)
        this.player.yaw = loopTr.yaw
        this.player.root.rotation.order = 'YXZ'
        this.player.root.rotation.y = loopTr.yaw
        this.player.root.rotation.x = loopTr.pitch
        this.player.root.rotation.z = -controls.steer * 0.16
        this.player.groundElevation = loopTr.position.y
        this.player.climbLift = 0

        // Animação de rotação contínua das rodas com base na velocidade
        const wheelSpin = -this.player.speed * dt / 0.38
        for (const wheel of this.player.wheels) {
          wheel.rotation.x += wheelSpin
        }

        if (Math.random() < 0.28) {
          this.sparks.emit(new THREE.Vector3(this.player.root.position.x, this.player.root.position.y - 0.2, this.player.root.position.z))
        }

        // FÍSICA DE QUEDA DE CABEÇA PARA BAIXO:
        // Se o carro de rally perder força centrífuga no topo invertido (u entre 0.32 e 0.68) e velocidade < 12 m/s:
        // O carro descola do teto do looping e cai no chão de cabeça para baixo!
        const isUpsideDown = this.rallyLoopU >= 0.32 && this.rallyLoopU <= 0.68
        if (isUpsideDown && Math.abs(this.player.speed) < 12.0) {
          this.rallyLoopActive = false
          this.rallyLoopFalling = true
          this.rallyLoopFallVy = -3.0
          this.rallyLoopFallPitch = loopTr.pitch
          this.sound.effect('crash')
          this.showToast('⚠️ GRAVIDADE! VELOCIDADE INSUFICIENTE NO TOPO! CARRO CAIU DE CABEÇA PARA BAIXO!')
        }

        // Se o jogador der ré e retornar pela entrada:
        if (this.rallyLoopU <= 0) {
          this.rallyLoopActive = false
          this.rallyLoopU = 0
          this.player.root.position.set(loopCenterX + this.rallyLoopLateral, 0.18, loopStartZ - 2.5)
          this.player.root.rotation.set(0, Math.PI, 0)
          this.player.yaw = Math.PI
          this.showToast('RETORNOU À ENTRADA DO LOOPING')
        }

        // Looping 360° completado com sucesso!
        if (this.rallyLoopU >= 1.0) {
          this.rallyLoopActive = false
          this.rallyLoopU = 0
          this.player.root.position.set(loopCenterX + this.rallyLoopLateral, 0.18, this.rallyRace.loopEndZ + 2.5)
          this.player.root.rotation.set(0, Math.PI, 0)
          this.player.yaw = Math.PI
          this.player.speed = Math.max(38.0, this.player.speed)
          this.sound.effect('jump')
          this.sound.effect('coin')
          this.sparks.emit(this.player.root.position)
          this.cash += 250
          this.distance += 500
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.showToast('🔥 LOOPING 360° COMPLETADO COM SUCESSO! ACELERAÇÃO MÁXIMA! +$250')
          this.updateHud()
        }

        collided = false
        this.cockpit.update(controls.steer, dt)
      } else if (this.rallyLoopFalling) {
        // Gravidade puxando o carro em queda livre de cabeça para baixo até o solo
        this.rallyLoopFallVy -= 28.0 * dt
        this.player.root.position.y += this.rallyLoopFallVy * dt
        this.player.root.rotation.order = 'YXZ'
        this.player.root.rotation.x = this.rallyLoopFallPitch
        this.player.root.rotation.z = 0
        this.player.speed = 0

        if (this.player.root.position.y <= 0.18) {
          this.player.root.position.y = 0.18
          this.rallyLoopFalling = false
          this.sound.effect('explosion')
          this.sparks.emitExplosion(this.player.root.position)
          this.showToast('💥 IMPACTO! O CARRO CAIU DE CABEÇA PARA BAIXO NO CHÃO!')
          // Desvira o carro automaticamente após 1.2s para retomar a corrida em pé
          setTimeout(() => {
            if (this.player) {
              this.player.root.rotation.set(0, Math.PI, 0)
              this.player.yaw = Math.PI
              this.player.root.position.y = 0.18
              this.showToast('🚗 CARRO DESVIRADO! ACELERE PARA RETOMAR A CORRIDA!')
            }
          }, 1200)
        }
        collided = false
        this.cockpit.update(0, dt)
      } else {
        const playerX = this.player.root.position.x
        const playerZ = this.player.root.position.z
        const forwardX = -Math.sin(this.player.yaw)
        const forwardZ = -Math.cos(this.player.yaw)
        const rightX = Math.cos(this.player.yaw)
        const rightZ = -Math.sin(this.player.yaw)

        // Verificação se está na rampa de entrada/saída do looping na reta leste
        const inRallyCorridor = Math.abs(playerX - loopCenterX) <= (this.rallyRace.trackWidth / 2 + 1.2)
        const onEntranceRamp = inRallyCorridor && playerZ >= loopStartZ - 14.0 && playerZ <= loopStartZ + 1.0

        if (onEntranceRamp) {
          // Elevação suave e alinhamento sobre a rampa de acesso do looping
          this.player.groundElevation = 0.08
          this.player.dunePitch = 0.02
        } else {
          const centerDuneY = this.city.getDuneHeightAt(playerX, playerZ)
          const frontY = this.city.getDuneHeightAt(playerX + forwardX * 2.2, playerZ + forwardZ * 2.2)
          const backY = this.city.getDuneHeightAt(playerX - forwardX * 2.2, playerZ - forwardZ * 2.2)
          const leftY = this.city.getDuneHeightAt(playerX - rightX * 1.1, playerZ - rightZ * 1.1)
          const rightY = this.city.getDuneHeightAt(playerX + rightX * 1.1, playerZ + rightZ * 1.1)

          const duneY = Math.max(centerDuneY, frontY, backY, leftY, rightY)
          this.player.groundElevation = duneY

          if (duneY > 0.1) {
            this.player.dunePitch = Math.atan2(frontY - backY, 5.0)
          } else {
            this.player.dunePitch = 0
          }
        }

        if ((this.rallyRace.isCountingDown || this.rallyRace.raceEnded) && this.player.kind === 'rally_car') {
          controls.throttle = 0
          controls.handbrake = true
          this.player.speed = 0
        }

        collided = this.player.drive(controls, dt, (x, z, radius) => this.resolveFullCollision(x, z, radius, this.player.root.position.y + this.player.climbLift))
        this.cockpit.update(controls.steer, dt)
      }

      // Car Hauler Ramp Stunt Jump & Slow Motion Physics
      if (this.rampJumpActive) {
        this.jumpVerticalVelocity -= 26.0 * dt
        this.player.climbLift += this.jumpVerticalVelocity * dt
        // Limita a subida máxima do salto para nunca ultrapassar o topo dos prédios mais altos (~28m)
        if (this.player.climbLift > 26.0) {
          this.player.climbLift = 26.0
          if (this.jumpVerticalVelocity > 0) this.jumpVerticalVelocity = 0
        }
        this.player.climbPitch = -this.jumpVerticalVelocity * 0.008

        // Check landing on the street
        if (this.player.climbLift <= 0) {
          this.player.climbLift = 0
          this.player.climbPitch = 0
          this.rampJumpActive = false
          this.slowMotionActive = false
          this.sound.effect('jump')
          this.sound.effect('crash')
          this.sparks.emit(this.player.root.position)
          const justCompleted = this.missions.recordRampJump(1)
          for (const m of justCompleted) this.completeMission(m)
          this.cash += Math.round(500 * this.tokenMultiplier)
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.rewardXp(10)
          this.showToast('🚀 MEGA SALTO PERFEITO! +$500 (+10 XP)')
          this.updateHud()
          this.updateMissionCards()
        }
      } else if (this.player.kind !== 'car_hauler') {
        const haulers = [
          ...this.traffic.getCars().filter(c => c.kind === 'car_hauler' && !c.exploded),
          ...this.abandonedCars.filter(c => c.kind === 'car_hauler' && !c.exploded),
        ]
        for (const hauler of haulers) {
          if (hauler === this.player) continue
          const check = this.player.checkRampClimb(hauler)
          if (check.onRamp) {
            this.player.climbLift = Math.max(this.player.climbLift, check.rampHeight)
            this.player.climbPitch = -0.22
            if (check.atLaunchLip) {
              this.rampJumpActive = true
              // Altura diminuída para garantir que o mega salto perfeito não ultrapasse o prédio mais alto (máximo ~26m de altura com gravidade 26.0)
              this.jumpVerticalVelocity = 17.5 + Math.min(4.5, Math.abs(this.player.speed) * 0.12)
              this.player.speed = Math.max(28, this.player.speed * 1.25)
              this.slowMotionActive = true
              this.sound.effect('jump')
              this.showToast('⚡ MEGA SALTO ACROBÁTICO! CÂMERA LENTA ⚡')
              if (this.inVehicle && this.player.kind === 'taxi' && this.taxiFareActive) {
                this.taxiFareTip += 500
                this.showToast('🚕 SALTO RADICAL NA CEGONHA! +$500 GORJETA!')
              }
              break
            }
          }
        }
      }
    } else {
      if (this.autoApproachCar) {
        if (this.autoApproachCar.exploded) {
          this.cancelAutoApproach('VEÍCULO DESTRUÍDO // ENTRADA CANCELADA')
        } else if (controls.throttle !== 0 || controls.steer !== 0) {
          this.cancelAutoApproach('ENTRADA AUTOMÁTICA CANCELADA')
        } else {
          this.autoApproachTimer -= dt
          if (this.cancelAutoEnterBtn) {
            this.cancelAutoEnterBtn.textContent = `CANCELAR ENTRADA (${Math.ceil(this.autoApproachTimer)}s)`
          }
          if (this.autoApproachTimer <= 0) {
            this.cancelAutoApproach('ENTRADA CANCELADA // VEÍCULO NÃO ALCANÇADO EM 10s')
          } else {
            const targetPos = this.autoApproachCar.root.position
            this.character.groundElevation = this.city.getDuneHeightAt(this.character.root.position.x, this.character.root.position.z)
            const stepRes = this.character.stepTowards(
              targetPos.x,
              targetPos.z,
              dt,
              8.0,
              (x, z, r) => this.resolveFullCollision(x, z, r, this.character.root.position.y).collided,
            )
            if (stepRes.arrived || stepRes.distance <= 2.2) {
              const chosenCar = this.autoApproachCar
              this.cancelAutoApproach(null)
              this.boardVehicle(chosenCar)
            }
          }
        }
      } else {
        this.character.groundElevation = this.city.getDuneHeightAt(this.character.root.position.x, this.character.root.position.z)
        const charInWater = !this.inVehicle && !this.inPlane && this.city.isInWater(this.character.root.position.x, this.character.root.position.z)
        this.character.update(dt, controls, (x, z, radius) => this.resolveFullCollision(x, z, radius, this.character.root.position.y).collided, charInWater, this.characterCameraYaw)
      }
      this.cockpit.update(0, dt)
    }

    const actorPosition = this.inPlane
      ? this.plane.root.position
      : this.inVehicle
        ? this.player.root.position
        : this.character.root.position
    const actorYaw = this.inPlane
      ? this.plane.yaw
      : this.inVehicle
        ? this.player.yaw
        : this.character.yaw
    const actorSpeed = this.inPlane
      ? this.plane.speed
      : this.inVehicle
        ? this.player.speed
        : this.character.speed
    const speed = Math.abs(actorSpeed)
    this.sun.position.set(actorPosition.x - 36, 62, actorPosition.z - 28)
    this.sun.target.position.set(actorPosition.x, 0, actorPosition.z)
    const distanceDelta = speed * dt
    this.distance += distanceDelta
    this.distanceXpAccumulator += distanceDelta
    if (this.distanceXpAccumulator >= 300) {
      this.distanceXpAccumulator = 0
      this.rewardXp(1)
    }
    this.city.ensureAround(actorPosition.z, actorPosition.x, true)
    this.pedestrians.ensureAround(actorPosition.z)
    const isNightTime = this.graphicsMode === 'ultra' && (this.elapsed % 2400) >= 1200
    this.city.update(dt, actorPosition, isNightTime, this.elapsed)
    this.kingKong.update(dt, this.inPlane ? this.plane.root.position : null)

    // Ocultação de performance no modo gráfico baixo na área das dunas (corrida de rally):
    // Desliga a exibição do arranha-céu/King Kong, pedestres e trânsito da cidade
    const isLowMode = this.graphicsMode === 'low'
    const inDunesRaceArea = actorPosition.x > 620

    if (isLowMode && inDunesRaceArea) {
      this.kingKong.root.visible = false
      this.pedestrians.root.visible = false
      for (const car of this.traffic.getCars()) {
        car.root.visible = false
      }
      for (const car of this.abandonedCars) {
        if (car !== this.monsterTruck && car.root.position.x < 620) {
          car.root.visible = false
        }
      }
    } else {
      this.kingKong.root.visible = true
      this.pedestrians.root.visible = true
      for (const car of this.traffic.getCars()) {
        car.root.visible = true
      }
      for (const car of this.abandonedCars) {
        car.root.visible = true
      }
    }

    // Floating Rings update & check
    const ringResult = this.floatingRings.update(dt, this.plane.root.position, this.inPlane, this.plane.consecutiveRings)
    if (ringResult && this.inPlane) {
      this.plane.consecutiveRings = ringResult.consecutiveCount
      this.cash += ringResult.rewardCash
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.sound.effect('ring')
      this.sparks.emit(ringResult.position)
      this.showToast(`CÍRCULO FLUTUANTE ATRAVESSADO! [${this.plane.consecutiveRings}/7] +$${ringResult.rewardCash}`)

      if (ringResult.missionCompleted || this.plane.consecutiveRings === 7) {
        this.cash += 1000
        localStorage.setItem(CASH_KEY, String(this.cash))
        this.sound.effect('mission')
        this.showToast('MISSÃO CUMPRIDA: AS DOS ARES! 7 CÍRCULOS SEGUIDOS! +$1.000')
      }
    }

    // Airplane damage & explosion physics
    if (this.inPlane) {
      if (collided) {
        const hit = this.plane.registerHit('building', 0.4)
        if (hit.hitRegistered) {
          this.sound.effect('crash')
          this.sparks.emit(this.plane.getHoodPosition())
          if (hit.isNewExplosion) {
            this.sparks.emitExplosion(this.plane.root.position)
            this.sound.effect('explosion')
            this.endRun('plane_explosion')
            return
          } else if (this.plane.isSmoking && hit.hits === this.plane.smokeThreshold) {
            this.showToast('MOTORES FUMEGANDO // DANOS CRÍTICOS (30+ BATIDAS)')
          }
        }
      }

      if (this.plane.isSmoking) {
        this.plane.smokeTimer += dt
        if (this.plane.smokeTimer >= 0.08) {
          this.plane.smokeTimer = 0
          const [leftEng, rightEng] = this.plane.getEnginePositions()
          this.sparks.emitSmoke(leftEng, 1.4)
          this.sparks.emitSmoke(rightEng, 1.4)
        }
      }

      // Colisão direta do avião bimotor contra o King Kong
      if (this.planeKingKongHitCooldown > 0) {
        this.planeKingKongHitCooldown = Math.max(0, this.planeKingKongHitCooldown - dt)
      }
      if (this.kingKongMissionStage === 'active' && this.kingKong.checkHit(this.plane.root.position, 3.2)) {
        if (this.planeKingKongHitCooldown <= 0) {
          this.planeKingKongHitCooldown = 0.6
          const hitRes = this.kingKong.registerHit()
          this.sparks.emitExplosion(this.plane.root.position)
          this.sound.effect('roar')
          this.sound.effect('explosion')
          const awayX = this.plane.root.position.x - this.kingKong.centerX
          const awayZ = this.plane.root.position.z - this.kingKong.centerZ
          const distAway = Math.hypot(awayX, awayZ) || 1
          this.plane.root.position.x += (awayX / distAway) * 5
          this.plane.root.position.z += (awayZ / distAway) * 5
          if (hitRes.defeated) {
            this.sparks.emitExplosion(hitRes.position)
            this.sound.effect('explosion')
            this.sound.effect('mission')
            this.kingKongMissionStage = 'completed'
            this.kingKongCompletedBannerTimer = 8.0
            this.cash += 5000
            this.distance += 2500
            localStorage.setItem(CASH_KEY, String(this.cash))
            this.showToast('🏆 VITÓRIA ÉPICA! KING KONG DERRUBADO DO ARRANHA-CÉU! +$5.000 (+15.000 PTS)')
          } else {
            this.showToast(`💥 COLISÃO AÉREA NO KING KONG! [${hitRes.remainingHp} / 50 HP]`)
          }
          this.updateKingKongMissionUI()
        }
      }
    }

    if (this.inVehicle && this.player.kind === 'monster_truck' && this.player.isRobotMode) {
      this.player.updateRobotAnimation(dt)
    }

    const traffic = this.traffic.update(dt, this.player, this.city)

    // Update ground elevation and vertical position for traffic, cop, and abandoned cars
    for (const car of this.traffic.getCars()) {
      car.groundElevation = this.city.getDuneHeightAt(car.root.position.x, car.root.position.z)
      car.root.position.y = car.groundElevation + car.climbLift
    }
    for (const cop of this.pursuit.getCars()) {
      cop.groundElevation = this.city.getDuneHeightAt(cop.root.position.x, cop.root.position.z)
      cop.root.position.y = cop.groundElevation + cop.climbLift
    }
    for (const car of this.abandonedCars) {
      car.groundElevation = this.city.getDuneHeightAt(car.root.position.x, car.root.position.z)
      car.root.position.y = car.groundElevation + car.climbLift
    }
    if (this.rallyRace) {
      for (const comp of this.rallyRace.getCompetitors()) {
        const duneY = this.city.getDuneHeightAt(comp.car.root.position.x, comp.car.root.position.z)
        comp.car.groundElevation = duneY
        if (!this.rallyRace.raceStarted) {
          comp.car.root.position.y = Math.max(0.08, duneY + 0.08)
        }
      }
    }

    const pedestrianHits = !this.inPlane ? this.pedestrians.update(dt, actorPosition, actorYaw, this.inVehicle ? speed : 0) : 0

    if (!this.inPlane && this.city.isWater(actorPosition.x, actorPosition.z)) {
      if (this.inVehicle) {
        this.player.speed *= Math.max(0, 1 - 3.8 * dt)
        this.sparks.emitWaterSplash(actorPosition, false)
      } else {
        this.character.speed *= Math.max(0, 1 - 3.8 * dt)
        // Efeito da água pulando em tamanho reduzido e sutil para o personagem palito
        if (Math.abs(this.character.speed) > 0.15 || Math.random() < 0.25) {
          this.sparks.emitWaterSplash(actorPosition, true)
        }
      }
      if (this.elapsed - this.lastImpact > 1.2) {
        this.lastImpact = this.elapsed
        this.sound.effect('crash')
        if (Math.abs(actorPosition.x) >= 1540) {
          this.showToast('🌊 NO OCEANO // CUIDADO COM A CORRENTEZA DO MAR ABERTO')
        } else {
          this.showToast('NO RIO // CUIDADO COM A CORRENTEZA')
        }
      }
    }

    for (const point of traffic.collisionPoints) this.sparks.emit(point)
    for (const pt of traffic.explosions) {
      this.sparks.emitExplosion(pt)
      this.sound.effect('explosion')
    }
    for (const pt of traffic.smokingPositions) {
      this.sparks.emitSmoke(pt, 0.85)
    }

    if (!this.inPlane && traffic.playerCollisions > 0) {
      if (this.elapsed - this.lastPoliceCollision > 2.0) {
        this.addHeat(3 * traffic.playerCollisions)
        this.showToast('COLISÃO NO TRÂNSITO // POLÍCIA ALERTADA')
      }
      this.sound.effect('crash')

      if (this.inVehicle) {
        const hit = this.player.registerHit('vehicle', 0.38)
        if (hit.hitRegistered) {
          if (hit.isNewExplosion) {
            this.sparks.emitExplosion(this.player.root.position)
            this.sound.effect('explosion')
            this.endRun('explosion')
            return
          } else if (this.player.isSmoking && hit.hits === this.player.smokeThreshold) {
            this.showToast('MOTOR FUMEGANDO // DANIFICADO')
          }
        }
      }
    }

    for (let index = this.abandonedCars.length - 1; index >= 0; index -= 1) {
      const abandoned = this.abandonedCars[index]
      const dist = abandoned.root.position.distanceTo(actorPosition)
      if (dist > 220 && abandoned !== this.monsterTruck) {
        abandoned.dispose()
        this.abandonedCars.splice(index, 1)
      } else {
        if (abandoned.isSmoking) {
          abandoned.smokeTimer += dt
          if (abandoned.smokeTimer >= 0.1) {
            abandoned.smokeTimer = 0
            this.sparks.emitSmoke(abandoned.getHoodPosition(), 0.8)
          }
        }
        if (Math.abs(abandoned.speed) > 0.05) {
          abandoned.speed *= Math.max(0, 1 - 2.5 * dt)
          abandoned.integrateMovement(dt)
        } else if (abandoned.police) {
          abandoned.updateGiroflex(dt)
        }
        if (this.inVehicle && this.player.collideWith(abandoned, dt)) {
          this.sparks.emit(this.player.root.position)
          this.sound.effect('crash')
          const hit = this.player.registerHit('vehicle', 0.38)
          const aHit = abandoned.registerHit('vehicle', 0.38)
          if (hit.isNewExplosion) {
            this.sparks.emitExplosion(this.player.root.position)
            this.sound.effect('explosion')
            this.endRun('explosion')
            return
          }
          if (aHit.isNewExplosion) {
            this.sparks.emitExplosion(abandoned.root.position)
            this.sound.effect('explosion')
          }
        }
      }
    }

    if (!this.inPlane && collided && this.elapsed - this.lastImpact > 0.8) {
      this.lastImpact = this.elapsed
      if (this.elapsed - this.lastPoliceCollision > 2.0 && this.wanted.level === 0) {
        this.addHeat(8)
        this.showToast('COLISÃO // A POLÍCIA FOI ALERTADA')
      }
      this.sound.effect('crash')
      void triggerHapticImpact('heavy')
    }

    if (!this.inPlane && collided && this.inVehicle) {
      const hit = this.player.registerHit('building', 0.35)
      if (hit.hitRegistered) {
        if (hit.isNewExplosion) {
          this.sparks.emitExplosion(this.player.root.position)
          this.sound.effect('explosion')
          void triggerHapticNotification('error')
          this.endRun('explosion')
          return
        } else if (this.player.isSmoking && hit.hits === this.player.smokeThreshold) {
          this.showToast('MOTOR FUMEGANDO // DANIFICADO')
        }
      }
    }

    if (this.inVehicle && this.player.isSmoking) {
      this.player.smokeTimer += dt
      if (this.player.smokeTimer >= 0.08) {
        this.player.smokeTimer = 0
        this.sparks.emitSmoke(this.player.getHoodPosition(), 1.3)
      }
    }

    if (pedestrianHits > 0) {
      if (this.inVehicle) {
        const oldLvl = this.wanted.level
        this.wanted.addLevels(pedestrianHits)
        if (this.wanted.level > oldLvl) {
          this.onLevelUp()
        }
      } else {
        this.addHeat(6 * pedestrianHits)
      }
      const earnedCoin = Math.round(pedestrianHits * 25 * this.tokenMultiplier)
      this.cash += earnedCoin
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.rewardXp(1 * pedestrianHits)
      this.sound.effect('crash')
      this.sound.effect('coin')
      this.showToast(pedestrianHits > 1 ? `PEDESTRES ATROPELADOS // +$${earnedCoin} MOEDAS! PROCURADO +${pedestrianHits} NÍVEIS! (+${1 * pedestrianHits} XP)` : `PEDESTRE ATROPELADO // +$${earnedCoin} MOEDAS! PROCURADO +1 NÍVEL! (+1 XP)`)
      this.updateHud()
    }

    const coins = this.city.collectAt(actorPosition.x, actorPosition.z)
    if (coins > 0) {
      const earned = Math.round(coins * 25 * this.tokenMultiplier)
      this.cash += earned
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.rewardXp(1 * coins)
      this.sound.effect('coin')
      this.showToast(`FICHA RECOLHIDA +$${earned}${this.tokenMultiplier > 1 ? ' (FICHAS 2X)' : ''} (+${1 * coins} XP)`)
    }

    const oldLevel = this.wanted.level
    this.wanted.update(dt, actorSpeed)

    const pursuit = this.pursuit.update(dt, this.player, actorPosition, !this.inVehicle && !this.inPlane, actorSpeed, (x, z, r) => this.city.collides(x, z, r))
    if (this.zombieArena.active) {
      const arenaInfo = this.city.getZombieArenaInfo()
      for (const cop of this.pursuit.getCars()) {
        if (Math.abs(cop.root.position.x - arenaInfo.x) <= arenaInfo.width / 2 + 1.5 &&
            Math.abs(cop.root.position.z - arenaInfo.z) <= arenaInfo.depth / 2 + 1.5) {
          const dx = cop.root.position.x - arenaInfo.x
          const dz = cop.root.position.z - arenaInfo.z
          const dist = Math.hypot(dx, dz) || 1
          const pushDist = arenaInfo.width / 2 + 2.5
          cop.root.position.x = arenaInfo.x + (dx / dist) * pushDist
          cop.root.position.z = arenaInfo.z + (dz / dist) * pushDist
          cop.speed *= -0.2
        }
      }
    }
    for (const point of pursuit.collisionPoints) this.sparks.emit(point)
    for (const pt of pursuit.explosions) {
      this.sparks.emitExplosion(pt)
      this.sound.effect('explosion')
      this.cash += Math.round(200 * this.tokenMultiplier)
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.rewardXp(5)
      this.showToast('VIATURA DESTRUÍDA! +$200 (+5 XP)')

      // Rampage / Modo Fúria Progress
      if (this.rampageActive) {
        this.rampagePoliceDestroyed++
        this.rewardXp(3)
        this.updateRampageMissionUI()
        if (this.rampagePoliceDestroyed >= this.rampageTargetPolice && !this.rampageCompleted) {
          this.rampageCompleted = true
          this.rampageActive = false
          this.hasUrbanDestroyerTrophy = true
          localStorage.setItem('smash_trophy_urban', 'true')
          this.cash += 4000
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.rewardXp(120)
          this.sound.effect('upgrade')
          this.showToast('🏆 RAMPAGE CONCLUÍDO! TROFÉU "DESTRUIDOR URBANO" +$4.000 +10.000 PTS (+120 XP)!')
          const justCompleted = this.missions.recordRampagePolice(15)
          for (const m of justCompleted) this.completeMission(m)
          this.updateHud()
          this.updateMissionCards()
        }
      }
    }
    for (const pt of pursuit.smokingPositions) {
      this.sparks.emitSmoke(pt, 0.9)
    }

    // ==========================================
    // RIO, BOIAR, NADAR & CRONÔMETRO DE FÔLEGO (30s)
    // ==========================================
    const playerCarInWater = this.inVehicle && this.city.isInWater(this.player.root.position.x, this.player.root.position.z)
    this.player.inWater = playerCarInWater

    if (playerCarInWater && this.inVehicle) {
      // Eject player palito to the side of the vehicle!
      const carPosition = this.player.root.position
      const rightX = Math.cos(this.player.yaw)
      const rightZ = -Math.sin(this.player.yaw)
      const exitOffset = 2.4 // Thrown slightly further out to the side
      const side = Math.random() < 0.5 ? -1 : 1
      const exitX = carPosition.x + rightX * exitOffset * side
      const exitZ = carPosition.z + rightZ * exitOffset * side

      this.player.setRiderVisible(false)
      this.character.setPosition(exitX, exitZ, this.player.yaw)
      this.character.root.visible = true
      this.inVehicle = false
      this.inPlane = false
      if (this.cameraMode === 'cockpit') this.cameraMode = 'chase'
      this.input.clear()
      this.updateVehicleButton()
      this.updateCameraButton()
      this.updateCamera(1)
      this.updateHud()

      this.sound.effect('crash') // sound cue for ejection
      this.showToast('EJEÇÃO AUTOMÁTICA // O VEÍCULO CAIU NA ÁGUA!')

      if (this.player.kind === 'fuel_tanker' && (this.tankerMissionStage === 'survive' || this.tankerMissionStage === 'deliver')) {
        this.tankerMissionStage = 'none'
        this.tankerMissionTimer = 60.0
        this.updateTankerMissionUI()
        this.showToast('MISSÃO FALHOU // CAMINHÃO CAIU NA ÁGUA!')
      }
    }

    const charInWater = !this.inVehicle && !this.inPlane && this.city.isInWater(this.character.root.position.x, this.character.root.position.z)
    const inWater = playerCarInWater || charInWater

    for (const car of this.traffic.getCars()) car.inWater = this.city.isInWater(car.root.position.x, car.root.position.z)
    for (const cop of this.pursuit.getCars()) cop.inWater = this.city.isInWater(cop.root.position.x, cop.root.position.z)

    if (inWater) {
      this.waterTimer = Math.max(0, this.waterTimer - dt)
      this.updateWaterTimerUI(true)
      if (this.waterTimer <= 0) {
        this.endRun('drowned')
        return
      }
    } else {
      if (this.waterTimer < 30.0) {
        this.waterTimer = 30.0
        this.updateWaterTimerUI(false)
      }
    }

    // Automatic wanted level decay removed per game rules. Wanted level can only be reduced by purchasing items in the Shop.

    // Previne que o carro do jogador ou viaturas penetrem dentro dos prédios
    if (this.inVehicle) {
      const wallRes = this.city.resolveCollision(this.player.root.position.x, this.player.root.position.z, 1.4)
      if (wallRes.collided) {
        this.player.root.position.x = wallRes.x
        this.player.root.position.z = wallRes.z
        if (this.city.getGraphicsMode() === 'high' && Math.abs(this.player.speed) > 1.8) {
          const impactX = wallRes.x - wallRes.normalX * 1.3
          const impactZ = wallRes.z - wallRes.normalZ * 1.3
          const impactY = this.player.root.position.y + 0.8
          this.city.addWallDeformation(impactX, impactY, impactZ, wallRes.normalX, wallRes.normalZ, Math.abs(this.player.speed) / 6.0)
          this.sparks.emitMasonryDebris(new THREE.Vector3(impactX, impactY, impactZ), wallRes.normalX, wallRes.normalZ)
        }
      }
    }
    for (const cop of this.pursuit.getCars()) {
      const copWall = this.city.resolveCollision(cop.root.position.x, cop.root.position.z, 1.3)
      if (copWall.collided) {
        cop.root.position.x = copWall.x
        cop.root.position.z = copWall.z
        if (this.city.getGraphicsMode() === 'high' && Math.abs(cop.speed) > 2.5) {
          const impactX = copWall.x - copWall.normalX * 1.2
          const impactZ = copWall.z - copWall.normalZ * 1.2
          const impactY = cop.root.position.y + 0.8
          this.city.addWallDeformation(impactX, impactY, impactZ, copWall.normalX, copWall.normalZ, Math.abs(cop.speed) / 6.0)
          this.sparks.emitMasonryDebris(new THREE.Vector3(impactX, impactY, impactZ), copWall.normalX, copWall.normalZ)
        }
        cop.speed *= -0.2
      }
    }

    if (pursuit.vehicleCollisions > 0 || pursuit.isColliding) {
      this.lastPoliceCollision = this.elapsed
    }

    // ==========================================
    // NÍVEL 9 E 10: TANQUES E HELICÓPTEROS MILITARES
    // ==========================================
    const level = this.wanted.level

    if (level >= 9) {
      // 1. Spawning Tanques Militares (Nível 9 e 10)
      this.tankSpawnTimer -= dt
      const targetTanks = level >= 10 ? 3 : 2
      if (this.tanks.length < targetTanks && this.tankSpawnTimer <= 0) {
        const side = (Math.random() - 0.5) * 64
        const streetX = Math.round((actorPosition.x + side) / 48) * 48
        const tank = new Tank(this.scene, streetX, actorPosition.z + 75 + Math.random() * 35, 0)
        this.tanks.push(tank)
        this.tankSpawnTimer = 3.8
        this.showToast('ALERTA MÁXIMO // TANQUE DE GUERRA MOBILIZADO!')
      }

      // 2. Spawning Helicópteros de Ataque (Nível 9 e 10)
      this.heliSpawnTimer -= dt
      const targetHelis = level >= 10 ? 2 : 1
      if (this.helicopters.length < targetHelis && this.heliSpawnTimer <= 0) {
        const side = (Math.random() - 0.5) * 80
        const startAlt = this.inPlane ? this.plane.altitude + 15 : 22
        const heli = new Helicopter(this.scene, actorPosition.x + side, actorPosition.z + 85 + Math.random() * 40, startAlt)
        this.helicopters.push(heli)
        this.heliSpawnTimer = 4.2
        this.showToast('ALERTA AÉREO // HELICÓPTERO MILITAR NO ESPAÇO AÉREO!')
      }
    }

    // 3. Atualização e Combate dos Tanques
    for (let index = this.tanks.length - 1; index >= 0; index -= 1) {
      const tank = this.tanks[index]
      const dist = tank.root.position.distanceTo(actorPosition)

      if (dist > 280 || (tank.exploded && tank.hitCooldown <= 0)) {
        tank.dispose()
        this.tanks.splice(index, 1)
        continue
      }

      if (tank.isSmoking) {
        tank.smokeTimer += dt
        if (tank.smokeTimer >= 0.08) {
          tank.smokeTimer = 0
          this.sparks.emitSmoke(tank.getHoodPosition(), 1.6)
        }
      }

      if (!tank.exploded) {
        const tankFire = tank.update(dt, actorPosition, (x, z, r) => this.city.resolveCollision(x, z, r))
        if (tankFire.readyToFire) {
          this.projectiles.fire(tankFire.fireOrigin, tankFire.fireTarget, 'tank', 44)
          this.sound.effect('explosion')
          this.sparks.emitExplosion(tankFire.fireOrigin)
        }

        // Colisão com Carro do Jogador (Tanque tem 80 colisões de resistência)
        if (this.inVehicle && tank.collideWithCar(this.player)) {
          this.sound.effect('crash')
          this.sparks.emit(this.player.root.position)
          const hitTank = tank.registerHit('vehicle', 0.28)
          const hitPlayer = this.player.registerHit('vehicle', 0.38)

          if (hitTank.isNewExplosion) {
            this.sparks.emitExplosion(tank.root.position)
            this.sound.effect('explosion')
            this.cash += 1500
            localStorage.setItem(CASH_KEY, String(this.cash))
            this.showToast('TANQUE MILITAR DESTRUÍDO (80/80 IMPACTOS)! +$1.500')
          } else {
            this.showToast(`BLINDAGEM DO TANQUE: ${tank.maxHits - tank.hits}/${tank.maxHits} RESTANTES`)
          }

          if (hitPlayer.isNewExplosion) {
            this.sparks.emitExplosion(this.player.root.position)
            this.sound.effect('explosion')
            this.endRun('explosion')
            return
          }
        }

        // Colisão com Avião Bimotor
        if (this.inPlane) {
          const distToTank = this.plane.root.position.distanceTo(tank.root.position)
          if (distToTank < 3.8) {
            const hitTank = tank.registerHit('vehicle', 0.3)
            const hitPlane = this.plane.registerHit('vehicle', 0.4)
            this.sound.effect('crash')
            this.sparks.emit(this.plane.root.position)

            if (hitTank.isNewExplosion) {
              this.sparks.emitExplosion(tank.root.position)
              this.sound.effect('explosion')
              this.cash += 1500
              localStorage.setItem(CASH_KEY, String(this.cash))
              this.showToast('TANQUE DESTRUÍDO POR IMPACTO AÉREO! +$1.500')
            }

            if (hitPlane.isNewExplosion) {
              this.sparks.emitExplosion(this.plane.root.position)
              this.sound.effect('explosion')
              this.endRun('plane_explosion')
              return
            }
          }
        }
      }
    }

    // 4. Atualização e Combate dos Helicópteros
    for (let index = this.helicopters.length - 1; index >= 0; index -= 1) {
      const heli = this.helicopters[index]
      const dist = heli.root.position.distanceTo(actorPosition)

      if (dist > 300 || (heli.exploded && heli.hitCooldown <= 0)) {
        heli.dispose()
        this.helicopters.splice(index, 1)
        continue
      }

      if (heli.isSmoking) {
        heli.smokeTimer += dt
        if (heli.smokeTimer >= 0.08) {
          heli.smokeTimer = 0
          this.sparks.emitSmoke(heli.getEnginePosition(), 1.4)
        }
      }

      if (!heli.exploded) {
        const heliFire = heli.update(dt, actorPosition)
        if (heliFire.readyToFire) {
          this.projectiles.fire(heliFire.fireOrigin, heliFire.fireTarget, 'helicopter', 48)
          this.sound.effect('crash')
          this.sparks.emit(heliFire.fireOrigin)
        }

        // Colisão aérea com Avião
        if (this.inPlane) {
          const distToHeli = this.plane.root.position.distanceTo(heli.root.position)
          if (distToHeli < 4.6) {
            const hitHeli = heli.registerHit('collision', 0.35)
            const hitPlane = this.plane.registerHit('vehicle', 0.4)
            this.sound.effect('crash')
            this.sparks.emit(this.plane.root.position)

            if (hitHeli.isNewExplosion) {
              this.sparks.emitExplosion(heli.root.position)
              this.sound.effect('explosion')
              this.cash += 1000
              localStorage.setItem(CASH_KEY, String(this.cash))
              this.showToast('HELICÓPTERO MILITAR DESTRUÍDO NO AR! +$1.000')
            }

            if (hitPlane.isNewExplosion) {
              this.sparks.emitExplosion(this.plane.root.position)
              this.sound.effect('explosion')
              this.endRun('plane_explosion')
              return
            }
          }
        }
      }
    }

    // 5. Atualização de Projéteis Militares, Avião & King Kong
    const projHits = this.projectiles.update(
      dt,
      (x, y, z, r) => this.city.collides3D(x, y, z, r),
      this.inVehicle ? this.player.root.position : null,
      this.inPlane ? this.plane.root.position : null,
      !this.inVehicle && !this.inPlane ? this.character.root.position : null,
      (pos, radius) => this.kingKong.checkHit(pos, radius),
    )

    for (const pHit of projHits) {
      if (pHit.hitType === 'king_kong') {
        const hitRes = this.kingKong.registerHit()
        this.sparks.emitExplosion(pHit.position)
        this.sound.effect('roar')
        if (hitRes.defeated) {
          this.sparks.emitExplosion(hitRes.position)
          this.sound.effect('explosion')
          this.sound.effect('mission')
          this.kingKongMissionStage = 'completed'
          this.kingKongCompletedBannerTimer = 8.0
          if (pHit.source === 'blaster' || (this.inVehicle && this.player.kind === 'monster_truck')) {
            this.monsterMissionKongCompleted = true
            this.cash += 6000
            this.distance += 3500
            localStorage.setItem(CASH_KEY, String(this.cash))
            this.showToast('🏆 VITÓRIA ÉPICA! ROBÔ TRANSFORMERS DERRUBOU O KING KONG DO ARRANHA-CÉU! +$6.000 (+25.000 PTS)')
          } else {
            this.cash += 5000
            this.distance += 2500
            localStorage.setItem(CASH_KEY, String(this.cash))
            this.showToast('🏆 VITÓRIA ÉPICA! KING KONG DERRUBADO DO ARRANHA-CÉU! +$5.000 (+15.000 PTS)')
          }
        } else {
          if (pHit.source === 'blaster') {
            this.showToast(`💥 CANHÃO DO ROBÔ TRANSFORMERS ATINGIU O KING KONG! [${hitRes.remainingHp} / 50 HP]`)
          } else {
            this.showToast(`🎯 DISPARO AÉREO NO KING KONG! [${hitRes.remainingHp} / 50 HP]`)
          }
        }
        this.updateKingKongMissionUI()
        this.updateMonsterMissionUI()
      } else if (pHit.hitType === 'building') {
        this.sparks.emitExplosion(pHit.position)
        this.sound.effect('crash')
      } else if (pHit.hitType === 'player_car' && this.inVehicle) {
        this.sparks.emitExplosion(pHit.position)
        this.sound.effect('explosion')
        const carHit = this.player.registerHit('vehicle', 0.35)
        this.showToast('CARRO ATINGIDO POR DISPARO MILITAR!')
        if (carHit.isNewExplosion) {
          this.endRun('explosion')
          return
        }
      } else if (pHit.hitType === 'player_plane' && this.inPlane) {
        this.sparks.emitExplosion(pHit.position)
        this.sound.effect('explosion')
        const planeHit = this.plane.registerHit('vehicle', 0.35)
        this.showToast('AVIÃO BIMOTOR ATINGIDO POR DISPARO AÉREO!')
        if (planeHit.isNewExplosion) {
          this.endRun('plane_explosion')
          return
        }
      } else if (pHit.hitType === 'player_character' && !this.inVehicle && !this.inPlane) {
        this.sparks.emitExplosion(pHit.position)
        this.sound.effect('explosion')
        this.showToast('ATINGIDO POR DISPARO MILITAR!')
        this.endRun('explosion')
        return
      }
    }

    if (this.wanted.level > oldLevel) this.onLevelUp()
    if (!this.inPlane && pursuit.vehicleCollisions > 0) {
      this.sound.effect('crash')
      this.showToast(pursuit.vehicleCollisions > 1 ? 'BATIDA EM VIATURAS' : 'BATIDA COM VIATURA')

      if (this.inVehicle) {
        const hit = this.player.registerHit('vehicle', 0.38)
        if (hit.hitRegistered) {
          if (hit.isNewExplosion) {
            this.sparks.emitExplosion(this.player.root.position)
            this.sound.effect('explosion')
            this.endRun('explosion')
            return
          } else if (this.player.isSmoking && hit.hits === this.player.smokeThreshold) {
            this.showToast('MOTOR FUMEGANDO // DANIFICADO')
          }
        }
      }
    }
    if (pursuit.closeCalls > 0) {
      this.cash += pursuit.closeCalls * 12
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.sound.effect('coin')
      this.showToast('QUASE // VIATURA ESCAPADA')
    }
    const event: MissionEvent = {
      distance: distanceDelta,
      coins,
      time: dt,
      wanted: this.wanted.level,
      closeCalls: pursuit.closeCalls,
      rings: this.inPlane ? this.plane.consecutiveRings : undefined,
    }
    const completed = this.missions.update(dt, event)
    for (const mission of completed) this.completeMission(mission)
    this.checkMissionTeleportDiscoveries(actorPosition)
    this.sound.update(this.inPlane ? this.plane.speed : this.inVehicle ? this.player.speed : 0, this.wanted.level)

    // Atualização das Missões do Caminhão Tanque
    this.updateTankerMission(dt)
    // Atualização da Missão do Ônibus (Transporte de Passageiros)
    this.updateBusMission(dt)
    // Atualização da Missão do King Kong & Avião Bimotor
    this.updateKingKongMission(dt, controls)
    // Atualização das Missões do Monster Truck Cyber & Robô Transformers
    this.updateMonsterMission(dt, controls)
    // Atualização da Missão do Caminhão Cegonha (Recolher Carros)
    this.updateHaulerMission(dt)
    // 1. Missão de Táxi / Corrida Maluca (GTA Vice City / San Andreas)
    this.updateTaxiMission(dt)
    // 2. Missão Carro-Bomba / Velocidade Máxima (GTA III Mike Lips Lunch)
    this.updateBombMission(dt)
    // 3. Modo Fúria / Rampage (GTA 2 / GTA Vice City)
    this.updateRampageMission(dt)
    // 4. Corrida de Rally nas Dunas (6 Carros)
    this.updateRallyRace(dt)

    // 4.5. Corrida Contra o Tempo (3 etapas pelas ruas com arcos e cronômetro)
    if (this.timeTrial.active) {
      this.timeTrialPanel?.classList.remove('hidden')
    } else {
      this.timeTrialPanel?.classList.add('hidden')
    }
    this.timeTrial.update(
      dt,
      this.inVehicle ? this.player.root.position : this.character.root.position,
      this.inVehicle,
      this.inVehicle ? this.player.speed : this.character.speed,
      this.inVehicle ? this.player.yaw : this.character.yaw
    )

    // 5. Arena de Sobrevivência contra Zumbis e Monstros
    const nearZombieArena = this.city.isNearZombieArenaEntrance(actorPosition.x, actorPosition.z)
    if (this.zombieArenaPrompt) {
      if (nearZombieArena && !this.zombieArena.active) {
        this.zombieArenaPrompt.classList.remove('hidden')
      } else {
        this.zombieArenaPrompt.classList.add('hidden')
      }
    }

    if (this.zombieArena.active) {
      this.zombieArena.update(dt, actorPosition, this.character)
    }

    if (!this.inPlane && !this.zombieArena.active && pursuit.busted) this.endRun('busted')
    this.hudTimer += dt
    if (this.hudTimer >= 0.1) {
      this.hudTimer = 0
      this.updateHud()
      this.updateMissionCards()
      if (!this.inVehicle && !this.inPlane) this.updateVehicleButton()
    }
  }

  private addHeat(amount: number): void {
    const oldLevel = this.wanted.level
    this.wanted.addHeat(amount)
    if (this.wanted.level > oldLevel) this.onLevelUp()
  }

  private onLevelUp(): void {
    this.sound.effect('wanted')
    const level = this.wanted.level
    if (level === 10) {
      this.showToast('NÍVEL 10 // ALERTA MÁXIMO MILITAR! TANQUES E HELICÓPTEROS!')
    } else if (level === 9) {
      this.showToast('NÍVEL 9 // TANQUES E HELICÓPTEROS DE GUERRA ENTRARAM EM COMBATE!')
    } else if (level >= 7) {
      this.showToast(`NÍVEL ${level} // FORÇA TÁTICA AVANÇADA`)
    } else {
      this.showToast(`NÍVEL ${level} // POLÍCIA EM ALERTA`)
    }
    this.updateHud()
  }

  private completeMission(mission: MissionState): void {
    this.cash += mission.reward
    localStorage.setItem(CASH_KEY, String(this.cash))
    this.rewardXp(100)
    this.sound.effect('mission')
    this.showToast(`CONTRATO CUMPRIDO  +$${mission.reward} (+100 XP)`)
    this.updateHud()
  }

  private updateTankerMission(dt: number): void {
    if (this.tankerMissionStage === 'survive') {
      // Se o caminhão explodiu, a missão falha
      if (this.player.exploded) {
        this.tankerMissionStage = 'none'
        this.sound.effect('explosion')
        this.showToast('MISSÃO FALHOU // O CAMINHÃO TANQUE EXPLODIU!')
        this.updateTankerMissionUI()
        return
      }

      // O cronômetro conta de 60s até 0s enquanto o jogador estiver dirigindo o caminhão
      if (this.inVehicle && this.player.kind === 'fuel_tanker') {
        const prevSec = Math.ceil(this.tankerMissionTimer)
        this.tankerMissionTimer = Math.max(0, this.tankerMissionTimer - dt)
        const currSec = Math.ceil(this.tankerMissionTimer)

        if (currSec < prevSec && currSec <= 5 && currSec > 0) {
          this.sound.effect('coin')
        }

        if (this.tankerMissionTimer <= 0) {
          // Quando sobreviver aos 60s sem explodir, inicia a segunda missão!
          this.tankerMissionStage = 'deliver'
          this.cash += 500
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.sound.effect('mission')
          this.sparks.emitExplosion(this.player.root.position)
          this.showToast('MISSÃO 1 CUMPRIDA! (+$500) // INICIANDO MISSÃO 2: LEVE O CAMINHÃO À GARAGEM!')
        }
      }
      this.updateTankerMissionUI()
    } else if (this.tankerMissionStage === 'deliver') {
      if (this.player.exploded) {
        this.tankerMissionStage = 'none'
        this.sound.effect('explosion')
        this.showToast('MISSÃO FALHOU // O CAMINHÃO TANQUE EXPLODIU ANTES DA ENTREGA!')
        this.updateTankerMissionUI()
        return
      }

      // Verifica se o caminhão tanque chegou à garagem indicada no mapa
      if (this.inVehicle && this.player.kind === 'fuel_tanker') {
        const garage = this.city.getFuelGarageInfo()
        const distToGarage = Math.hypot(
          this.player.root.position.x - garage.deliveryX,
          this.player.root.position.z - garage.deliveryZ,
        )

        if (distToGarage <= garage.deliveryRadius) {
          // Segunda missão termina e o jogador ganha pontuação e dinheiro!
          this.tankerMissionStage = 'completed'
          this.tankerCompletedBannerTimer = 7.0
          this.cash += 2500
          this.distance += 500
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.sound.effect('mission')
          this.sparks.emitExplosion(this.player.root.position)
          this.showToast('MISSÃO 2 CUMPRIDA! CAMINHÃO ENTREGUE NA GARAGEM! +$2.500 (+5.000 PTS)')
          
          // Ejetar automaticamente o personagem palito de dentro do caminhão e posicioná-lo ao lado do caminhão
          this.player.speed = 0
          const carPos = this.player.root.position
          const rightX = Math.cos(this.player.yaw)
          const rightZ = -Math.sin(this.player.yaw)
          const exitOffset = 2.8
          const exitX = carPos.x + rightX * exitOffset
          const exitZ = carPos.z + rightZ * exitOffset
          this.player.setRiderVisible(false)
          this.character.setPosition(exitX, exitZ, this.player.yaw)
          this.character.root.visible = true
          this.inVehicle = false
          this.inPlane = false
          if (this.cameraMode === 'cockpit') this.cameraMode = 'chase'
          this.input.clear()
          this.updateVehicleButton()
          this.updateCameraButton()
          this.updateCamera(1)
          this.updateHud()
        }
      }
      this.updateTankerMissionUI()
    } else if (this.tankerMissionStage === 'completed') {
      if (this.tankerCompletedBannerTimer > 0) {
        this.tankerCompletedBannerTimer -= dt
        if (this.tankerCompletedBannerTimer <= 0) {
          this.tankerMissionStage = 'none'
        }
      }
      this.updateTankerMissionUI()
    } else {
      this.updateTankerMissionUI()
    }
  }

  private updateTankerMissionUI(): void {
    if (!this.tankerMissionPanel) return

    if (this.tankerMissionStage === 'survive') {
      this.tankerMissionPanel.classList.remove('hidden', 'stage-deliver', 'stage-completed')
      this.tankerMissionStageEl.textContent = 'MISSÃO 1 // 60s'
      this.tankerTimerLabelEl.textContent = 'CRONÔMETRO:'
      this.tankerTimerValEl.textContent = `${this.tankerMissionTimer.toFixed(1)}s`
      const percent = Math.max(0, Math.min(100, (this.tankerMissionTimer / 60.0) * 100))
      this.tankerTimerFillEl.style.width = `${percent}%`

      const remainingHits = Math.max(0, 4 - this.player.hits)
      this.tankerDurabilityEl.textContent = `RESISTÊNCIA: ${remainingHits} / 4 COLISÕES`

      if (!this.inVehicle || this.player.kind !== 'fuel_tanker') {
        this.tankerInstructionEl.textContent = '⚠ RETORNE AO CAMINHÃO TANQUE!'
        this.tankerInstructionEl.style.color = '#ff4438'
      } else {
        this.tankerInstructionEl.textContent = 'NÃO EXPLODA O CAMINHÃO!'
        this.tankerInstructionEl.style.color = '#ffb703'
      }
    } else if (this.tankerMissionStage === 'deliver') {
      this.tankerMissionPanel.classList.remove('hidden', 'stage-completed')
      this.tankerMissionPanel.classList.add('stage-deliver')
      this.tankerMissionStageEl.textContent = 'MISSÃO 2 // LEVE À GARAGEM'
      this.tankerTimerLabelEl.textContent = 'DISTÂNCIA ATÉ A GARAGEM:'

      const garage = this.city.getFuelGarageInfo()
      const carPos = this.inVehicle ? this.player.root.position : this.character.root.position
      const dist = Math.hypot(carPos.x - garage.deliveryX, carPos.z - garage.deliveryZ)
      this.tankerTimerValEl.textContent = `${Math.round(dist)} m`

      const distProgress = Math.max(0, Math.min(100, 100 - (dist / 350) * 100))
      this.tankerTimerFillEl.style.width = `${distProgress}%`

      const remainingHits = Math.max(0, 4 - this.player.hits)
      this.tankerDurabilityEl.textContent = `RESISTÊNCIA: ${remainingHits} / 4 COLISÕES`

      if (!this.inVehicle || this.player.kind !== 'fuel_tanker') {
        this.tankerInstructionEl.textContent = '⚠ RETORNE AO CAMINHÃO TANQUE!'
        this.tankerInstructionEl.style.color = '#ff4438'
      } else {
        this.tankerInstructionEl.textContent = 'SIGA O MARCADOR 🎯 NO MAPA / RADAR!'
        this.tankerInstructionEl.style.color = '#38bdf8'
      }
    } else if (this.tankerMissionStage === 'completed') {
      this.tankerMissionPanel.classList.remove('hidden', 'stage-deliver')
      this.tankerMissionPanel.classList.add('stage-completed')
      this.tankerMissionStageEl.textContent = '✓ MISSÃO CONCLUÍDA!'
      this.tankerTimerLabelEl.textContent = 'RECOMPENSA GANHA:'
      this.tankerTimerValEl.textContent = '+$2.500 (+5.000 PTS)'
      this.tankerTimerFillEl.style.width = '100%'
      this.tankerDurabilityEl.textContent = 'CAMINHÃO ENTREGUE INTACTO'
      this.tankerInstructionEl.textContent = 'GARAGEM DE COMBUSTÍVEL ABASTECIDA!'
      this.tankerInstructionEl.style.color = '#3ddc84'
    } else {
      this.tankerMissionPanel.classList.add('hidden')
    }
  }

  private updateBusMission(dt: number): void {
    const isPlayerInBus = this.inVehicle && this.player.kind === 'bus' && !this.player.exploded
    const busRes = this.busPassengers.update(dt, this.player.root.position, isPlayerInBus)

    if (busRes.collected) {
      this.sound.effect('coin')
      if (busRes.pos) this.sparks.emit(busRes.pos)
      this.cash += 200
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.showToast(`PASSAGEIRO EMBARCADO! [${this.busPassengers.count}/${this.busPassengers.target}] +$200`)

      if (this.busPassengers.isCompleted && this.busMissionStage === 'active') {
        this.busMissionStage = 'completed'
        this.busCompletedBannerTimer = 7.0
        this.cash += 2000
        this.distance += 400
        localStorage.setItem(CASH_KEY, String(this.cash))
        this.sound.effect('mission')
        this.sparks.emitExplosion(this.player.root.position)
        this.showToast('MISSÃO DO ÔNIBUS CONCLUÍDA! 6 PASSAGEIROS EMBARCADOS! +$2.000 (+4.000 PTS)')
      }
    }

    if (this.busMissionStage === 'completed') {
      if (this.busCompletedBannerTimer > 0) {
        this.busCompletedBannerTimer -= dt
        if (this.busCompletedBannerTimer <= 0) {
          this.busMissionStage = 'none'
          this.busPassengers.clear()
        }
      }
    }

    this.updateBusMissionUI()
  }

  private updateBusMissionUI(): void {
    if (!this.busMissionPanel) return

    if (this.busMissionStage === 'active') {
      this.busMissionPanel.classList.remove('hidden', 'completed')
      this.busMissionStageEl.textContent = 'TRANSPORTE DE PASSAGEIROS'
      const count = this.busPassengers.count
      const target = this.busPassengers.target
      this.busCountValEl.textContent = `${count} / ${target}`

      const fillPercent = Math.min(100, (count / target) * 100)
      this.busTimerFillEl.style.width = `${fillPercent}%`

      const carPos = this.inVehicle ? this.player.root.position : this.character.root.position
      const nearestDist = this.busPassengers.getNearestPassengerDistance(carPos)

      if (nearestDist !== null) {
        this.busNearestDistEl.textContent = `PRÓXIMO PASSAGEIRO: ${Math.round(nearestDist)} m`
      } else {
        this.busNearestDistEl.textContent = 'TODOS EMBARCADOS!'
      }

      if (!this.inVehicle || this.player.kind !== 'bus') {
        this.busInstructionEl.textContent = '⚠ RETORNE AO ÔNIBUS!'
        this.busInstructionEl.style.color = '#ff4438'
      } else {
        this.busInstructionEl.textContent = 'PASSE POR CIMA DA PESSOA PARA EMBARCAR!'
        this.busInstructionEl.style.color = '#f7bf4a'
      }
    } else if (this.busMissionStage === 'completed') {
      this.busMissionPanel.classList.remove('hidden')
      this.busMissionPanel.classList.add('completed')
      this.busMissionStageEl.textContent = '✓ MISSÃO CONCLUÍDA!'
      this.busCountValEl.textContent = '6 / 6 EMBARCADOS'
      this.busTimerFillEl.style.width = '100%'
      this.busNearestDistEl.textContent = 'LINHA CONCLUÍDA'
      this.busInstructionEl.textContent = '+$2.000 E +4.000 PONTOS GANHOS!'
      this.busInstructionEl.style.color = '#3ddc84'
    } else {
      this.busMissionPanel.classList.add('hidden')
    }
  }

  private updateKingKongMission(dt: number, controls: DriveInput): void {
    if (this.inPlane) {
      const planePos = this.plane.root.position
      const distToKong = Math.hypot(
        planePos.x - this.kingKong.centerX,
        planePos.z - this.kingKong.centerZ,
      )

      // A missão inicia apenas quando o avião bimotor está a menos de 95 metros do prédio!
      if (this.kingKongMissionStage === 'none' && this.kingKong.alive) {
        if (distToKong <= 95) {
          this.kingKongMissionStage = 'active'
          this.sound.effect('mission')
          this.showToast('🚨 MISSÃO ATIVADA: DERRUBE O KING KONG NO TOPO DO ARRANHA-CÉU! [DISPARE: ESPAÇO / F / BOTÃO]')
        }
      }

      // A missão continua ativa mesmo que o avião bimotor se afaste do prédio.
      if (this.kingKongMissionStage === 'active') {
        if (this.planeShootCooldown > 0) {
          this.planeShootCooldown = Math.max(0, this.planeShootCooldown - dt)
        }
        if (controls.shoot && this.planeShootCooldown <= 0) {
          this.planeShootCooldown = 0.12
          this.firePlaneCannons()
        }
      }
    } else {
      // A missão do King Kong termina se o jogador sair do avião bimotor!
      if (this.kingKongMissionStage === 'active') {
        this.kingKongMissionStage = 'none'
        this.showToast('MISSÃO TERMINADA // VOCÊ SAIU DO AVIÃO BIMOTOR')
      }
      if (this.planeShootBtn && !this.planeShootBtn.classList.contains('hidden')) {
        this.planeShootBtn.classList.add('hidden')
      }
    }

    if (this.kingKongMissionStage === 'completed') {
      if (this.kingKongCompletedBannerTimer > 0) {
        this.kingKongCompletedBannerTimer -= dt
        if (this.kingKongCompletedBannerTimer <= 0) {
          this.kingKongMissionStage = 'none'
        }
      }
    }

    this.updateKingKongMissionUI()
  }

  private firePlaneCannons(): void {
    if (!this.inPlane) return

    const planePos = this.plane.root.position
    const yaw = this.plane.yaw
    const forwardX = -Math.sin(yaw)
    const forwardZ = -Math.cos(yaw)
    const forward = new THREE.Vector3(forwardX, Math.sin(this.plane.pitch || 0) * 0.4, forwardZ).normalize()
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).normalize()

    // Canhões duplos montados nas asas do avião bimotor
    const leftWing = planePos.clone().addScaledVector(forward, 2.2).addScaledVector(right, -2.5)
    const rightWing = planePos.clone().addScaledVector(forward, 2.2).addScaledVector(right, 2.5)
    leftWing.y = this.plane.altitude + 0.85
    rightWing.y = this.plane.altitude + 0.85

    const targetLeft = leftWing.clone().addScaledVector(forward, 150)
    const targetRight = rightWing.clone().addScaledVector(forward, 150)

    this.projectiles.fire(leftWing, targetLeft, 'plane', 145)
    this.projectiles.fire(rightWing, targetRight, 'plane', 145)
    this.sparks.emit(leftWing)
    this.sparks.emit(rightWing)
    this.sound.effect('shoot')
  }

  private resolveFullCollision(x: number, z: number, radius: number, currentY = 0): { x: number; z: number; collided: boolean; normalX: number; normalZ: number } {
    const cityRes = this.city.resolveCollision(x, z, radius)
    let resolvedX = cityRes.x
    let resolvedZ = cityRes.z
    let collided = cityRes.collided
    let normalX = cityRes.normalX
    let normalZ = cityRes.normalZ

    const kongBounds = this.kingKong.getBounds()
    for (const box of kongBounds) {
      if (currentY + 1.2 < box.minY || currentY > box.maxY + 1.0) continue

      const clampedX = THREE.MathUtils.clamp(resolvedX, box.minX, box.maxX)
      const clampedZ = THREE.MathUtils.clamp(resolvedZ, box.minZ, box.maxZ)
      const dx = resolvedX - clampedX
      const dz = resolvedZ - clampedZ
      const distSq = dx * dx + dz * dz

      if (distSq < radius * radius) {
        collided = true
        const dist = Math.sqrt(distSq)
        if (dist > 0.0001) {
          const overlap = radius - dist
          const nx = dx / dist
          const nz = dz / dist
          resolvedX += nx * overlap
          resolvedZ += nz * overlap
          normalX = nx
          normalZ = nz
        } else {
          const leftDist = resolvedX - box.minX + radius
          const rightDist = box.maxX - resolvedX + radius
          const topDist = resolvedZ - box.minZ + radius
          const bottomDist = box.maxZ - resolvedZ + radius
          const minDist = Math.min(leftDist, rightDist, topDist, bottomDist)

          if (minDist === leftDist) {
            resolvedX = box.minX - radius
            normalX = -1
            normalZ = 0
          } else if (minDist === rightDist) {
            resolvedX = box.maxX + radius
            normalX = 1
            normalZ = 0
          } else if (minDist === topDist) {
            resolvedZ = box.minZ - radius
            normalX = 0
            normalZ = -1
          } else {
            resolvedZ = box.maxZ + radius
            normalX = 0
            normalZ = 1
          }
        }
      }
    }

    return { x: resolvedX, z: resolvedZ, collided, normalX, normalZ }
  }

  private updateKingKongMissionUI(): void {
    if (!this.kingKongMissionPanel) return

    if (this.kingKongMissionStage === 'active' || this.inPlane) {
      this.kingKongMissionPanel.classList.remove('hidden')
      if (this.inPlane) {
        this.planeShootBtn?.classList.remove('hidden')
      } else {
        this.planeShootBtn?.classList.add('hidden')
      }

      // Update Floating Rings Mission Progress in Airplane Panel
      const ringsPassed = Math.min(7, this.plane.consecutiveRings || 0)
      if (this.planeRingsValEl) {
        this.planeRingsValEl.textContent = `${ringsPassed} / 7`
      }
      if (this.planeRingsFillEl) {
        this.planeRingsFillEl.style.width = `${(ringsPassed / 7) * 100}%`
      }

      this.kingKongHpValEl.textContent = `${this.kingKong.hp} / ${this.kingKong.maxHp} HP`
      const percent = Math.max(0, Math.min(100, (this.kingKong.hp / this.kingKong.maxHp) * 100))
      this.kingKongTimerFillEl.style.width = `${percent}%`

      const planePos = this.inPlane ? this.plane.root.position : this.character.root.position
      const dist = Math.round(Math.hypot(planePos.x - this.kingKong.centerX, planePos.z - this.kingKong.centerZ))
      this.kingKongDistInfoEl.textContent = `DISTÂNCIA KONG: ${dist} m`

      if (this.inPlane) {
        this.kingKongInstructionEl.textContent = 'PASSE PELOS CÍRCULOS OU ATIRE NO KONG! [F]'
        this.kingKongInstructionEl.style.color = '#f59e0b'
      } else {
        this.kingKongInstructionEl.textContent = '⚠ RETORNE AO AVIÃO BIMOTOR!'
        this.kingKongInstructionEl.style.color = '#ff4438'
      }
    } else if (this.kingKongMissionStage === 'completed') {
      this.kingKongMissionPanel.classList.remove('hidden')
      this.planeShootBtn?.classList.add('hidden')
      this.kingKongMissionStageEl.textContent = '✓ MISSÃO CUMPRIDA!'
      this.kingKongHpValEl.textContent = '0 / 50 (DERROTADO)'
      this.kingKongTimerFillEl.style.width = '0%'
      this.kingKongDistInfoEl.textContent = 'RECOMPENSA: +$5.000'
      this.kingKongInstructionEl.textContent = 'KING KONG DERRUBADO DO PRÉDIO!'
      this.kingKongInstructionEl.style.color = '#3ddc84'
    } else {
      this.kingKongMissionPanel.classList.add('hidden')
      this.planeShootBtn?.classList.add('hidden')
    }
  }

  private checkMonsterCrushOnCars(): void {
    if (!this.inVehicle || this.player.kind !== 'monster_truck' || this.player.isRobotMode) return
    const mtPos = this.player.root.position
    const mtSpeed = Math.abs(this.player.speed)

    const checkCar = (car: Car) => {
      if (car === this.player || car.kind === 'monster_truck' || this.monsterCrushedCars.has(car)) return
      const dist = mtPos.distanceTo(car.root.position)
      if (dist < 4.9 && (mtSpeed > 0.8 || Math.abs(car.speed) > 0.8)) {
        this.monsterCrushedCars.add(car)
        this.monsterCrushCount += 1
        car.crush()
        this.sparks.emitExplosion(car.root.position)
        this.sound.effect('explosion')
        this.sound.effect('crash')
        this.player.climbLift = 0.88
        this.player.climbPitch = -0.24 * Math.sign(this.player.speed || 1)
        this.showToast(`💥 CARRO ESMAGADO PELO MONSTER TRUCK! [${Math.min(10, this.monsterCrushCount)} / 10]`)
        if (this.monsterCrushCount >= 10 && !this.monsterMissionCrushCompleted) {
          this.monsterMissionCrushCompleted = true
          this.sound.effect('mission')
          this.cash += 3500
          this.distance += 2000
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.showToast('🏆 MISSÃO 1 CUMPRIDA: 10 CARROS ESMAGADOS PELO MONSTER TRUCK! +$3.500 (+12.000 PTS)')
        }
      }
    }

    for (const car of this.traffic.getCars()) checkCar(car)
    for (const car of this.pursuit.getCars()) checkCar(car)
    for (const car of this.abandonedCars) checkCar(car)
  }

  private updateMonsterMission(dt: number, controls: DriveInput): void {
    if (this.inVehicle && this.player.kind === 'monster_truck') {
      this.checkMonsterCrushOnCars()

      if (this.monsterBlasterCooldown > 0) {
        this.monsterBlasterCooldown = Math.max(0, this.monsterBlasterCooldown - dt)
      }

      if (this.player.isRobotMode) {
        // Thruster exhaust particles when rocket propulsion is active
        if (this.player.isThrusting) {
          for (const pos of this.player.getThrusterWorldPositions()) {
            this.sparks.emit(pos)
          }
        }

        // Manual firing and sword attack when player triggers shoot control (F, Enter, or Shoot Button)
        if (controls.shoot && this.monsterBlasterCooldown <= 0) {
          this.fireMonsterBlaster()
          this.checkSwordSlashOnCars()
        }
      }
    }
    this.updateMonsterMissionUI()
  }

  private checkSwordSlashOnCars(): void {
    if (!this.inVehicle || this.player.kind !== 'monster_truck' || !this.player.isRobotMode) return
    const slashed = this.player.performSwordSlash()
    if (!slashed) return

    this.sound.effect('crash')
    const robotPos = this.player.root.position
    const forwardX = -Math.sin(this.player.yaw)
    const forwardZ = -Math.cos(this.player.yaw)

    const checkCar = (car: Car) => {
      if (car === this.player || car.kind === 'monster_truck' || this.monsterCrushedCars.has(car)) return
      const carPos = car.root.position
      const dx = carPos.x - robotPos.x
      const dz = carPos.z - robotPos.z
      const dist = Math.hypot(dx, dz)

      if (dist < 10.5) {
        const dot = (dx * forwardX + dz * forwardZ) / (dist || 1)
        if (dot > -0.3) {
          this.monsterCrushedCars.add(car)
          this.monsterCrushCount += 1
          car.crush()
          this.sparks.emitExplosion(car.root.position)
          for (let i = 0; i < 4; i++) {
            this.sparks.emit(car.root.position)
          }
          this.sound.effect('explosion')
          this.sound.effect('crash')

          this.rewardXp(35)
          this.cash += 150
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.updateHud()
          this.updateShopCashDisplay()

          this.showToast('⚔️ CARRO CORTADO COM A ESPADA TRANSFORMERS! (+35 XP / +$150)')
          if (this.monsterCrushCount >= 10 && !this.monsterMissionCrushCompleted) {
            this.monsterMissionCrushCompleted = true
            this.sound.effect('mission')
            this.cash += 3500
            this.distance += 2000
            localStorage.setItem(CASH_KEY, String(this.cash))
            this.showToast('🏆 MISSÃO 1 CUMPRIDA: 10 CARROS DESTRUÍDOS COM A ESPADA/ESMAGADOS! +$3.500 (+12.000 PTS)')
          }
        }
      }
    }

    for (const car of this.traffic.getCars()) checkCar(car)
    for (const car of this.pursuit.getCars()) checkCar(car)
    for (const car of this.abandonedCars) checkCar(car)
  }

  private toggleMonsterTransformation(): void {
    if (!this.inVehicle || this.player.kind !== 'monster_truck') return
    const isRobot = this.player.toggleRobotMode()
    this.sound.effect('transform')
    this.sparks.emitExplosion(this.player.root.position)
    if (isRobot) {
      this.showToast('🤖 TRANSFORMAÇÃO CONCLUÍDA: ROBÔ TRANSFORMERS! USE A ESPADA REGENERATIVA (F) PARA DESTRUIR CARROS E O CANHÃO NO KING KONG!')
    } else {
      this.showToast('🛻 MODO MONSTER TRUCK ATIVADO! ACELERE E ESMAGUE 10 CARROS COM AS RODAS GIGANTES!')
    }
    this.updateVehicleButton()
    this.updateMonsterMissionUI()
  }

  private fireMonsterBlaster(): void {
    if (!this.inVehicle || this.player.kind !== 'monster_truck' || !this.player.isRobotMode) return
    if (this.monsterBlasterCooldown > 0) return
    this.monsterBlasterCooldown = 0.22

    const muzzlePos = this.player.getBlasterMuzzleWorldPosition()
    const kongHitPos = this.kingKong.kongHitCenter.clone()

    const dx = kongHitPos.x - muzzlePos.x
    const dz = kongHitPos.z - muzzlePos.z
    const distToKong = Math.hypot(dx, dz)

    const forwardX = -Math.sin(this.player.yaw)
    const forwardZ = -Math.cos(this.player.yaw)

    const toKongX = dx / (distToKong || 1)
    const toKongZ = dz / (distToKong || 1)
    const dotFacing = forwardX * toKongX + forwardZ * toKongZ

    let target: THREE.Vector3
    if (this.kingKong.alive && distToKong < 230 && dotFacing > 0.25) {
      target = kongHitPos
    } else {
      target = new THREE.Vector3(
        muzzlePos.x + forwardX * 120,
        muzzlePos.y,
        muzzlePos.z + forwardZ * 120,
      )
    }

    this.projectiles.fire(muzzlePos, target, 'blaster', 185)
    this.sparks.emit(muzzlePos)
    this.sound.effect('laser')
  }

  private updateMonsterMissionUI(): void {
    if (!this.monsterMissionPanel) return

    const inMonsterTruck = this.inVehicle && this.player.kind === 'monster_truck'

    if (inMonsterTruck) {
      this.monsterMissionPanel.classList.remove('hidden')
      this.monsterTransformBtn?.classList.remove('hidden')

      if (this.player.isRobotMode) {
        this.monsterShootBtn?.classList.remove('hidden')
        this.monsterThrustBtn?.classList.remove('hidden')
        if (this.monsterTransformBtn) this.monsterTransformBtn.textContent = '🚚 MODO MONSTER · T'
        if (this.monsterPanelTransformBtn) this.monsterPanelTransformBtn.textContent = '🚚 CAMINHÃO [T]'
        this.monsterModeLabel.textContent = 'ROBÔ TRANSFORMERS'
        this.monsterModeLabel.classList.add('robot')
        this.monsterInstructionEl.textContent = '🚀 PROPULSÃO [ESPAÇO] | 💥 ATIRAR [F / BOTÃO]'
        this.monsterInstructionEl.style.color = '#38bdf8'
      } else {
        this.monsterShootBtn?.classList.add('hidden')
        this.monsterThrustBtn?.classList.add('hidden')
        if (this.monsterTransformBtn) this.monsterTransformBtn.textContent = '🤖 TRANSFORMAR · T'
        if (this.monsterPanelTransformBtn) this.monsterPanelTransformBtn.textContent = '🤖 TRANSFORMAR [T]'
        this.monsterModeLabel.textContent = 'MODO 4X4 (RODAS GIGANTES)'
        this.monsterModeLabel.classList.remove('robot')
        this.monsterInstructionEl.textContent = 'PASSE POR CIMA DOS CARROS! [T] TRANSFORME EM ROBÔ'
        this.monsterInstructionEl.style.color = '#facc15'
      }

      const crushCount = Math.min(10, this.monsterCrushCount)
      this.monsterCrushValEl.textContent = this.monsterMissionCrushCompleted
        ? '✓ 10 / 10 (CUMPRIDA!)'
        : `${crushCount} / 10`
      this.monsterCrushFillEl.style.width = `${(crushCount / 10) * 100}%`

      const kongHp = this.kingKong.hp
      this.monsterKongValEl.textContent = this.monsterMissionKongCompleted || this.kingKong.hp <= 0
        ? '✓ DERROTADO! (CUMPRIDA!)'
        : `${kongHp} / ${this.kingKong.maxHp} HP`
      this.monsterKongFillEl.style.width = `${Math.max(0, (kongHp / this.kingKong.maxHp) * 100)}%`

      const mtPos = this.player.root.position
      const distToKong = Math.round(Math.hypot(mtPos.x - this.kingKong.centerX, mtPos.z - this.kingKong.centerZ))
      this.monsterDistInfoEl.textContent = `DISTÂNCIA DO KONG: ${distToKong} m`
    } else {
      this.monsterMissionPanel.classList.add('hidden')
      this.monsterTransformBtn?.classList.add('hidden')
      this.monsterThrustBtn?.classList.add('hidden')
      this.monsterShootBtn?.classList.add('hidden')
    }
  }

  private updateWaterTimerUI(visible: boolean): void {
    if (!this.waterTimerPanel) return
    if (!visible) {
      this.waterTimerPanel.classList.add('hidden')
      return
    }
    this.waterTimerPanel.classList.remove('hidden')
    this.waterTimerValEl.textContent = `${this.waterTimer.toFixed(1)}s`
    const percent = Math.max(0, Math.min(100, (this.waterTimer / 30.0) * 100))
    this.waterTimerFillEl.style.width = `${percent}%`
    if (percent <= 25) {
      this.waterTimerFillEl.className = 'water-timer-fill critical'
    } else if (percent <= 50) {
      this.waterTimerFillEl.className = 'water-timer-fill warning'
    } else {
      this.waterTimerFillEl.className = 'water-timer-fill'
    }
  }

  private updateRallyRace(dt: number): void {
    const actorPos = this.inPlane
      ? this.plane.root.position
      : this.inVehicle
        ? this.player.root.position
        : this.character.root.position

    this.rallyRace.update(dt, this.player, actorPos)

    if (this.rallyRacePanel) {
      if (this.rallyRace.playerInTrack) {
        this.rallyRacePanel.classList.remove('hidden')
        if (this.rallyPositionValEl) {
          this.rallyPositionValEl.textContent = `${this.rallyRace.playerRacePosition}º / 6`
        }
        if (this.rallyLapValEl) {
          this.rallyLapValEl.textContent = `VOLTA ${Math.min(3, this.rallyRace.playerLap)} / 3`
        }
      } else {
        this.rallyRacePanel.classList.add('hidden')
      }
    }

    if ((this.rallyRace.isCountingDown || this.rallyRace.raceEnded) && this.inVehicle && this.player.kind === 'rally_car') {
      this.player.speed = 0
    }
  }

  private endRun(reason: 'busted' | 'explosion' | 'plane_explosion' | 'drowned' = 'busted'): void {
    this.running = false
    this.ended = true
    this.paused = false
    this.rallyLoopActive = false
    this.rallyLoopU = 0
    this.rallyLoopFalling = false
    this.rallyLoopFallVy = 0
    this.stopZombieArenaMission()
    this.cancelAutoApproach(null)
    this.updateWaterTimerUI(false)
    this.pauseOverlay.classList.add('hidden')
    if (this.pauseButton) {
      this.pauseButton.textContent = '❚❚'
    }
    this.input.clear()
    this.updateVehicleButton()
    const score = Math.floor(this.distance + this.elapsed * 11 + this.wanted.level * 50)
    this.bestScore = Math.max(this.bestScore, score)
    localStorage.setItem(BEST_KEY, String(this.bestScore))

    const currentRunTime = this.elapsed
    this.bestTime = Math.max(this.bestTime, currentRunTime)
    localStorage.setItem(BEST_TIME_KEY, String(this.bestTime))

    const finalScoreEl = document.querySelector<HTMLElement>('#final-score')
    if (finalScoreEl) finalScoreEl.textContent = score.toLocaleString('pt-BR')
    const bestScoreEl = document.querySelector<HTMLElement>('#best-score')
    if (bestScoreEl) bestScoreEl.textContent = this.bestScore.toLocaleString('pt-BR')

    const finalTimeEl = document.querySelector<HTMLElement>('#final-time')
    if (finalTimeEl) finalTimeEl.textContent = this.formatTime(currentRunTime)
    const bestTimeEl = document.querySelector<HTMLElement>('#best-time')
    if (bestTimeEl) bestTimeEl.textContent = this.formatTime(this.bestTime)

    // Save progression via users.ts if authenticated
    const currentUser = usersDB.getCurrentUser()
    if (!currentUser.isGuest) {
      usersDB.updateStats({
        cash: this.cash,
        highScore: Math.max(currentUser.highScore, score),
        totalPlayTime: currentUser.totalPlayTime + Math.floor(currentRunTime),
        completedMissions: this.missions.completed.map((m) => m.id),
      })
      void usersDB.syncPendingChanges()
    }

    if (reason === 'drowned') {
      document.querySelector<HTMLElement>('#end-summary')!.textContent = 'Você permaneceu mais de 30 segundos dentro da água no rio sem retornar à terra firme.'
      document.querySelector<HTMLElement>('#end-title')!.innerHTML = 'AFOGADO<br><em>NO RIO.</em>'
    } else if (reason === 'plane_explosion') {
      document.querySelector<HTMLElement>('#end-summary')!.textContent = `Seu avião bimotor sofreu danos catastróficos e explodiu após ${this.plane.maxHits} batidas com prédios. Círculos atravessados: ${this.plane.consecutiveRings}/7.`
      document.querySelector<HTMLElement>('#end-title')!.innerHTML = 'AVIÃO<br><em>EXPLODIU.</em>'
    } else if (reason === 'explosion') {
      const isTanker = this.player.kind === 'fuel_tanker'
      document.querySelector<HTMLElement>('#end-summary')!.textContent = isTanker
        ? `O caminhão tanque de combustível explodiu após 4 colisões com veículos ou prédios. Você percorreu ${Math.floor(this.distance)} m.`
        : `Seu veículo atingiu danos críticos e explodiu após ${this.player.maxHits} batidas. Você percorreu ${Math.floor(this.distance)} m e resistiu por ${this.formatTime(this.elapsed)}.`
      document.querySelector<HTMLElement>('#end-title')!.innerHTML = isTanker ? 'CAMINHÃO TANQUE<br><em>EXPLODIU!</em>' : 'VEÍCULO<br><em>EXPLODIU.</em>'
    } else {
      document.querySelector<HTMLElement>('#end-summary')!.textContent = `Você percorreu ${Math.floor(this.distance)} m, resistiu por ${this.formatTime(this.elapsed)} e chegou ao nível ${this.wanted.level} de procurado.`
      document.querySelector<HTMLElement>('#end-title')!.innerHTML = this.wanted.level >= 8 ? 'CAOS<br><em>NA CIDADE.</em>' : 'VOCÊ FOI<br><em>ALCANÇADO.</em>'
    }
    this.tankerMissionPanel.classList.add('hidden')
    this.endOverlay.classList.remove('hidden')
    this.updateHud()
  }

  private togglePause(): void {
    if (!this.running || this.ended) return
    this.setPaused(!this.paused)
  }

  private setPaused(paused: boolean): void {
    if (!this.running || this.ended || this.paused === paused) return
    this.paused = paused
    this.input.clear()
    if (this.pauseButton) {
      this.pauseButton.textContent = this.paused ? '▶' : '❚❚'
      this.pauseButton.setAttribute('aria-label', this.paused ? 'Continuar corrida' : 'Pausar corrida')
    }

    if (this.paused) {
      if (this.pauseDistance) this.pauseDistance.textContent = `${Math.floor(this.distance).toLocaleString('pt-BR')} m`
      if (this.pauseTime) this.pauseTime.textContent = this.formatTime(this.elapsed)
      if (this.pauseWanted) this.pauseWanted.textContent = `NÍVEL ${this.wanted.level}`
      this.pauseOverlay.classList.remove('hidden')
      this.sound.update(0, 0)
    } else {
      this.pauseOverlay.classList.add('hidden')
      this.lastFrame = performance.now()
      this.lastRenderTime = performance.now()
    }
  }

  private toggleVehicle(): void {
    if (!this.running || this.paused) return
    if (this.inPlane) {
      this.exitPlane()
    } else if (this.inVehicle) {
      this.exitVehicle()
    } else {
      const user = usersDB.getCurrentUser()
      const charPos = this.character.root.position
      const distToPlane = charPos.distanceTo(this.plane.root.position)
      if (distToPlane <= 6.5 && !this.plane.exploded) {
        if (user.level < 2) {
          this.sound.effect('crash')
          this.showToast('⛔ BLOQUEADO: NÍVEL DE XP 2 NECESSÁRIO PARA PILOTAR O AVIÃO BIMOTOR E INICIAR SUAS MISSÕES!')
          return
        }
        this.enterPlane()
      } else {
        const nearby = this.findAnyNearbyCar(2.4) ?? this.findAnyNearbyCar(18.0)
        if (nearby?.car.kind === 'monster_truck' && user.level < 2) {
          this.sound.effect('crash')
          this.showToast('⛔ BLOQUEADO: NÍVEL DE XP 2 NECESSÁRIO PARA ENTRAR NO MONSTER TRUCK E INICIAR SUAS MISSÕES!')
          return
        }
        this.enterVehicle()
      }
    }
  }

  private enterPlane(): void {
    if (this.plane.exploded) {
      this.showToast('AVIÃO DESTRUÍDO // IMPOSSÍVEL PILOTAR')
      return
    }

    const user = usersDB.getCurrentUser()
    if (user.level < 2) {
      this.sound.effect('crash')
      this.showToast('⛔ BLOQUEADO: NÍVEL DE XP 2 NECESSÁRIO PARA PILOTAR O AVIÃO BIMOTOR E INICIAR SUAS MISSÕES!')
      return
    }

    this.character.root.visible = false
    this.inVehicle = false
    this.inPlane = true
    this.plane.startBoarding()
    this.sound.effect('takeoff')
    this.input.clear()
    this.updateVehicleButton()
    this.updateCameraButton()
    this.updateCamera(1)
    this.updateHud()
    this.showToast('A BORDO DO BIMOTOR // TAXIANDO NA PISTA... DECOLAGEM EM 3s!')
  }

  private exitPlane(): void {
    if (this.plane.altitude > 4.2 && !this.plane.exploded) {
      this.showToast('MUITO ALTO PARA SAIR // APROXIME-SE DO SOLO')
      return
    }

    const pos = this.plane.root.position
    const rightX = Math.cos(this.plane.yaw)
    const rightZ = -Math.sin(this.plane.yaw)
    const exitX = pos.x + rightX * 3.6
    const exitZ = pos.z + rightZ * 3.6

    this.character.setPosition(exitX, exitZ, this.plane.yaw)
    this.character.root.visible = true
    this.inPlane = false
    this.inVehicle = false
    this.plane.state = 'idle'
    this.plane.speed = 0
    this.input.clear()
    this.updateVehicleButton()
    this.updateCameraButton()
    this.updateCamera(1)
    this.updateHud()
    this.showToast('A PÉ // VOCÊ SAIU DO AVIÃO BIMOTOR')
  }

  private exitVehicle(): void {
    const carPosition = this.player.root.position
    const rightX = Math.cos(this.player.yaw)
    const rightZ = -Math.sin(this.player.yaw)
    const exitOffset = 1.8
    const candidates = [-1, 1].map((side) => ({
      x: carPosition.x + rightX * exitOffset * side,
      z: carPosition.z + rightZ * exitOffset * side,
    }))
    const exitPosition = candidates.find((candidate) => !this.city.collides(candidate.x, candidate.z, 0.34))
    if (!exitPosition) {
      this.showToast('SEM ESPAÇO PARA SAIR DO VEÍCULO')
      return
    }

    const carX = carPosition.x
    const carZ = carPosition.z
    const carYaw = this.player.yaw
    this.player.setRiderVisible(false)
    this.character.setPosition(exitPosition.x, exitPosition.z, carYaw)
    this.character.root.visible = true
    this.player.setPosition(carX, carZ, carYaw)
    this.player.root.visible = true
    this.inVehicle = false
    this.inPlane = false
    this.rallyLoopActive = false
    this.rallyLoopU = 0
    if (this.cameraMode === 'cockpit') this.cameraMode = 'chase'
    this.input.clear()
    this.updateVehicleButton()
    this.updateCameraButton()
    this.updateCamera(1)
    if (this.player.kind === 'fuel_tanker' && (this.tankerMissionStage === 'survive' || this.tankerMissionStage === 'deliver')) {
      this.tankerMissionStage = 'none'
      this.tankerMissionTimer = 60.0
      this.updateTankerMissionUI()
      this.showToast('MISSÃO TERMINADA // VOCÊ SAIU DO CAMINHÃO COM CARGA INFLAMÁVEL!')
    } else if (this.busMissionStage === 'active') {
      this.showToast('A PÉ // RETORNE AO ÔNIBUS PARA CONTINUAR A EMBARCAR OS PASSAGEIROS!')
      this.updateBusMissionUI()
    } else if (this.player.kind === 'monster_truck') {
      this.updateMonsterMissionUI()
      this.showToast('A PÉ // VOCÊ SAIU DO MONSTER TRUCK')
    } else if (this.player.kind === 'car_hauler') {
      this.showToast('A PÉ // RETORNE AO CAMINHÃO CEGONHA PARA RECOLHER OS CARROS!')
      this.updateHaulerMissionUI()
    } else if (this.player.kind === 'taxi') {
      this.showToast('A PÉ // VOCÊ SAIU DO TÁXI')
      this.updateTaxiMissionUI()
    } else if (this.player.kind === 'bomb_car') {
      if (this.bombMissionActive) {
        this.player.explode()
        this.showToast('💥 BOOM! VOCÊ ABANDONOU O CARRO-BOMBA COM A BOMBA ARMADA!')
        this.endRun('explosion')
      }
      this.updateBombMissionUI()
    } else {
      this.showToast('A PÉ // ENTRE EM QUALQUER CARRO OU NO AVIÃO · E')
    }
  }

  private findAnyNearbyCar(maxDistance = 4.2): { car: Car; distance: number; source: 'current' | 'abandoned' | 'traffic' | 'police' } | null {
    if (this.zombieArena.active) return null
    const charPos = this.character.root.position
    const candidates: { car: Car; distance: number; source: 'current' | 'abandoned' | 'traffic' | 'police' }[] = []

    candidates.push({
      car: this.player,
      distance: charPos.distanceTo(this.player.root.position),
      source: 'current',
    })

    for (const car of this.abandonedCars) {
      candidates.push({
        car,
        distance: charPos.distanceTo(car.root.position),
        source: 'abandoned',
      })
    }

    for (const car of this.traffic.getCars()) {
      candidates.push({
        car,
        distance: charPos.distanceTo(car.root.position),
        source: 'traffic',
      })
    }

    for (const car of this.pursuit.getCars()) {
      candidates.push({
        car,
        distance: charPos.distanceTo(car.root.position),
        source: 'police',
      })
    }

    if (this.rallyRace) {
      for (const comp of this.rallyRace.getCompetitors()) {
        candidates.push({
          car: comp.car,
          distance: charPos.distanceTo(comp.car.root.position),
          source: 'traffic',
        })
      }
    }

    candidates.sort((a, b) => a.distance - b.distance)
    if (candidates.length > 0 && candidates[0].distance <= maxDistance) {
      return candidates[0]
    }
    return null
  }

  private cancelAutoApproach(message: string | null = 'ENTRADA AUTOMÁTICA CANCELADA'): void {
    this.autoApproachCar = null
    this.autoApproachTimer = 0
    if (this.cancelAutoEnterBtn) {
      this.cancelAutoEnterBtn.classList.add('hidden')
    }
    if (this.character) {
      this.character.speed = 0
    }
    if (message) {
      this.showToast(message)
    }
  }

  private enterVehicle(): void {
    if (this.zombieArena.active) {
      this.sound.effect('crash')
      this.showToast('⛔ IMPOSSÍVEL ENTRAR EM VEÍCULOS DURANTE A MISSÃO DE SOBREVIVÊNCIA ZUMBI!')
      return
    }
    if (this.autoApproachCar) {
      this.cancelAutoApproach('ENTRADA AUTOMÁTICA CANCELADA')
      return
    }

    const immediateTarget = this.findAnyNearbyCar(5.5)
    if (immediateTarget && !immediateTarget.car.exploded) {
      if (immediateTarget.car.kind === 'monster_truck' && usersDB.getCurrentUser().level < 2) {
        this.sound.effect('crash')
        this.showToast('⛔ BLOQUEADO: NÍVEL DE XP 2 NECESSÁRIO PARA ENTRAR NO MONSTER TRUCK E INICIAR SUAS MISSÕES!')
        return
      }
      this.boardVehicle(immediateTarget.car, immediateTarget.source)
      return
    }

    const actionTarget = this.findAnyNearbyCar(18.0)
    if (!actionTarget) {
      this.showToast('NENHUM VEÍCULO NO RAIO DE AÇÃO PARA ENTRAR')
      return
    }

    if (actionTarget.car.exploded) {
      this.showToast('VEÍCULO DESTRUÍDO // IMPOSSÍVEL DIRIGIR')
      return
    }

    if (actionTarget.car.kind === 'monster_truck' && usersDB.getCurrentUser().level < 2) {
      this.sound.effect('crash')
      this.showToast('⛔ BLOQUEADO: NÍVEL DE XP 2 NECESSÁRIO PARA ENTRAR NO MONSTER TRUCK E INICIAR SUAS MISSÕES!')
      return
    }

    this.autoApproachCar = actionTarget.car
    this.autoApproachTimer = 10.0
    if (this.cancelAutoEnterBtn) {
      this.cancelAutoEnterBtn.classList.remove('hidden')
      this.cancelAutoEnterBtn.textContent = 'CANCELAR ENTRADA (10s)'
    }
    this.showToast('ANDANDO ATÉ O VEÍCULO... (CLIQUE EM CANCELAR SE DESEJAR)')
  }

  private boardVehicle(chosenCar: Car, source?: 'current' | 'abandoned' | 'traffic' | 'police'): void {
    if (chosenCar.exploded) {
      this.showToast('VEÍCULO DESTRUÍDO // IMPOSSÍVEL DIRIGIR')
      return
    }

    if (chosenCar.kind === 'monster_truck') {
      const user = usersDB.getCurrentUser()
      if (user.level < 2) {
        this.sound.effect('crash')
        this.showToast('⛔ BLOQUEADO: NÍVEL DE XP 2 NECESSÁRIO PARA ENTRAR NO MONSTER TRUCK E INICIAR SUAS MISSÕES!')
        return
      }
    }

    const isNewCar = chosenCar !== this.player

    if (isNewCar) {
      if (source === 'traffic') {
        this.traffic.removeCar(chosenCar)
      } else if (source === 'police' || chosenCar.police) {
        this.pursuit.removeCar(chosenCar)
        chosenCar.speed = 0
      } else if (source === 'abandoned') {
        const idx = this.abandonedCars.indexOf(chosenCar)
        if (idx !== -1) this.abandonedCars.splice(idx, 1)
      } else {
        this.traffic.removeCar(chosenCar)
        this.pursuit.removeCar(chosenCar)
        const idx = this.abandonedCars.indexOf(chosenCar)
        if (idx !== -1) this.abandonedCars.splice(idx, 1)
      }

      this.player.setRiderVisible(false)
      this.player.setPlayerControlled(false)
      this.player.speed = 0
      this.abandonedCars.push(this.player)

      this.player = chosenCar
      this.player.setPlayerControlled(true)
    }

    this.player.setRiderVisible(true)
    const position = this.character.root.position
    this.character.setPosition(position.x, position.z, this.player.yaw)
    this.character.root.visible = false
    this.player.setPosition(this.player.root.position.x, this.player.root.position.z, this.player.yaw)
    this.inVehicle = true
    this.inPlane = false
    this.input.clear()
    this.updateVehicleButton()
    this.updateCameraButton()
    this.updateCamera(1)
    this.updateHud()

    if (this.player.kind === 'monster_truck') {
      this.wanted.setLevel(6)
      this.sound.effect('wanted')
      this.showToast('🚨 NÍVEL DE PROCURADO ELEVADO PARA 6 AO ENTRAR NO MONSTER TRUCK!')
      this.updateHud()
    }

    const vehicleName = this.player.police
      ? 'VIATURA POLICIAL'
      : this.player.kind === 'fuel_tanker'
        ? 'CAMINHÃO TANQUE DE COMBUSTÍVEL'
        : this.player.kind === 'car_hauler'
          ? 'CAMINHÃO CEGONHA COM RAMPA'
        : this.player.kind === 'taxi'
          ? 'TÁXI AMARELO'
        : this.player.kind === 'bomb_car'
          ? 'ESPORTIVO COM CARRO-BOMBA'
        : this.player.kind === 'monster_truck'
          ? 'MONSTER TRUCK CYBER 4X4'
          : this.player.kind === 'truck'
            ? 'CAMINHÃO'
            : this.player.kind === 'bus'
              ? 'ÔNIBUS'
              : this.player.kind === 'pickup'
                ? 'PICAPE'
                : this.player.kind === 'suv'
                  ? 'SUV'
                  : this.player.kind === 'bicycle'
                    ? 'BICICLETA'
                    : 'VEÍCULO'

    this.showToast(`AO VOLANTE // ${vehicleName} ASSUMIDO · E PARA SAIR`)

    if (this.player.kind === 'taxi') {
      this.initTaxiMission()
      this.updateTaxiMissionUI()
      this.showToast('🚕 TÁXI AMARELO // PARE NA CALÇADA PARA EMBARCAR PASSAGEIROS E FAÇA MANOBRAS RADICAIS!')
    }

    if (this.player.kind === 'bomb_car') {
      if (!this.bombMissionCompleted) {
        this.bombMissionActive = true
        this.bombMissionSurvived = 0
        this.bombGraceTimer = 3.0
        this.sound.effect('takeoff')
        this.showToast('💣 ALERTA: CARRO-BOMBA ATIVADO! MANTENHA A VELOCIDADE ACIMA DE 75 KM/H!')
      }
      this.updateBombMissionUI()
    }

    if (this.player.kind === 'monster_truck') {
      this.updateMonsterMissionUI()
      this.showToast('🛻 MONSTER TRUCK ASSUMIDO! MISSÕES: 1. ESMAGUE 10 CARROS | 2. TRANSFORME EM ROBÔ [T] E ATIRE NO KING KONG!')
    }

    if (this.player.kind === 'fuel_tanker') {
      if (this.tankerMissionStage === 'none') {
        this.tankerMissionStage = 'survive'
        this.tankerMissionTimer = 60.0
        this.sound.effect('mission')
        this.showToast('MISSÃO 1 INICIADA: TRANSPORTE INFLAMÁVEL // SOBREVIVA 60s SEM EXPLODIR O CAMINHÃO!')
      } else if (this.tankerMissionStage === 'survive') {
        this.showToast(`MISSÃO 1 RETOMADA // SOBREVIVA MAIS ${Math.ceil(this.tankerMissionTimer)}s!`)
      } else if (this.tankerMissionStage === 'deliver') {
        this.showToast('MISSÃO 2 EM ANDAMENTO // LEVE O CAMINHÃO ATÉ A GARAGEM INDICADA NO MAPA!')
      }
      this.updateTankerMissionUI()
    }

    if (this.player.kind === 'bus') {
      if (this.busMissionStage === 'none') {
        this.busMissionStage = 'active'
        this.busPassengers.spawnPassengersAround(this.player.root.position)
        this.sound.effect('mission')
        this.showToast('MISSÃO DO ÔNIBUS INICIADA: EMBARQUE 6 PASSAGEIROS PELA CIDADE!')
      } else if (this.busMissionStage === 'active') {
        this.showToast(`MISSÃO DO ÔNIBUS EM ANDAMENTO // EMBARQUE OS PASSAGEIROS RESTANTES [${this.busPassengers.count}/6]!`)
      }
      this.updateBusMissionUI()
    }

    if (this.player.kind === 'car_hauler') {
      if (this.haulerMissionStage === 'none') {
        this.haulerMissionStage = 'active'
        this.haulerCollectedCount = 0
        this.sound.effect('mission')
        this.showToast('🚚 MISSÃO DA CEGONHA INICIADA: RECOLHA 5 CARROS PARADOS PELA CIDADE!')
      } else if (this.haulerMissionStage === 'active') {
        this.showToast(`MISSÃO DA CEGONHA EM ANDAMENTO // RECOLHA OS CARROS RESTANTES [${this.haulerCollectedCount}/5]!`)
      }
      this.updateHaulerMissionUI()
    }

    if (this.player.kind === 'rally_car') {
      if (!this.rallyRace.raceStarted && !this.rallyRace.isCountingDown && !this.rallyRace.raceEnded) {
        this.rallyRace.startCountdownWithPlayerCar(this.player)
      }
    }
  }

  private updateVehicleButton(): void {
    this.vehicleButton.classList.toggle('hidden', !this.running)
    if (this.inPlane) {
      this.vehicleButton.textContent = this.plane.altitude > 4.2 ? 'PILOTANDO BIMOTOR ✈' : 'SAIR DO AVIÃO · E'
      this.vehicleButton.setAttribute('aria-label', 'Sair do avião (E)')
    } else if (this.inVehicle) {
      if (this.player.kind === 'monster_truck') {
        this.vehicleButton.textContent = this.player.isRobotMode ? 'SAIR DO ROBÔ · E' : 'SAIR DO MONSTER TRUCK · E'
        this.vehicleButton.setAttribute('aria-label', 'Sair do monster truck (E)')
      } else {
        this.vehicleButton.textContent = 'SAIR DO CARRO · E'
        this.vehicleButton.setAttribute('aria-label', 'Sair do carro (E)')
      }
    } else {
      const user = usersDB.getCurrentUser()
      const distToPlane = this.character.root.position.distanceTo(this.plane.root.position)
      if (distToPlane <= 6.5 && !this.plane.exploded) {
        if (user.level < 2) {
          this.vehicleButton.textContent = 'BIMOTOR (BLOQUEADO · NV 2 XP)'
          this.vehicleButton.setAttribute('aria-label', 'Avião bimotor bloqueado (requer Nível 2 de XP)')
        } else {
          this.vehicleButton.textContent = 'PILOTAR AVIÃO BIMOTOR · E'
          this.vehicleButton.setAttribute('aria-label', 'Pilotar avião bimotor (E)')
        }
        return
      }
      const nearby = this.findAnyNearbyCar(18.0)
      if (nearby && !nearby.car.exploded) {
        if (nearby.car.kind === 'monster_truck' && user.level < 2) {
          this.vehicleButton.textContent = 'MONSTER TRUCK (BLOQUEADO · NV 2 XP)'
          this.vehicleButton.setAttribute('aria-label', 'Monster truck bloqueado (requer Nível 2 de XP)')
          return
        }
        const vehicleName = nearby.car.police
          ? 'VIATURA'
          : nearby.car.kind === 'monster_truck'
            ? 'MONSTER TRUCK'
            : nearby.car.kind === 'truck'
              ? 'CAMINHÃO'
              : nearby.car.kind === 'bus'
                ? 'ÔNIBUS'
                : nearby.car.kind === 'pickup'
                  ? 'PICAPE'
                  : nearby.car.kind === 'suv'
                    ? 'SUV'
                    : nearby.car.kind === 'bicycle'
                      ? 'BICICLETA'
                      : 'CARRO'
        const article = nearby.car.police ? 'NA' : 'NO'
        this.vehicleButton.textContent = `ENTRAR ${article} ${vehicleName} · E`
        this.vehicleButton.setAttribute('aria-label', `Entrar ${article.toLowerCase()} ${vehicleName} (E)`)
      } else {
        this.vehicleButton.textContent = 'ENTRAR NO CARRO · E'
        this.vehicleButton.setAttribute('aria-label', 'Entrar no carro (E)')
      }
    }
  }

  private updateCameraButton(): void {
    const button = document.querySelector<HTMLButtonElement>('#camera-button')!
    const label = this.cameraMode === 'quarter' ? '2,5D' : this.cameraMode === 'cockpit' ? 'INT' : '3D'
    button.textContent = label
    button.setAttribute('aria-pressed', String(this.cameraMode !== 'chase'))
    const description = this.cameraMode === 'chase'
      ? 'Câmera traseira; alternar visão'
      : this.cameraMode === 'quarter'
        ? 'Visão três quartos; alternar visão'
        : 'Visão interna; alternar visão'
    button.setAttribute('aria-label', description)
  }

  private updateCamera(alpha: number): void {
    const playerElevatedPos = this.inVehicle
      ? this.player.root.position
      : this.character.root.position
    const position = this.inPlane
      ? this.plane.root.position
      : playerElevatedPos
    let yaw = this.inPlane
      ? this.plane.yaw
      : this.inVehicle
        ? this.player.yaw
        : this.character.yaw

    const onFoot = !this.inVehicle && !this.inPlane
    if (onFoot) {
      // Câmera perfeitamente estável a pé: não rotaciona com o giro do personagem,
      // eliminando oscilações, balanços bruscos e feedback loop no joystick virtual
      yaw = this.characterCameraYaw
    } else {
      this.characterCameraYaw = yaw
    }

    if (this.inPlane) {
      if (this.cameraMode === 'quarter') {
        this.cameraOffset.set(30, 52 + this.plane.altitude * 0.25, 38).applyAxisAngle(this.verticalAxis, yaw)
        if (this.camera.fov !== 56) {
          this.camera.fov = 56
          this.camera.updateProjectionMatrix()
        }
      } else if (this.cameraMode === 'cockpit') {
        this.cameraOffset.set(0, 1.48, -1.05).applyAxisAngle(this.verticalAxis, yaw)
        if (this.camera.fov !== 76) {
          this.camera.fov = 76
          this.camera.updateProjectionMatrix()
        }
      } else {
        this.cameraOffset.set(0, 5.2, 14.8).applyAxisAngle(this.verticalAxis, yaw)
        if (this.camera.fov !== 61) {
          this.camera.fov = 61
          this.camera.updateProjectionMatrix()
        }
      }
      this.cameraTarget.set(position.x + this.cameraOffset.x, position.y + this.cameraOffset.y, position.z + this.cameraOffset.z)
      this.camera.position.lerp(this.cameraTarget, alpha)
      const lookAhead = 16.0
      this.lookTarget.set(
        position.x - Math.sin(yaw) * lookAhead,
        position.y + (this.cameraMode === 'cockpit' ? 1.48 : 2.2),
        position.z - Math.cos(yaw) * lookAhead,
      )
      this.camera.lookAt(this.lookTarget)
      this.cockpit.setVisible(false)
      this.plane.root.visible = true
      return
    }

    const isRobot = this.inVehicle && this.player.kind === 'monster_truck' && this.player.isRobotMode

    if (this.cameraMode === 'quarter') {
      this.cameraOffset.set(27, isRobot ? 72 : 66, 34).applyAxisAngle(this.verticalAxis, yaw)
      if (this.camera.fov !== 56) {
        this.camera.fov = 56
        this.camera.updateProjectionMatrix()
      }
    } else if (this.cameraMode === 'cockpit' && this.inVehicle) {
      this.cameraOffset.set(0, isRobot ? 4.8 : 1.56, isRobot ? -0.4 : -0.18).applyAxisAngle(this.verticalAxis, yaw)
      if (this.camera.fov !== 76) {
        this.camera.fov = 76
        this.camera.updateProjectionMatrix()
      }
    } else {
      this.cameraOffset.set(0, isRobot ? 8.4 : 6.1, isRobot ? 16.8 : 12.2).applyAxisAngle(this.verticalAxis, yaw)
      if (this.camera.fov !== 61) {
        this.camera.fov = 61
        this.camera.updateProjectionMatrix()
      }
    }
    this.cameraTarget.set(position.x + this.cameraOffset.x, position.y + this.cameraOffset.y, position.z + this.cameraOffset.z)
    if (isRobot) {
      this.camera.position.y = this.cameraTarget.y
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, this.cameraTarget.x, alpha)
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, this.cameraTarget.z, alpha)
    } else {
      this.camera.position.lerp(this.cameraTarget, alpha)
    }
    const lookAhead = onFoot ? 0.0 : (this.cameraMode === 'quarter' ? 11 : this.cameraMode === 'cockpit' && this.inVehicle ? (isRobot ? 14 : 12) : (isRobot ? 8.5 : 5.2))
    const lookHeight = onFoot ? 1.0 : (this.cameraMode === 'cockpit' && this.inVehicle ? (isRobot ? 4.8 : 1.56) : this.cameraMode === 'quarter' ? (isRobot ? 3.0 : 1.1) : (isRobot ? 3.6 : 1.3))
    this.lookTarget.set(position.x - Math.sin(yaw) * lookAhead, position.y + lookHeight, position.z - Math.cos(yaw) * lookAhead)
    this.camera.lookAt(this.lookTarget)
    this.cockpit.setVisible(this.inVehicle && this.cameraMode === 'cockpit')
    this.cockpit.syncCamera(this.camera)
    this.player.root.visible = !(this.inVehicle && this.cameraMode === 'cockpit')
  }

  private toggleCamera(): void {
    if (this.inVehicle || this.inPlane) {
      this.cameraMode = this.cameraMode === 'chase'
        ? 'quarter'
        : this.cameraMode === 'quarter'
          ? 'cockpit'
          : 'chase'
    } else {
      this.cameraMode = this.cameraMode === 'chase' ? 'quarter' : 'chase'
    }
    this.updateCameraButton()
    const message = this.cameraMode === 'quarter'
      ? 'VISÃO TRÊS QUARTOS // 2,5D'
      : this.cameraMode === 'cockpit'
        ? 'VISÃO INTERNA // PILOTO ATIVO'
        : 'CÂMERA TRASEIRA // 3D'
    this.showToast(message)
  }

  private updateHud(): void {
    const user = usersDB.getCurrentUser()
    this.currentAuthUser = user
    if (this.levelValue) {
      this.levelValue.textContent = `NV ${user.level}`
    }
    if (this.xpValue && this.xpBarFill) {
      const requiredXp = getXpRequiredForLevel(user.level)
      this.xpValue.textContent = `${user.xp} / ${requiredXp} XP`
      this.xpBarFill.style.width = `${Math.min(100, (user.xp / requiredXp) * 100)}%`
    }
    this.cash = user.cash

    if (this.authButton) {
      if (user.isGuest) {
        const guestText = this.getLangText('ANÔNIMO', 'ANONYMOUS', 'АНОНИМ', '访客')
        this.authButton.innerHTML = `<span class="btn-icon">👤</span><span class="btn-text"> ${guestText}</span>`
        this.authButton.classList.remove('connected')
        this.authButton.title = this.getLangText(
          'Modo Anônimo (Sem salvamento). Clique para entrar com Google ou Play Games.',
          'Guest Mode (No cloud save). Click to sign in with Google or Play Games.',
          'Анонимный режим (Без сохранения). Нажмите для входа через Google или Play Games.',
          '访客模式（未云端保存）。点击通过 Google 或 Play Games 登录。'
        )
      } else {
        const lvPrefix = this.getLangText('NV', 'LV', 'УР', '等级')
        this.authButton.innerHTML = `<span class="btn-icon">👤</span><span class="btn-text"> ${user.displayName.substring(0, 14)} [${lvPrefix} ${user.level}]</span>`
        this.authButton.classList.add('connected')
        this.authButton.title = this.getLangText(
          `Conectado como ${user.displayName} (${user.provider}). Clique para ver perfil e sincronização.`,
          `Connected as ${user.displayName} (${user.provider}). Click to view profile and synchronization.`,
          `Подключено как ${user.displayName} (${user.provider}). Нажмите для просмотра профиля и синхронизации.`,
          `已登录为 ${user.displayName} (${user.provider})。点击查看档案与同步。`
        )
      }
    }

    const kmh = Math.floor(Math.abs(this.inPlane ? this.plane.speed : this.inVehicle ? this.player.speed : this.character.speed) * 3.6)
    this.speedValue.textContent = String(kmh).padStart(3, '0')
    this.speedFill.style.width = `${Math.min(100, (kmh / 240) * 100)}%`
    this.timeValue.textContent = this.formatTime(this.elapsed)
    this.cashValue.textContent = `$ ${this.cash.toLocaleString('pt-BR')}`

    // Desktop & Mobile Header Run Stats
    const headerLevel = document.querySelector<HTMLElement>('#header-level-value')
    if (headerLevel) headerLevel.textContent = `NV ${user.level}`
    const mobileHeaderLevel = document.querySelector<HTMLElement>('#mobile-header-level-value')
    if (mobileHeaderLevel) mobileHeaderLevel.textContent = String(user.level)
    const headerXp = document.querySelector<HTMLElement>('#header-xp-value')
    const headerXpFill = document.querySelector<HTMLElement>('#header-xp-bar-fill')
    const reqXp = getXpRequiredForLevel(user.level)
    if (headerXp) headerXp.textContent = `${user.xp} / ${reqXp} XP`
    if (headerXpFill) headerXpFill.style.width = `${Math.min(100, (user.xp / reqXp) * 100)}%`
    const headerCash = document.querySelector<HTMLElement>('#header-cash-value')
    if (headerCash) headerCash.textContent = `$ ${this.cash.toLocaleString('pt-BR')}`
    const headerTime = document.querySelector<HTMLElement>('#header-time-value')
    if (headerTime) headerTime.textContent = this.formatTime(this.elapsed)
    
    // Status Modal
    const formattedTime = this.formatTime(this.elapsed)
    const formattedCash = `$ ${this.cash.toLocaleString('pt-BR')}`
    const formattedDistance = `${Math.floor(this.distance).toLocaleString('pt-BR')} m`

    const statusLevelEl = document.querySelector<HTMLElement>('#status-level-value')
    if (statusLevelEl) statusLevelEl.textContent = `NV ${user.level}`
    const statusDistEl = document.querySelector<HTMLElement>('#status-distance-value')
    if (statusDistEl) statusDistEl.textContent = formattedDistance
    const statusTimeEl = document.querySelector<HTMLElement>('#status-time-value')
    if (statusTimeEl) statusTimeEl.textContent = formattedTime
    const statusCashEl = document.querySelector<HTMLElement>('#status-cash-value')
    if (statusCashEl) statusCashEl.textContent = formattedCash
    const statusXpEl = document.querySelector<HTMLElement>('#status-xp-value')
    const statusXpFill = document.querySelector<HTMLElement>('#status-xp-bar-fill')
    if (statusXpEl && statusXpFill) {
      const requiredXp = getXpRequiredForLevel(user.level)
      statusXpEl.textContent = `${user.xp} / ${requiredXp} XP`
      statusXpFill.style.width = `${Math.min(100, (user.xp / requiredXp) * 100)}%`
    }

    this.wantedLabel.textContent = `NÍVEL ${this.wanted.level} / 10`
    this.wantedPanel.classList.toggle('active', this.wanted.level > 0)
    this.wantedPanel.classList.toggle('captured', this.pursuit.bustProgress > 0.02)
    const capturePercent = Math.round(this.pursuit.bustProgress * 100)
    this.captureLabel.textContent = `${capturePercent}%`
    this.captureFill.style.width = `${capturePercent}%`
    this.wantedNote.textContent = this.wanted.level === 0
      ? 'Mantenha a cidade em alerta.'
      : this.wanted.level >= 8
        ? 'Todas as unidades estão atrás de você.'
        : this.wanted.level >= 5
          ? 'Resposta tática a caminho.'
          : 'Patrulhas locais foram alertadas.'
    this.wantedSegments.forEach((segment, index) => {
      segment.classList.toggle('filled', index < this.wanted.level)
      segment.classList.toggle('current', index === this.wanted.level && this.wanted.level < 10 && this.wanted.progress > 0.02)
      if (index === this.wanted.level && this.wanted.level < 10) {
        const fill = `${Math.round(this.wanted.progress * 100)}%`
        segment.style.background = `linear-gradient(90deg, var(--orange) ${fill}, rgba(245,242,233,.15) ${fill})`
      } else {
        segment.style.background = ''
      }
    })

    if (this.inPlane) {
      const energy = this.plane.energyPercent
      const hits = this.plane.hits
      const maxHits = this.plane.maxHits
      const isSmoking = this.plane.isSmoking
      const rings = this.plane.consecutiveRings

      this.energyVehicleKind.textContent = 'AVIÃO BIMOTOR ✈'
      this.energyValue.textContent = `${energy}%`
      this.energyFill.style.width = `${energy}%`
      this.energyHits.textContent = `${hits} / ${maxHits} BATIDAS · ${rings}/7 CÍRCULOS`

      this.energyFill.classList.toggle('warning', energy <= 60 && energy > 25)
      this.energyFill.classList.toggle('critical', energy <= 25 || isSmoking)

      if (this.plane.exploded) {
        this.energyStatus.textContent = 'EXPLODIU'
        this.energyStatus.className = 'energy-status-critical'
        this.energyValue.style.color = '#ff4438'
      } else if (isSmoking) {
        this.energyStatus.textContent = 'FUMAÇA (30+ BATIDAS)'
        this.energyStatus.className = 'energy-status-critical'
        this.energyValue.style.color = '#ff4438'
      } else if (this.plane.state === 'taxi') {
        const remaining = Math.max(0, 3.0 - this.plane.stateTimer).toFixed(1)
        this.energyStatus.textContent = `DECOLANDO (${remaining}s)`
        this.energyStatus.className = 'energy-status-warning'
        this.energyValue.style.color = '#38bdf8'
      } else {
        this.energyStatus.textContent = `ALT ${Math.round(this.plane.altitude)}m · ${rings}/7 CÍRCULOS`
        this.energyStatus.className = 'energy-status-safe'
        this.energyValue.style.color = '#38bdf8'
      }
    } else if (this.inVehicle) {
      const kindName = this.player.police
        ? 'VIATURA'
        : this.player.kind === 'fuel_tanker'
          ? 'CAMINHÃO TANQUE'
          : this.player.kind === 'car_hauler'
            ? 'CEGONHA'
        : this.player.kind === 'taxi'
          ? 'TÁXI'
        : this.player.kind === 'bomb_car'
          ? 'CARRO-BOMBA'
          : this.player.kind === 'truck'
            ? 'CAMINHÃO'
            : this.player.kind === 'bus'
              ? 'ÔNIBUS'
              : this.player.kind === 'pickup'
                ? 'PICAPE'
                : this.player.kind === 'suv'
                  ? 'SUV'
                  : this.player.kind === 'bicycle'
                    ? 'BICICLETA'
                    : 'SEDAN'

      const energy = this.player.energyPercent
      const hits = this.player.hits
      const maxHits = this.player.maxHits
      const isSmoking = this.player.isSmoking

      this.energyVehicleKind.textContent = kindName
      this.energyValue.textContent = `${energy}%`
      this.energyFill.style.width = `${energy}%`
      this.energyHits.textContent = `${hits} / ${maxHits} BATIDAS`

      this.energyFill.classList.toggle('warning', energy <= 60 && energy > 25)
      this.energyFill.classList.toggle('critical', energy <= 25 || isSmoking)

      if (this.player.exploded) {
        this.energyStatus.textContent = 'EXPLODIU'
        this.energyStatus.className = 'energy-status-critical'
        this.energyValue.style.color = '#ff4438'
      } else if (isSmoking) {
        this.energyStatus.textContent = 'FUMAÇA'
        this.energyStatus.className = 'energy-status-critical'
        this.energyValue.style.color = '#ff4438'
      } else if (energy <= 60) {
        this.energyStatus.textContent = `${energy}%`
        this.energyStatus.className = 'energy-status-warning'
        this.energyValue.style.color = '#f7bf4a'
      } else {
        this.energyStatus.textContent = `${energy}%`
        this.energyStatus.className = 'energy-status-safe'
        this.energyValue.style.color = '#3ddc84'
      }
    } else {
      this.energyVehicleKind.textContent = 'A PÉ'
      this.energyValue.textContent = '--'
      this.energyFill.style.width = '0%'
      this.energyHits.textContent = 'SEM VEÍCULO'
      this.energyStatus.textContent = '--'
      this.energyStatus.className = 'energy-status-safe'
      this.energyValue.style.color = 'var(--muted)'
    }
  }

  public getLangText(pt: string, en: string, ru: string, zh: string): string {
    if (this.currentGameLang === 'en') return en
    if (this.currentGameLang === 'ru') return ru
    if (this.currentGameLang === 'zh') return zh
    return pt
  }

  private updateMissionCards(): void {
    if (this.activeContractsCountEl) {
      this.activeContractsCountEl.textContent = this.missions.active.length.toString()
    }
    if (this.completedContractsCountEl) {
      this.completedContractsCountEl.textContent = this.missions.completed.length.toString()
    }

    this.missionList.innerHTML = ''

    if (this.contractsTab === 'active') {
      const activeMissions = this.missions.active
      if (activeMissions.length === 0) {
        const empty = document.createElement('div')
        empty.className = 'mission-empty'
        empty.textContent = this.getLangText(
          'TODAS AS MISSÕES FORAM CONCLUÍDAS! PARABÉNS!',
          'ALL CONTRACTS HAVE BEEN COMPLETED! CONGRATULATIONS!',
          'ВСЕ КОНТРАКТЫ ВЫПОЛНЕНЫ! ПОЗДРАВЛЯЕМ!',
          '所有任务已全部完成！恭喜！'
        )
        this.missionList.appendChild(empty)
        return
      }

      for (const mission of activeMissions) {
        const card = document.createElement('div')
        card.className = 'mission'
        const progress = Math.floor(mission.progress)
        const percent = Math.min(100, (mission.progress / mission.target) * 100)
        const title = this.getTranslatedTitle(mission.id, mission.title)
        card.innerHTML = `
          <div class="mission-title">${title}</div>
          <div class="mission-reward">+$${mission.reward}</div>
          <div class="mission-progress">
            <div class="mission-track"><div class="mission-fill" style="width:${percent}%"></div></div>
            <span class="mission-count">${progress}/${mission.target}${mission.unit === 'm' ? 'm' : ''}</span>
          </div>
        `
        this.missionList.appendChild(card)
      }
    } else {
      const completedMissions = this.missions.completed
      if (completedMissions.length === 0) {
        const empty = document.createElement('div')
        empty.className = 'mission-empty'
        empty.textContent = this.getLangText(
          'NENHUMA MISSÃO CONCLUÍDA AINDA.\nCUMPRA OS CONTRATOS ATIVOS PELA CIDADE!',
          'NO COMPLETED CONTRACTS YET.\nFULFILL ACTIVE CONTRACTS AROUND THE CITY!',
          'ПОКА НЕТ ВЫПОЛНЕННЫХ КОНТРАКТОВ.\nВЫПОЛНЯЙТЕ АКТИВНЫЕ ЗАДАНИЯ В ГОРОДЕ!',
          '暂无已完成的任务。\n快去城市中执行进行中的任务吧！'
        )
        this.missionList.appendChild(empty)
        return
      }

      for (const mission of completedMissions) {
        const card = document.createElement('div')
        card.className = 'mission completed'
        const title = this.getTranslatedTitle(mission.id, mission.title)
        const completedLabel = this.getLangText('CONCLUÍDO', 'COMPLETED', 'ВЫПОЛНЕНО', '已完成')
        card.innerHTML = `
          <div class="mission-title"><span style="color:#4ade80;font-weight:bold;margin-right:5px;">✓</span>${title}</div>
          <div class="mission-reward" style="color:#4ade80;">+$${mission.reward}</div>
          <div class="mission-progress">
            <div class="mission-track"><div class="mission-fill" style="width:100%;background:#4ade80;"></div></div>
            <span class="mission-count" style="color:#4ade80;font-weight:bold;">${completedLabel}</span>
          </div>
        `
        this.missionList.appendChild(card)
      }
    }
  }

  private getTranslatedTitle(id: string, defaultTitle: string): string {
    if (this.currentGameLang === 'pt') return defaultTitle

    const enTitles: Record<string, string> = {
      'time-trial-run': 'Time Trial: Complete all 3 stages through city streets',
      'taxi-fares': 'Crazy Taxi: Take 3 passengers with radical stunts',
      'speed-bomb': 'Speed Bomb: Stay above 75 km/h for 45s in the Bomb Car',
      'rampage-police': 'Rampage Mode: Destroy 15 police cars in 60s',
      'ramp-jumps': 'Perform 3 stunt jumps off the car hauler ramp',
      'car-haul': 'Collect 5 cars using the car hauler truck',
      'aerial-ace': 'Fly through 7 floating rings (plane)',
      'king-kong': 'Defeat the King Kong Boss on top of the tower',
      'monster-crush': 'Crush 10 cars with the Monster Truck',
      'tanker-fuel': 'Deliver flammable fuel to the gas station',
      'bus-commuters': 'Pick up 10 commuters with the bus',
      'rally-dunes': 'Dune Rally: Finish in 1st or 2nd place in the circuit',
      'zombie-arena': 'Survival Arena: Survive all 4 waves of zombies and monsters',
      'stretch-1': 'Drive 350 meters through the city',
      'cash-1': 'Collect 4 scattered tokens',
      'survivor-1': 'Survive for 45 seconds escaping the police',
      'heat-1': 'Reach Wanted Level 3',
      'close-pass': 'Close escape from 3 police cars',
      'stretch-2': 'Drive 900 meters during the pursuit',
      'heat-2': 'Reach Wanted Level 6',
      'big-haul': 'Collect 9 tokens in the city',
      'marathon': 'Survive for 100 seconds in the city',
    }

    const ruTitles: Record<string, string> = {
      'time-trial-run': 'Гонка со временем: Пройдите все 3 этапа по улицам города',
      'taxi-fares': 'Безумное такси: Развезите 3 пассажиров с трюками',
      'speed-bomb': 'Скоростная бомба: Держите скорость выше 75 км/ч 45 сек',
      'rampage-police': 'Режим ярости: Уничтожьте 15 полицейских машин за 60 сек',
      'ramp-jumps': 'Совершите 3 трюковых прыжка с рампы автовоза',
      'car-haul': 'Соберите 5 автомобилей с помощью автовоза',
      'aerial-ace': 'Пролетите через 7 парящих колец (самолёт)',
      'king-kong': 'Победите босса Кинг-Конга на крыше башни',
      'monster-crush': 'Раздавите 10 машин на Монстр-траке',
      'tanker-fuel': 'Доставьте горючее топливо на заправочную станцию',
      'bus-commuters': 'Подберите 10 пассажиров на автобусе',
      'rally-dunes': 'Ралли по дюнам: Займите 1-е или 2-е место на трассе',
      'zombie-arena': 'Арена выживания: Переживите все 4 волны зомби и монстров',
      'stretch-1': 'Проедьте 350 метров по городу',
      'cash-1': 'Соберите 4 разбросанных жетона',
      'survivor-1': 'Продержитесь 45 секунд во время побега от полиции',
      'heat-1': 'Достигните 3-го уровня розыска',
      'close-pass': 'Уйдите от столкновения с 3 полицейскими машинами',
      'stretch-2': 'Проедьте 900 метров во время погони',
      'heat-2': 'Достигните 6-го уровня розыска',
      'big-haul': 'Соберите 9 жетонов в городе',
      'marathon': 'Продержитесь 100 секунд в городе',
    }

    const zhTitles: Record<string, string> = {
      'time-trial-run': '限时竞速：穿越城市街道完成全部3个赛段',
      'taxi-fares': '疯狂出租车：用特技动作接送3名乘客',
      'speed-bomb': '极速炸弹：在炸弹车中保持75公里/小时以上达45秒',
      'rampage-police': '狂暴模式：在60秒内摧毁15辆警车',
      'ramp-jumps': '从轿运车坡道完成3次特技飞跃',
      'car-haul': '使用轿运车收集5辆汽车',
      'aerial-ace': '驾驶飞机穿过7个空中光环',
      'king-kong': '击败摩天大楼顶端的金刚Boss',
      'monster-crush': '开怪兽卡车碾碎10辆汽车',
      'tanker-fuel': '将易燃燃料运送到加油站',
      'bus-commuters': '驾驶公交车载运10名乘客',
      'rally-dunes': '沙丘拉力赛：在电竞赛道取得前两名',
      'zombie-arena': '生存竞技场：在4波丧尸与怪物袭击中幸存',
      'stretch-1': '在城市中行驶350米',
      'cash-1': '收集4枚散落的金币',
      'survivor-1': '摆脱警方追捕生存45秒',
      'heat-1': '通缉等级达到3星',
      'close-pass': '惊险避开3辆警车',
      'stretch-2': '在追逐中行驶900米',
      'heat-2': '通缉等级达到6星',
      'big-haul': '在城市中收集9枚金币',
      'marathon': '在城市中存活100秒',
    }

    if (this.currentGameLang === 'en') return enTitles[id] || defaultTitle
    if (this.currentGameLang === 'ru') return ruTitles[id] || defaultTitle
    if (this.currentGameLang === 'zh') return zhTitles[id] || defaultTitle
    return defaultTitle
  }

  private applyLanguage(): void {
    const user = usersDB.getCurrentUser()

    // Topbar buttons
    const statusBtn = document.querySelector<HTMLButtonElement>('#status-button')
    if (statusBtn) statusBtn.innerHTML = `<span class="btn-icon">📊</span><span class="btn-text"> ${this.getLangText('STATUS', 'STATUS', 'СТАТУС', '状态')}</span>`
    if (this.garageBtn) this.garageBtn.innerHTML = `<span class="btn-icon">🚗</span><span class="btn-text"> ${this.getLangText('GARAGEM', 'GARAGE', 'ГАРАЖ', '车库')}</span>`
    if (this.shopBtn) this.shopBtn.innerHTML = `<span class="btn-icon">🏪</span><span class="btn-text"> ${this.getLangText('LOJA', 'SHOP', 'МАГАЗИН', '商店')}</span>`
    if (this.leaderboardBtn) this.leaderboardBtn.innerHTML = `<span class="btn-icon">🏆</span><span class="btn-text"> ${this.getLangText('RANKING', 'LEADERBOARD', 'РЕЙТИНГ', '排行榜')}</span>`
    if (this.settingsButton) this.settingsButton.innerHTML = `<span class="btn-icon">⚙️</span><span class="btn-text"> ${this.getLangText('AJUSTES', 'SETTINGS', 'НАСТРОЙКИ', '设置')}</span>`
    if (this.pauseSettingsBtn) this.pauseSettingsBtn.textContent = this.getLangText('⚙️ CONFIGURAÇÕES', '⚙️ SETTINGS', '⚙️ НАСТРОЙКИ', '⚙️ 设置')

    if (this.authButton) {
      if (user && user.isGuest) {
        this.authButton.innerHTML = `<span class="btn-icon">👤</span><span class="btn-text"> ${this.getLangText('ANÔNIMO', 'ANONYMOUS', 'АНОНИМ', '访客')}</span>`
      } else if (user && user.displayName) {
        const lvPrefix = this.getLangText('NV', 'LV', 'УР', '等级')
        this.authButton.innerHTML = `<span class="btn-icon">👤</span><span class="btn-text"> ${user.displayName.substring(0, 14)} [${lvPrefix} ${user.level}]</span>`
      } else {
        this.authButton.innerHTML = `<span class="btn-icon">👤</span><span class="btn-text"> ${this.getLangText('CONECTAR', 'CONNECT', 'ВОЙТИ', '登录')}</span>`
      }
    }

    // Run Stats labels
    const levelLabelEl = document.querySelector('.level-stat .stat-label')
    if (levelLabelEl) levelLabelEl.textContent = this.getLangText('NÍVEL', 'LEVEL', 'УРОВЕНЬ', '等级')
    
    if (this.levelValue && user) {
      const lvPrefix = this.getLangText('NV', 'LV', 'УР', '等级')
      this.levelValue.textContent = `${lvPrefix} ${user.level}`
    }

    const distanceLabelEl = document.querySelector('.run-stats .stat:nth-child(3) .stat-label')
    if (distanceLabelEl) distanceLabelEl.textContent = this.getLangText('DISTÂNCIA', 'DISTANCE', 'ДИСТАНЦИЯ', '距离')

    const timeLabelEl = document.querySelector('.run-stats .stat:nth-child(4) .stat-label')
    if (timeLabelEl) timeLabelEl.textContent = this.getLangText('TEMPO', 'TIME', 'ВРЕМЯ', '时间')

    const cashLabelEl = document.querySelector('.cash-stat .stat-label')
    if (cashLabelEl) cashLabelEl.textContent = this.getLangText('DINHEIRO', 'CASH', 'ДЕНЬГИ', '现金')

    // Wanted panel
    const wantedHeadingSpan = document.querySelector('.wanted-panel .wanted-heading span:nth-child(2)')
    if (wantedHeadingSpan) wantedHeadingSpan.textContent = this.getLangText('PROCURADO', 'WANTED', 'РОЗЫСК', '通缉')

    const detentionHeadingSpan = document.querySelector('.capture-heading span:nth-child(1)')
    if (detentionHeadingSpan) detentionHeadingSpan.textContent = this.getLangText('RISCO DE DETENÇÃO', 'DETENTION RISK', 'РИСК АРЕСТА', '被捕风险')

    // Contracts panel
    const contractsHeadingSpan = document.querySelector('.panel-heading .heading-left span:nth-child(2)')
    if (contractsHeadingSpan) contractsHeadingSpan.textContent = this.getLangText('CONTRATOS', 'CONTRACTS', 'КОНТРАКТЫ', '任务')

    const tabActiveBtn = document.querySelector('#contracts-tab-active')
    if (tabActiveBtn) {
      const count = document.querySelector('#active-contracts-count')?.textContent || '0'
      const label = this.getLangText('ATIVAS', 'ACTIVE', 'АКТИВНЫЕ', '进行中')
      tabActiveBtn.innerHTML = `${label} (<span id="active-contracts-count">${count}</span>)`
    }
    const tabCompletedBtn = document.querySelector('#contracts-tab-completed')
    if (tabCompletedBtn) {
      const count = document.querySelector('#completed-contracts-count')?.textContent || '0'
      const label = this.getLangText('CONCLUÍDAS', 'COMPLETED', 'ВЫПОЛНЕННЫЕ', '已完成')
      tabCompletedBtn.innerHTML = `${label} (<span id="completed-contracts-count">${count}</span>)`
    }

    // Start screen overlay
    const startKicker = document.querySelector('#start-overlay .title-kicker')
    if (startKicker) {
      startKicker.innerHTML = this.getLangText(
        '<span></span> UMA CIDADE. DEZ NÍVEIS DE CAOS.',
        '<span></span> ONE CITY. TEN LEVELS OF CHAOS.',
        '<span></span> ОДИН ГОРОД. ДЕСЯТЬ УРОВНЕЙ ХАОСА.',
        '<span></span> 一座城市。十重混乱。'
      )
    }

    const startTitle = document.querySelector('#start-overlay h1')
    if (startTitle) startTitle.innerHTML = 'MOST<br><em>WANTED CAR.</em>'

    const startIntro = document.querySelector('#start-overlay .intro-copy')
    if (startIntro) {
      startIntro.innerHTML = this.getLangText(
        'Pegue a estrada com carro ou decole com o avião bimotor ou com o transformer, despiste a polícia e sobreviva!',
        'Hit the road with a car or take off with the twin-engine plane or transformer, outrun the police and survive!',
        'Гоняйте на машине или взлетайте на двухмоторном самолёте и трансформере, уходите от полиции и выживайте!',
        '驾驶赛车飞驰或操控双发飞机与变形机甲升空，甩开警方追捕并生存下去！'
      )
    }

    const startDetails = document.querySelector('#start-overlay .start-details')
    if (startDetails) {
      startDetails.innerHTML = ''
    }

    const startButton = document.querySelector('#start-button')
    if (startButton) {
      startButton.innerHTML = this.getLangText(
        'INICIAR PERSEGUIÇÃO <span>↗</span>',
        'START PURSUIT <span>↗</span>',
        'НАЧАТЬ ПОГОНЮ <span>↗</span>',
        '开始追逐 <span>↗</span>'
      )
    }

    const controlHint = document.querySelector('#start-overlay .control-hint')
    if (controlHint) {
      controlHint.innerHTML = this.getLangText(
        'WASD / SETAS DIRIGIR / PILOTAR <i>·</i> E ENTRAR NO CARRO OU AVIÃO <i>·</i> C CÂMERA <i>·</i> M MAPA <i>·</i> P PAUSA',
        'WASD / ARROWS TO DRIVE / PILOT <i>·</i> E TO ENTER CAR OR PLANE <i>·</i> C CAMERA <i>·</i> M MAP <i>·</i> P PAUSE',
        'WASD / СТРЕЛКИ УПРАВЛЕНИЕ <i>·</i> E СЕСТЬ В МАШИНУ / САМОЛЁТ <i>·</i> C КАМЕРА <i>·</i> M КАРТА <i>·</i> P ПАУЗА',
        'WASD / 方向键 驾驶/飞行 <i>·</i> E 进入载具 <i>·</i> C 视角 <i>·</i> M 地图 <i>·</i> P 暂停'
      )
    }

    // Paused screen overlay
    const pauseKicker = document.querySelector('#pause-overlay .title-kicker')
    if (pauseKicker) {
      pauseKicker.innerHTML = this.getLangText(
        '<span></span> PAUSA',
        '<span></span> PAUSE',
        '<span></span> ПАУЗА',
        '<span></span> 暂停'
      )
    }

    const pauseTitle = document.querySelector('#pause-overlay h2')
    if (pauseTitle) {
      pauseTitle.innerHTML = this.getLangText(
        'JOGO<br><em>PAUSADO.</em>',
        'GAME<br><em>PAUSED.</em>',
        'ИГРА<br><em>НА ПАУЗЕ.</em>',
        '游戏<br><em>已暂停。</em>'
      )
    }

    const pauseIntro = document.querySelector('#pause-overlay .intro-copy')
    if (pauseIntro) {
      pauseIntro.innerHTML = this.getLangText(
        'A perseguição está congelada. Ajuste sua estratégia ou respire fundo antes de retomar a fuga.',
        'The pursuit is frozen. Adjust your strategy or take a deep breath before resuming your escape.',
        'Погоня приостановлена. Продумайте стратегию перед продолжением побега.',
        '追捕已暂停。在继续逃亡前调整你的策略或稍作休整。'
      )
    }

    const pauseResumeBtn = document.querySelector('#resume-button')
    if (pauseResumeBtn) {
      pauseResumeBtn.innerHTML = this.getLangText(
        'CONTINUAR <span>▶</span>',
        'RESUME <span>▶</span>',
        'ПРОДОЛЖИТЬ <span>▶</span>',
        '继续游戏 <span>▶</span>'
      )
    }

    const pauseRestartBtn = document.querySelector('#restart-button')
    if (pauseRestartBtn) {
      pauseRestartBtn.innerHTML = this.getLangText(
        'REINICIAR CORRIDA <span>↻</span>',
        'RESTART RUN <span>↻</span>',
        'НАЧАТЬ ЗАНОВО <span>↻</span>',
        '重新开始 <span>↻</span>'
      )
    }

    const pauseControlHint = document.querySelector('#pause-overlay .control-hint')
    if (pauseControlHint) {
      pauseControlHint.textContent = this.getLangText(
        'PRESSIONE P OU ESC PARA CONTINUAR',
        'PRESS P OR ESC TO CONTINUE',
        'НАЖМИТЕ P ИЛИ ESC ДЛЯ ПРОДОЛЖЕНИЯ',
        '按 P 或 ESC 继续'
      )
    }

    // End screen overlay
    const endKicker = document.querySelector('#end-overlay .title-kicker')
    if (endKicker) {
      endKicker.innerHTML = this.getLangText(
        '<span></span> FIM DE CORRIDA',
        '<span></span> GAME OVER',
        '<span></span> КОНЕЦ ИГРЫ',
        '<span></span> 追捕结束'
      )
    }

    const endTitle = document.querySelector('#end-title')
    if (endTitle) {
      endTitle.innerHTML = this.getLangText(
        'VOCÊ FOI<br><em>ALCANÇADO.</em>',
        'YOU WERE<br><em>CAUGHT.</em>',
        'ВЫ БЫЛИ<br><em>ПОЙМАНЫ.</em>',
        '你被<br><em>抓获了。</em>'
      )
    }

    const endSummary = document.querySelector('#end-summary')
    if (endSummary) {
      endSummary.textContent = this.getLangText(
        'A cidade vai lembrar dessa.',
        'The city will remember this run.',
        'Город запомнит этот заезд.',
        '这座城市会记住这场追逐。'
      )
    }

    const retryButton = document.querySelector('#retry-button')
    if (retryButton) {
      retryButton.innerHTML = this.getLangText(
        'TENTAR DE NOVO <span>↗</span>',
        'TRY AGAIN <span>↗</span>',
        'ПОПРОБОВАТЬ СНОВА <span>↗</span>',
        '再试一次 <span>↗</span>'
      )
    }

    // Controls Hint bar (bottom)
    const bottomControlsHint = document.querySelector('.controls-hint')
    if (bottomControlsHint) {
      bottomControlsHint.innerHTML = this.getLangText(
        '<span class="keycap">W</span><span class="keycap">A</span><span class="keycap">S</span><span class="keycap">D</span><span>MOVER / DIRIGIR</span><span class="keycap space-key">SPACE</span><span>FREIO</span><span class="keycap camera-key">C</span><span>CÂMERA</span><span class="keycap action-key">E</span><span>ENTRAR / SAIR</span><span class="keycap map-key">M</span><span>MAPA</span><span class="keycap pause-key">P</span><span>PAUSAR</span>',
        '<span class="keycap">W</span><span class="keycap">A</span><span class="keycap">S</span><span class="keycap">D</span><span>MOVE / DRIVE</span><span class="keycap space-key">SPACE</span><span>BRAKE</span><span class="keycap camera-key">C</span><span>CAMERA</span><span class="keycap action-key">E</span><span>ENTER / EXIT</span><span class="keycap map-key">M</span><span>MAP</span><span class="keycap pause-key">P</span><span>PAUSE</span>',
        '<span class="keycap">W</span><span class="keycap">A</span><span class="keycap">S</span><span class="keycap">D</span><span>ДВИЖЕНИЕ / ЕЗДА</span><span class="keycap space-key">SPACE</span><span>ТОРМОЗ</span><span class="keycap camera-key">C</span><span>КАМЕРА</span><span class="keycap action-key">E</span><span>ВОЙТИ / ВЫЙТИ</span><span class="keycap map-key">M</span><span>КАРТА</span><span class="keycap pause-key">P</span><span>ПАУЗА</span>',
        '<span class="keycap">W</span><span class="keycap">A</span><span class="keycap">S</span><span class="keycap">D</span><span>移动 / 驾驶</span><span class="keycap space-key">SPACE</span><span>刹车</span><span class="keycap camera-key">C</span><span>视角</span><span class="keycap action-key">E</span><span>进入 / 离开</span><span class="keycap map-key">M</span><span>地图</span><span class="keycap pause-key">P</span><span>暂停</span>'
      )
    }

    // Settings Modal
    const settingsKicker = document.querySelector('#settings-modal .title-kicker')
    if (settingsKicker) {
      settingsKicker.innerHTML = this.getLangText(
        '<span></span> PERFORMANCE & VÍDEO',
        '<span></span> PERFORMANCE & VIDEO',
        '<span></span> ПРОИЗВОДИТЕЛЬНОСТЬ И ВИДЕО',
        '<span></span> 性能与图像'
      )
    }

    const settingsTitle = document.querySelector('#settings-modal h2')
    if (settingsTitle) settingsTitle.textContent = this.getLangText('⚙️ AJUSTES', '⚙️ SETTINGS', '⚙️ НАСТРОЙКИ', '⚙️ 设置')

    const soundLabel = document.querySelector('#sound-settings-label')
    if (soundLabel) soundLabel.textContent = this.getLangText('ÁUDIO & EFEITOS SONOROS', 'AUDIO & SOUND EFFECTS', 'ЗВУК И ЭФФЕКТЫ', '音频与音效')
    const soundHelp = document.querySelector('#sound-settings-help')
    if (soundHelp) {
      soundHelp.textContent = this.getLangText(
        'Ative ou silencie os efeitos de aceleração, colisões, sirenes policiais e turbos.',
        'Enable or mute acceleration, collision, police siren, and turbo sound effects.',
        'Включите или отключите звуки ускорения, столкновений, сирен полиции и турбо.',
        '开启或静音加速、碰撞、警笛和涡轮增压音效。'
      )
    }

    const fpsLabel = document.querySelector('#fps-settings-label')
    if (fpsLabel) fpsLabel.textContent = this.getLangText('LIMITAR TAXA DE QUADROS (FPS)', 'LIMIT FRAME RATE (FPS)', 'ОГРАНИЧЕНИЕ ЧАСТОТЫ КАДРОВ (FPS)', '帧率限制 (FPS)')
    const fpsHelp = document.querySelector('#fps-settings-help')
    if (fpsHelp) {
      fpsHelp.textContent = this.getLangText(
        'Nota: O jogo sempre inicia no menor FPS (30) para economizar bateria/energia.',
        'Note: The game always starts at the lowest FPS (30) to save battery/power.',
        'Примечание: игра запускается с 30 FPS для экономии батареи.',
        '注意：游戏始终以最低帧率 (30 FPS) 启动以节省电池电量。'
      )
    }

    const shadowLabel = document.querySelector('#shadow-settings-label')
    if (shadowLabel) shadowLabel.textContent = this.getLangText('SOMBRAS PROJETADAS', 'SHADOWS CAST', 'ОТБРАСЫВАНИЕ ТЕНЕЙ', '实时阴影')
    const shadowHelp = document.querySelector('#shadow-settings-help')
    if (shadowHelp) {
      shadowHelp.textContent = this.getLangText(
        'Desative as sombras projetadas se o jogo apresentar travamento.',
        'Disable shadows if the game is lagging.',
        'Отключите тени, если игра подтормаживает.',
        '若游戏卡顿，请关闭实时阴影。'
      )
    }

    const accelLabel = document.querySelector('#accel-settings-label')
    if (accelLabel) accelLabel.textContent = this.getLangText('ACELERAÇÃO AUTOMÁTICA', 'AUTO ACCELERATION', 'АВТОМАТИЧЕСКИЙ РАЗГОН', '自动油门')
    const accelHelp = document.querySelector('#accel-settings-help')
    if (accelHelp) {
      accelHelp.textContent = this.getLangText(
        'Acelera de forma automática quando você não estiver freando ou dando ré.',
        'Automatically accelerates when you are not braking or reversing.',
        'Автоматический разгон, когда вы не тормозите и не сдаёте назад.',
        '在未踩刹车或倒车时自动保持油门加速。'
      )
    }

    const controlLabel = document.querySelector('#control-settings-label')
    if (controlLabel) controlLabel.textContent = this.getLangText('MODO DE DIREÇÃO NO CELULAR', 'MOBILE STEERING MODE', 'РЕЖИМ УПРАВЛЕНИЯ НА ТЕЛЕФОНЕ', '移动端转向模式')
    const controlHelp = document.querySelector('#control-settings-help')
    if (controlHelp) {
      controlHelp.textContent = this.getLangText(
        'Escolha entre o joystick redondo com as 4 setas, sensor de inclinação do aparelho (giroscópio) ou toques nas laterais esquerda e direita da tela.',
        'Choose between the round joystick with 4 arrows, device tilt sensor (gyroscope), or touches on the left and right sides of the screen.',
        'Выберите круглый джойстик, гироскоп (наклон устройства) или нажатия по краям экрана.',
        '可选择圆形虚拟摇杆、手机陀螺仪倾斜感应或屏幕左右点击转向。'
      )
    }

    const graphicsLabel = document.querySelector('#graphics-settings-label')
    if (graphicsLabel) graphicsLabel.textContent = this.getLangText('MODO DE DESIGN GRÁFICO', 'GRAPHICS DESIGN MODE', 'РЕЖИМ ГРАФИКИ', '图形画质模式')
    const graphicsHelp = document.querySelector('#graphics-settings-help')
    if (graphicsHelp) {
      graphicsHelp.textContent = this.getLangText(
        'Baixa: Low Poly sem iluminação. Média: Greeble clássico. Alta: High Poly + SSAO. Ultra ⚡: Iluminação PBR HD, Oclusão SSAO e Path Tracing.',
        'Low: Low Poly without lighting. Medium: Classic Greeble. High: High Poly + SSAO. Ultra ⚡: HD PBR Lighting, SSAO & Path Tracing.',
        'Низкая: Low Poly без освещения. Средняя: Классический Greeble. Высокая: High Poly + SSAO. Ultra ⚡: PBR освещение, SSAO и трассировка путей.',
        '低画质: 无光照Low Poly。中画质: 经典Greeble。高画质: High Poly + SSAO。Ultra ⚡: HD PBR光照、SSAO与光追。'
      )
    }

    const interfaceLabel = document.querySelector('#interface-mode-label')
    if (interfaceLabel) interfaceLabel.textContent = this.getLangText('MODO DA INTERFACE PRINCIPAL', 'MAIN INTERFACE MODE', 'РЕЖИМ ГЛАВНОГО ИНТЕРФЕЙСА', '主界面显示模式')
    const interfaceHelp = document.querySelector('#interface-mode-help')
    if (interfaceHelp) {
      interfaceHelp.textContent = this.getLangText(
        'Atual (padrão): exibe todos os painéis, contratos, dicas e botões na interface principal. Compacta: oculta painéis secundários e botões extras para deixar a visão da cidade mais limpa.',
        'Default: displays all panels, contracts, hints, and buttons on the main HUD. Compact: hides secondary panels and extra buttons for a cleaner view of the city.',
        'Текущий (по умолчанию): показывает все панели, контракты, подсказки и кнопки. Компактный: скрывает второстепенные панели для более чистого обзора города.',
        '默认完整界面：显示所有面板、任务列表、提示与快捷按钮。精简紧凑界面：隐藏次要面板和多余按钮，让城市驾驶视野更清爽。'
      )
    }

    const langLabel = document.querySelector('#lang-settings-label')
    if (langLabel) langLabel.textContent = this.getLangText('IDIOMA DO JOGO // GAME LANGUAGE', 'GAME LANGUAGE', 'ЯЗЫК ИГРЫ // GAME LANGUAGE', '游戏语言 // GAME LANGUAGE')
    const langHelp = document.querySelector('#lang-settings-help')
    if (langHelp) {
      langHelp.textContent = this.getLangText(
        'Escolha o idioma dos textos do jogo / Choose the game language.',
        'Choose the game language.',
        'Выберите язык интерфейса игры.',
        '选择游戏显示语言。'
      )
    }

    const settingsOptions = document.querySelectorAll('#settings-modal .settings-option-btn')

    // Options texts
    settingsOptions.forEach(btn => {
      const shadowAttr = btn.getAttribute('data-shadow')
      if (shadowAttr === 'true') btn.textContent = this.getLangText('COM SOMBRAS', 'WITH SHADOWS', 'С ТЕНЯМИ', '开启阴影')
      if (shadowAttr === 'false') btn.textContent = this.getLangText('SEM SOMBRAS', 'NO SHADOWS', 'БЕЗ ТЕНЕЙ', '关闭阴影')

      const accelAttr = btn.getAttribute('data-accel')
      if (accelAttr === 'true') btn.textContent = this.getLangText('LIGADA', 'ON', 'ВКЛ', '开启')
      if (accelAttr === 'false') btn.textContent = this.getLangText('DESLIGADA', 'OFF', 'ВЫКЛ', '关闭')

      const graphicsAttr = btn.getAttribute('data-graphics')
      if (graphicsAttr === 'low') btn.textContent = this.getLangText('BAIXA', 'LOW', 'НИЗКАЯ', '低画质')
      if (graphicsAttr === 'medium') btn.textContent = this.getLangText('MÉDIA', 'MEDIUM', 'СРЕДНЯЯ', '中画质')
      if (graphicsAttr === 'high') btn.textContent = this.getLangText('ALTA', 'HIGH', 'ВЫСОКАЯ', '高画质')

      const modeAttr = btn.getAttribute('data-controls-mode')
      if (modeAttr === 'joystick') btn.textContent = this.getLangText('🕹️ JOYSTICK REDONDO', '🕹️ ROUND JOYSTICK', '🕹️ КРУГЛЫЙ ДЖОЙСТИК', '🕹️ 摇杆控制器')
      if (modeAttr === 'tilt') btn.textContent = this.getLangText('📱 INCLINAÇÃO (SENSOR)', '📱 TILT (SENSOR)', '📱 ГИРОСКОП (НАКЛОН)', '📱 陀螺仪倾斜')
      if (modeAttr === 'touch') btn.textContent = this.getLangText('👆 TOQUE ESQ / DIR', '👆 TOUCH LEFT / RIGHT', '👆 КАСАНИЕ ЛЕВ / ПРАВ', '👆 左右点击')

      const uiModeAttr = btn.getAttribute('data-ui-mode')
      if (uiModeAttr === 'default') btn.textContent = this.getLangText('🖥️ INTERFACE ATUAL', '🖥️ CURRENT INTERFACE', '🖥️ ТЕКУЩИЙ ИНТЕРФЕЙС', '🖥️ 默认完整界面')
      if (uiModeAttr === 'compact') btn.textContent = this.getLangText('✨ INTERFACE COMPACTA', '✨ COMPACT INTERFACE', '✨ КОМПАКТНЫЙ ИНТЕРФЕЙС', '✨ 精简紧凑界面')

      const langAttr = btn.getAttribute('data-lang')
      if (langAttr === 'pt') btn.textContent = '🇧🇷 PORTUGUÊS'
      if (langAttr === 'en') btn.textContent = '🇺🇸 ENGLISH'
      if (langAttr === 'ru') btn.textContent = '🇷🇺 РУССКИЙ'
      if (langAttr === 'zh') btn.textContent = '🇨🇳 中文'
    })

    // TimeTrial HUD translations
    const ttBadge = document.querySelector('.time-trial-badge')
    if (ttBadge) ttBadge.textContent = this.getLangText('⏱️ CORRIDA CONTRA O TEMPO', '⏱️ TIME TRIAL RACE', '⏱️ ГОНКА НА ВРЕМЯ', '⏱️ 限时街头竞速')
    const ttTimerLabel = document.querySelector('.time-trial-timer-label')
    if (ttTimerLabel) ttTimerLabel.textContent = this.getLangText('CRONÔMETRO REGRESSIVO:', 'COUNTDOWN TIMER:', 'ТАЙМЕР:', '倒计时：')
    const ttHint = document.querySelector('#time-trial-hint')
    if (ttHint) {
      ttHint.textContent = this.getLangText(
        'SIGA A LINHA NO CHÃO DAS RUAS ATÉ O PRÓXIMO ARCO!',
        'FOLLOW THE STREET LINE TO THE NEXT ARCH!',
        'СЛЕДУЙТЕ ПО ЛИНИИ НА ДОРОГЕ К СЛЕДУЮЩЕЙ АРКЕ!',
        '沿着路面引导线驶向下一座拱门！'
      )
    }

    if (this.closeSettingsBtn) {
      this.closeSettingsBtn.textContent = this.getLangText('CONFIRMAR E SALVAR', 'CONFIRM AND SAVE', 'ПОДТВЕРДИТЬ И СОХРАНИТЬ', '确认并保存')
    }

    // Update auto-acceleration text on HUD if any
    this.updateAutoAccelUI()
    this.updateMissionCards()
    this.updateProfileModalUI()
  }

  private initStrandedCars(): void {
    for (const sc of this.strandedCars) {
      sc.car.dispose()
      this.scene.remove(sc.marker)
    }
    this.strandedCars.length = 0

    const strandedConfigs = [
      { x: 48 + 4.2, z: 96, color: 0x3b82f6, yaw: 0 },              // Blue sedan
      { x: -96 - 4.2, z: -48, color: 0xf59e0b, yaw: Math.PI },      // Amber SUV
      { x: 144 + 4.2, z: -144, color: 0x10b981, yaw: Math.PI / 2 }, // Emerald compact
      { x: -48 - 4.2, z: 192, color: 0x8b5cf6, yaw: -Math.PI / 2 }, // Purple sports
      { x: 0 + 4.2, z: 240, color: 0xec4899, yaw: 0 },              // Pink coupe
    ]

    for (const cfg of strandedConfigs) {
      const car = new Car(this.scene, { color: cfg.color, scale: 0.96 })
      car.setPosition(cfg.x, cfg.z, cfg.yaw)
      car.speed = 0
      car.hits = car.smokeThreshold

      const marker = new THREE.Group()
      marker.position.set(cfg.x, 3.2, cfg.z)

      const ringGeo = new THREE.TorusGeometry(0.72, 0.08, 8, 20)
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.rotation.x = Math.PI / 2
      marker.add(ring)

      const coneGeo = new THREE.ConeGeometry(0.35, 0.75, 8)
      const coneMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      const cone = new THREE.Mesh(coneGeo, coneMat)
      cone.rotation.x = Math.PI
      cone.position.y = -0.45
      marker.add(cone)

      this.scene.add(marker)

      this.strandedCars.push({
        car,
        marker,
        collected: false,
        x: cfg.x,
        z: cfg.z,
      })
    }
  }

  private getStationaryCarLocations(): { x: number; z: number; collected: boolean }[] {
    return this.strandedCars.map(sc => ({ x: sc.x, z: sc.z, collected: sc.collected }))
  }

  private updateHaulerMission(dt: number): void {
    // Animate 3D holographic beacon markers above uncollected stranded cars
    for (const sc of this.strandedCars) {
      if (sc.collected) continue
      sc.marker.rotation.y += 2.2 * dt
      sc.marker.position.y = 3.2 + Math.sin(this.elapsed * 4.0 + sc.x * 0.1) * 0.28
    }

    if (this.haulerMissionStage !== 'active') return

    // If player is driving the car hauler, check pickup proximity
    if (this.inVehicle && this.player.kind === 'car_hauler') {
      const playerPos = this.player.root.position
      for (const sc of this.strandedCars) {
        if (sc.collected) continue
        const dist = Math.hypot(playerPos.x - sc.x, playerPos.z - sc.z)
        if (dist <= 8.5) {
          sc.collected = true
          sc.car.root.visible = false
          sc.marker.visible = false
          this.haulerCollectedCount = Math.min(5, this.haulerCollectedCount + 1)
          this.player.setHaulerCollectedCount(this.haulerCollectedCount)

          this.sound.effect('mission')
          this.sparks.emit(sc.car.root.position)
          this.showToast(`🚗 CARRO RECOLHIDO! (${this.haulerCollectedCount}/5) · CARREGADO NA CEGONHA`)

          const justCompleted = this.missions.recordCarHaul(this.haulerCollectedCount)
          for (const m of justCompleted) this.completeMission(m)

          if (this.haulerCollectedCount >= 5) {
            this.haulerMissionStage = 'completed'
            this.cash += 4000
            localStorage.setItem(CASH_KEY, String(this.cash))
            this.sound.effect('mission')
            this.showToast('🎉 MISSÃO DA CEGONHA CONCLUÍDA! TODOS OS 5 CARROS FORAM RECOLHIDOS! +$4000')
            this.updateHud()
          }
          this.updateHaulerMissionUI()
          this.updateMissionCards()
          break
        }
      }
      this.updateHaulerMissionUI()
    }
  }

  private updateHaulerMissionUI(): void {
    if (!this.haulerMissionPanel) return

    if (this.haulerMissionStage === 'active') {
      this.haulerMissionPanel.classList.remove('hidden')
      this.haulerCollectedValEl.textContent = `${this.haulerCollectedCount} / 5`
      this.haulerCollectedFillEl.style.width = `${(this.haulerCollectedCount / 5) * 100}%`

      if (this.inVehicle && this.player.kind === 'car_hauler') {
        let nearestDist = Infinity
        const pos = this.player.root.position
        for (const sc of this.strandedCars) {
          if (sc.collected) continue
          const d = Math.hypot(pos.x - sc.x, pos.z - sc.z)
          if (d < nearestDist) nearestDist = d
        }
        if (nearestDist < Infinity) {
          this.haulerDistInfoEl.textContent = `PRÓXIMO CARRO: ${Math.round(nearestDist)} m`
          this.haulerInstructionEl.textContent = 'APROXIME-SE DO CARRO COM A RAMPA!'
          this.haulerInstructionEl.style.color = '#38bdf8'
        } else {
          this.haulerDistInfoEl.textContent = 'TODOS OS CARROS RECOLHIDOS!'
          this.haulerInstructionEl.textContent = 'PARABÉNS! MISSÃO CONCLUÍDA!'
          this.haulerInstructionEl.style.color = '#4ade80'
        }
      } else {
        this.haulerInstructionEl.textContent = '⚠ RETORNE AO CAMINHÃO CEGONHA!'
        this.haulerInstructionEl.style.color = '#ff4438'
      }
    } else if (this.haulerMissionStage === 'completed') {
      this.haulerMissionPanel.classList.remove('hidden')
      this.haulerCollectedValEl.textContent = '✓ 5 / 5 (CUMPRIDA!)'
      this.haulerCollectedFillEl.style.width = '100%'
      this.haulerDistInfoEl.textContent = 'RECOLHIMENTO COMPLETO'
      this.haulerInstructionEl.textContent = 'TODOS OS VEÍCULOS FORAM RESGATADOS! +$4000'
      this.haulerInstructionEl.style.color = '#4ade80'
    } else {
      this.haulerMissionPanel.classList.add('hidden')
    }
  }

  // ==========================================
  // 1. MISSÃO DE TÁXI // CORRIDA MALUCA (GTA VICE CITY / SAN ANDREAS)
  // ==========================================
  private initTaxiMission(): void {
    if (this.taxiPassengerMesh) {
      this.scene.remove(this.taxiPassengerMesh)
      this.taxiPassengerMesh = null
    }
    if (this.taxiWaypointBeacon) {
      this.scene.remove(this.taxiWaypointBeacon)
      this.taxiWaypointBeacon = null
    }
    this.taxiFareActive = false
    this.taxiPassengerOnboard = false
    this.taxiCurrentDestination = null
    this.spawnTaxiPassenger()
  }

  private spawnTaxiPassenger(): void {
    if (this.taxiPassengerMesh) {
      this.scene.remove(this.taxiPassengerMesh)
      this.taxiPassengerMesh = null
    }
    const charPos = this.inVehicle ? this.player.root.position : this.character.root.position
    const px = Math.round(charPos.x / 48) * 48 + (Math.random() < 0.5 ? 24 : -24)
    const pz = Math.round(charPos.z / 48) * 48 + (Math.random() * 40 - 20)
    this.taxiPassengerTargetPos.set(px, 0, pz)

    const group = new THREE.Group()
    group.position.set(px, 0, pz)

    const skin = new THREE.MeshStandardMaterial({ color: 0xf5d0b0 })
    const clothes = new THREE.MeshStandardMaterial({ color: 0x3b82f6 })
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), skin)
    head.position.y = 1.62
    group.add(head)

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.8, 8), clothes)
    body.position.y = 1.05
    group.add(body)

    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, wireframe: true })
    const beacon = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.06, 6, 16), beaconMat)
    beacon.position.y = 2.4
    beacon.rotation.x = Math.PI / 2
    group.add(beacon)

    this.scene.add(group)
    this.taxiPassengerMesh = group
  }

  private updateTaxiMission(dt: number): void {
    if (this.taxiPassengerMesh && !this.taxiPassengerOnboard) {
      this.taxiPassengerMesh.rotation.y += 2.0 * dt
      this.taxiPassengerMesh.children[2].position.y = 2.4 + Math.sin(this.elapsed * 4.0) * 0.25
    }

    if (this.taxiWaypointBeacon) {
      this.taxiWaypointBeacon.rotation.y += 1.5 * dt
    }

    if (!this.inVehicle || this.player.kind !== 'taxi') {
      if (this.taxiMissionPanel) this.taxiMissionPanel.classList.add('hidden')
      return
    }

    if (this.taxiMissionPanel) this.taxiMissionPanel.classList.remove('hidden')

    const playerPos = this.player.root.position

    if (!this.taxiPassengerOnboard) {
      if (this.taxiStageLabel) this.taxiStageLabel.textContent = 'PROCURANDO PASSAGEIRO'
      if (this.taxiDestLabel) this.taxiDestLabel.textContent = '📍 AGUARDANDO EMBARQUE'
      if (this.taxiInstruction) this.taxiInstruction.textContent = 'PARE JUNTO AO PASSAGEIRO NA CALÇADA!'

      if (this.taxiPassengerMesh) {
        const dist = playerPos.distanceTo(this.taxiPassengerTargetPos)
        if (this.taxiDistVal) this.taxiDistVal.textContent = `DISTÂNCIA: ${Math.round(dist)} m`
        if (dist <= 7.0 && Math.abs(this.player.speed) <= 3.0) {
          this.taxiPassengerOnboard = true
          this.taxiFareActive = true
          this.taxiFareTimer = 55.0
          this.taxiFareTip = 1000
          if (this.taxiPassengerMesh) {
            this.scene.remove(this.taxiPassengerMesh)
            this.taxiPassengerMesh = null
          }

          const landmarks = [
            { name: 'PRAÇA CENTRAL', x: 0, z: 0 },
            { name: 'AEROPORTO INTERNACIONAL', x: 168, z: -120 },
            { name: 'BANCO CENTRAL', x: 96, z: -96 },
            { name: 'HOSPITAL GERAL', x: -144, z: -96 },
            { name: 'MARINA SUL', x: 144, z: 144 },
            { name: 'DISTRITO FINANCEIRO', x: -96, z: 96 },
          ]
          const valid = landmarks.filter(l => Math.hypot(l.x - playerPos.x, l.z - playerPos.z) > 90)
          this.taxiCurrentDestination = valid[Math.floor(Math.random() * valid.length)] || landmarks[0]

          if (this.taxiWaypointBeacon) this.scene.remove(this.taxiWaypointBeacon)
          const beaconGeo = new THREE.CylinderGeometry(1.4, 1.4, 40, 16)
          const beaconMat = new THREE.MeshBasicMaterial({
            color: 0xfacc15,
            transparent: true,
            opacity: 0.4,
            side: THREE.DoubleSide,
          })
          this.taxiWaypointBeacon = new THREE.Mesh(beaconGeo, beaconMat)
          this.taxiWaypointBeacon.position.set(this.taxiCurrentDestination.x, 20, this.taxiCurrentDestination.z)
          this.scene.add(this.taxiWaypointBeacon)

          this.sound.effect('mission')
          this.showToast(`🚕 PASSAGEIRO EMBARCOU! DESTINO: ${this.taxiCurrentDestination.name}`)
        }
      } else {
        this.spawnTaxiPassenger()
      }
    } else {
      this.taxiFareTimer -= dt
      const speedKmh = Math.abs(this.player.speed) * 3.6
      if (speedKmh > 75) {
        this.taxiFareTip += 50 * dt
      }

      if (this.taxiStageLabel) this.taxiStageLabel.textContent = 'EM VIAGEM'
      if (this.taxiDestLabel && this.taxiCurrentDestination) {
        this.taxiDestLabel.textContent = `📍 ${this.taxiCurrentDestination.name}`
      }
      if (this.taxiTimerVal) this.taxiTimerVal.textContent = `${Math.max(0, this.taxiFareTimer).toFixed(1)}s`
      if (this.taxiTimerFill) this.taxiTimerFill.style.width = `${Math.min(100, (this.taxiFareTimer / 55.0) * 100)}%`
      if (this.taxiTipVal) this.taxiTipVal.textContent = `💰 GORJETA: $ ${Math.round(this.taxiFareTip * this.tokenMultiplier)}`
      if (this.taxiInstruction) this.taxiInstruction.textContent = 'ACELERE E FAÇA MANOBRAS RADICAIS!'

      if (this.taxiCurrentDestination) {
        const dist = Math.hypot(playerPos.x - this.taxiCurrentDestination.x, playerPos.z - this.taxiCurrentDestination.z)
        if (this.taxiDistVal) this.taxiDistVal.textContent = `DISTÂNCIA: ${Math.round(dist)} m`

        if (dist <= 9.0 && Math.abs(this.player.speed) <= 4.5) {
          const baseFare = 600
          const tip = Math.round(this.taxiFareTip)
          const totalEarned = Math.round((baseFare + tip) * this.tokenMultiplier)
          this.cash += totalEarned
          localStorage.setItem(CASH_KEY, String(this.cash))
          this.taxiFaresCompleted++

          if (this.taxiWaypointBeacon) {
            this.scene.remove(this.taxiWaypointBeacon)
            this.taxiWaypointBeacon = null
          }

          this.sound.effect('upgrade')
          this.showToast(`🚕 CORRIDA CONCLUÍDA! +$${totalEarned} ($600 TARIFA + $${tip} GORJETA)`)

          const justCompleted = this.missions.recordTaxiFare(1)
          for (const m of justCompleted) this.completeMission(m)

          if (this.taxiFaresCompleted >= 3 && !this.hasFastestCabbieTitle) {
            this.hasFastestCabbieTitle = true
            this.tokenMultiplier = 2.0
            this.showToast('🏆 TÍTULO DESBLOQUEADO: "TAXISTA MAIS RÁPIDO DA CIDADE"! FICHAS 2X!')
          }

          this.taxiPassengerOnboard = false
          this.taxiFareActive = false
          this.taxiCurrentDestination = null
          this.updateHud()
          this.updateMissionCards()
          setTimeout(() => this.spawnTaxiPassenger(), 3000)
        }
      }

      if (this.taxiFareTimer <= 0) {
        this.showToast('❌ TEMPO ESGOTADO! O PASSAGEIRO CANCELOU A CORRIDA.')
        if (this.taxiWaypointBeacon) {
          this.scene.remove(this.taxiWaypointBeacon)
          this.taxiWaypointBeacon = null
        }
        this.taxiPassengerOnboard = false
        this.taxiFareActive = false
        this.taxiCurrentDestination = null
        setTimeout(() => this.spawnTaxiPassenger(), 3000)
      }
    }
  }

  private updateTaxiMissionUI(): void {
    if (!this.taxiMissionPanel) return
    if (this.inVehicle && this.player.kind === 'taxi') {
      this.taxiMissionPanel.classList.remove('hidden')
    } else {
      this.taxiMissionPanel.classList.add('hidden')
    }
  }

  // ==========================================
  // 2. MISSÃO CARRO-BOMBA (GTA III - SPEED)
  // ==========================================
  private updateBombMission(dt: number): void {
    if (!this.inVehicle || this.player.kind !== 'bomb_car') {
      if (this.bombMissionPanel) this.bombMissionPanel.classList.add('hidden')
      return
    }

    if (this.bombMissionCompleted) {
      if (this.bombMissionPanel) this.bombMissionPanel.classList.add('hidden')
      return
    }

    if (this.bombMissionPanel) this.bombMissionPanel.classList.remove('hidden')

    const speedKmh = Math.abs(this.player.speed) * 3.6
    if (this.bombSpeedVal) {
      this.bombSpeedVal.textContent = `${Math.round(speedKmh)} KM/H`
      this.bombSpeedVal.classList.toggle('danger', speedKmh < 75)
    }
    if (this.bombSpeedFill) {
      const fillPercent = Math.min(100, (speedKmh / 140) * 100)
      this.bombSpeedFill.style.width = `${fillPercent}%`
    }

    if (this.bombMissionActive) {
      if (speedKmh >= 75) {
        this.bombMissionSurvived += dt
        this.bombGraceTimer = 3.0
        if (this.bombWarningBox) this.bombWarningBox.classList.add('hidden')
      } else {
        this.bombGraceTimer -= dt
        if (this.bombWarningBox) {
          this.bombWarningBox.classList.remove('hidden')
          if (this.bombGraceVal) this.bombGraceVal.textContent = `${Math.max(0, this.bombGraceTimer).toFixed(1)}s`
        }

        if (this.bombGraceTimer <= 0) {
          this.sparks.emitExplosion(this.player.root.position)
          this.sound.effect('explosion')
          this.player.explode()
          this.bombMissionActive = false
          this.showToast('💥 BOOM! A VELOCIDADE CAIU ABAIXO DE 75 KM/H POR MAIS DE 3s!')
          this.endRun('explosion')
          return
        }
      }

      if (this.bombCountdownVal) {
        const remaining = Math.max(0, 45.0 - this.bombMissionSurvived)
        this.bombCountdownVal.textContent = `${remaining.toFixed(1)}s`
      }

      if (this.bombMissionSurvived >= 45.0) {
        this.bombMissionCompleted = true
        this.bombMissionActive = false
        this.hasExclusiveSpeedPaint = true
        localStorage.setItem('smash_speed_paint', 'true')
        this.cash += 5000
        localStorage.setItem(CASH_KEY, String(this.cash))
        this.sound.effect('upgrade')
        this.showToast('💣 BOMBA DESARMADA COM SUCESSO! +$5.000 & PINTURA SPEEDSTER DESBLOQUEADA!')
        const justCompleted = this.missions.recordSpeedBomb(45)
        for (const m of justCompleted) this.completeMission(m)
        this.updateHud()
        this.updateMissionCards()
        this.updateBombMissionUI()
      }
    }
  }

  private updateBombMissionUI(): void {
    if (!this.bombMissionPanel) return
    if (this.inVehicle && this.player.kind === 'bomb_car' && !this.bombMissionCompleted) {
      this.bombMissionPanel.classList.remove('hidden')
    } else {
      this.bombMissionPanel.classList.add('hidden')
    }
  }

  // ==========================================
  // 3. MODO FÚRIA / RAMPAGE (GTA 2 / GTA VICE CITY)
  // ==========================================
  private initRampageSkull(): void {
    if (this.rampageSkull) {
      this.scene.remove(this.rampageSkull)
    }
    const group = new THREE.Group()
    group.position.set(48, 1.6, -48)

    const skullMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 2.5,
      roughness: 0.3,
    })
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 10), skullMat)
    cranium.scale.set(1, 1.1, 0.9)
    group.add(cranium)

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.32, 0.42), skullMat)
    jaw.position.set(0, -0.42, 0.1)
    group.add(jaw)

    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x000000 })
    for (const ex of [-0.22, 0.22]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), eyeMat)
      eye.position.set(ex, 0.04, 0.45)
      group.add(eye)
    }

    const haloMat = new THREE.MeshBasicMaterial({ color: 0xff0000, wireframe: true })
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.05, 8, 24), haloMat)
    halo.rotation.x = Math.PI / 2
    group.add(halo)

    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      transparent: true,
      opacity: 0.35,
    })
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.85, 28, 12), beaconMat)
    beacon.position.set(0, 14, 0)
    group.add(beacon)

    this.scene.add(group)
    this.rampageSkull = group
  }

  private triggerRampage(): void {
    if (this.rampageActive) return
    this.rampageActive = true
    this.rampageTimer = 60.0
    this.rampagePoliceDestroyed = 0
    if (this.rampageSkull) this.rampageSkull.visible = false
    this.wanted.setLevel(4)
    this.sound.effect('upgrade')
    this.showToast('💀 MODO FÚRIA ATIVADO! DESTRUA 15 VIATURAS POLICIAIS EM 60s!')
    this.updateRampageMissionUI()
  }

  private updateRampageMission(dt: number): void {
    if (this.rampageSkull && !this.rampageActive && !this.rampageCompleted) {
      this.rampageSkull.rotation.y += 2.0 * dt
      this.rampageSkull.position.y = 1.6 + Math.sin(this.elapsed * 3.5) * 0.25

      const actorPos = this.inVehicle ? this.player.root.position : this.character.root.position
      const dist = actorPos.distanceTo(this.rampageSkull.position)
      if (dist <= 3.8) {
        this.triggerRampage()
      }
    }

    if (!this.rampageActive) {
      if (this.rampageMissionPanel) this.rampageMissionPanel.classList.add('hidden')
      return
    }

    if (this.rampageMissionPanel) this.rampageMissionPanel.classList.remove('hidden')

    this.rampageTimer -= dt
    if (this.rampageTimerVal) this.rampageTimerVal.textContent = `${Math.ceil(this.rampageTimer)}s`
    if (this.rampageCountVal) this.rampageCountVal.textContent = `${this.rampagePoliceDestroyed} / 15`
    if (this.rampageFill) this.rampageFill.style.width = `${Math.min(100, (this.rampagePoliceDestroyed / 15) * 100)}%`

    if (this.rampageTimer <= 0) {
      this.rampageActive = false
      this.showToast('❌ MODO FÚRIA FALHOU // TEMPO ESGOTADO (60s)')
      if (this.rampageSkull) this.rampageSkull.visible = true
      this.updateRampageMissionUI()
    }
  }

  private updateRampageMissionUI(): void {
    if (!this.rampageMissionPanel) return
    if (this.rampageActive) {
      this.rampageMissionPanel.classList.remove('hidden')
    } else {
      this.rampageMissionPanel.classList.add('hidden')
    }
  }

  // ==========================================
  // 3.7. ARENA ZUMBI & MONSTROS (ROGUELITE)
  // ==========================================
  private initZombieArena(): void {
    this.zombieArena.onLevelUp = (cards: UpgradeCard[], level: number) => {
      if (!this.zombieCardsModal || !this.zombieCardsRow) return
      if (this.zombieCardLevelNum) {
        this.zombieCardLevelNum.textContent = `NÍVEL ${level}`
      }
      this.zombieCardsRow.innerHTML = ''
      for (const card of cards) {
        const item = document.createElement('div')
        item.className = 'zombie-card-item'
        item.innerHTML = `
          <div class="zombie-card-tag">${card.tag}</div>
          <div class="zombie-card-icon">${card.icon}</div>
          <div class="zombie-card-title">${card.title}</div>
          <div class="zombie-card-desc">${card.description}</div>
          <div class="zombie-card-btn">ESCOLHER</div>
        `
        item.addEventListener('click', () => {
          this.zombieArena.applyUpgrade(card.id, this.character)
          this.zombieCardsModal?.classList.add('hidden')
          this.sound.effect('upgrade')
          this.showToast(`⚡ UPGRADE ESCOLHIDO: ${card.title}!`)
        })
        this.zombieCardsRow.appendChild(item)
      }
      this.sound.effect('upgrade')
      this.zombieCardsModal.classList.remove('hidden')
    }

    this.zombieArena.onWaveChanged = (wave: number, totalWaves?: number) => {
      const tot = totalWaves ?? 5
      if (this.zombieWaveLabel) this.zombieWaveLabel.textContent = `ONDA ${wave}/${tot}`
    }

    this.zombieArena.onLivesChanged = (lives: number, maxLives: number) => {
      if (this.zombieHeartsContainer) {
        this.zombieHeartsContainer.textContent = '❤️'.repeat(lives) + '🖤'.repeat(Math.max(0, maxLives - lives))
      }
      if (this.zombieHpVal) {
        this.zombieHpVal.textContent = `${lives} / ${maxLives} VIDAS`
      }
    }

    this.zombieArena.onHpChanged = (hp: number, maxHp: number) => {
      const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100))
      if (this.zombieHpFill) this.zombieHpFill.style.width = `${pct}%`
    }

    this.zombieArena.onXpChanged = (xp: number, needed: number, _level: number) => {
      const pct = Math.max(0, Math.min(100, (xp / needed) * 100))
      if (this.zombieXpFill) this.zombieXpFill.style.width = `${pct}%`
      if (this.zombieXpVal) this.zombieXpVal.textContent = `${xp} / ${needed} XP`
    }

    this.zombieArena.onWeaponChanged = (weaponName: string, icon: string) => {
      if (this.zombieWeaponLabel) this.zombieWeaponLabel.textContent = `${icon} ${weaponName}`
    }

    this.zombieArena.onKillsChanged = (kills: number) => {
      if (this.zombieKillsLabel) this.zombieKillsLabel.textContent = `${kills} ELIMINAÇÕES`
    }

    this.zombieArena.onGameOver = (survivedWaves: number, kills: number) => {
      this.pursuit.setRallyMissionActive(false)
      this.zombieMissionPanel?.classList.add('hidden')
      this.zombieCardsModal?.classList.add('hidden')
      const rewardCash = kills * 50 + survivedWaves * 500
      const rewardXpPoints = kills * 5 + survivedWaves * 25
      this.cash += rewardCash
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.rewardXp(rewardXpPoints)
      this.updateHud()
      this.sound.effect('crash')

      if (this.zombieResultBanner && this.zombieResultTitle && this.zombieResultSubtitle) {
        this.zombieResultBanner.classList.remove('hidden')
        this.zombieResultBanner.style.borderColor = '#ef4444'
        this.zombieResultTitle.textContent = '❌ DERROTA! MISSÃO FRACASSADA!'
        this.zombieResultTitle.style.color = '#ef4444'
        this.zombieResultSubtitle.textContent = `Você sofreu 3 colisões com os monstros! Sobreviveu até a Onda ${survivedWaves} com ${kills} abates. +$${rewardCash} (+${rewardXpPoints} XP)`
      }

      this.showToast(`💀 MISSÃO FRACASSADA! 3 COLISÕES SOFRIDAS! SOBREVIVEU A ${survivedWaves} ONDAS!`)
    }

    this.zombieArena.onVictory = (_kills: number, waves: number) => {
      this.pursuit.setRallyMissionActive(false)
      this.zombieMissionPanel?.classList.add('hidden')
      this.zombieCardsModal?.classList.add('hidden')
      const isHard = waves >= 10
      const rewardCash = isHard ? 20000 : 8000
      const rewardPoints = isHard ? 40000 : 15000
      const rewardXp = isHard ? 600 : 250
      this.cash += rewardCash
      this.distance += rewardPoints
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.rewardXp(rewardXp)
      this.missions.recordZombieArenaVictory()
      this.updateHud()
      this.updateMissionCards()
      this.sound.effect('upgrade')

      if (this.zombieResultBanner && this.zombieResultTitle && this.zombieResultSubtitle) {
        this.zombieResultBanner.classList.remove('hidden')
        this.zombieResultBanner.style.borderColor = '#22c55e'
        this.zombieResultTitle.textContent = isHard
          ? '🔥 VITÓRIA LENDÁRIA! MODO DIFÍCIL CONCLUÍDO!'
          : '🏆 VITÓRIA! MODO FÁCIL CONCLUÍDO!'
        this.zombieResultTitle.style.color = '#22c55e'
        this.zombieResultSubtitle.textContent = isHard
          ? `Incrível! Você sobreviveu a todas as 10 ondas, zumbis cuspidores de fogo e chuva de meteoros! +$20.000 +40.000 PTS (+600 XP)`
          : `Você completou todas as ${waves} ondas e derrotou os monstros gigantes! +$8.000 +15.000 PTS (+250 XP)`
      }

      this.showToast(isHard ? '🔥 VITÓRIA ÉPICA NO MODO DIFÍCIL (10 ONDAS)! +$20.000!' : '🏆 ARENA CONCLUÍDA! +$8.000!')
    }

    this.zombieArena.onToast = (msg: string) => {
      this.showToast(msg)
    }

    this.zombieStartBtn?.addEventListener('click', () => {
      this.startZombieArenaMission('easy')
    })
    this.zombieStartEasyBtn?.addEventListener('click', () => {
      this.startZombieArenaMission('easy')
    })
    this.zombieStartHardBtn?.addEventListener('click', () => {
      this.startZombieArenaMission('hard')
    })

    this.zombieExitBtn?.addEventListener('click', () => {
      this.stopZombieArenaMission()
    })

    this.zombieReplayBtn?.addEventListener('click', () => {
      this.zombieResultBanner?.classList.add('hidden')
      this.startZombieArenaMission('easy')
    })
    this.zombieReplayHardBtn?.addEventListener('click', () => {
      this.zombieResultBanner?.classList.add('hidden')
      this.startZombieArenaMission('hard')
    })

    this.zombieResultExitBtn?.addEventListener('click', () => {
      this.zombieResultBanner?.classList.add('hidden')
      this.stopZombieArenaMission()
    })
  }

  private startZombieArenaMission(difficulty: 'easy' | 'hard' = 'easy'): void {
    if (this.zombieArena.active) return
    const arenaInfo = this.city.getZombieArenaInfo()

    if (this.inVehicle) {
      this.player.setRiderVisible(false)
      this.player.speed = 0
      this.inVehicle = false
      this.inPlane = false
      this.character.root.visible = true
    } else if (this.inPlane) {
      this.inPlane = false
      this.inVehicle = false
      this.character.root.visible = true
    }

    this.character.setPosition(arenaInfo.entranceX, arenaInfo.entranceZ - 2.5, 0)
    this.character.root.visible = true
    this.characterCameraYaw = 0
    this.cameraMode = 'chase'
    this.updateVehicleButton()
    this.updateCameraButton()

    this.pursuit.removeAll()
    this.pursuit.setRallyMissionActive(true)
    this.wanted.setLevel(1)
    this.zombieResultBanner?.classList.add('hidden')
    this.zombieArena.setGraphicsMode(this.graphicsMode)
    this.zombieArena.startMission(arenaInfo.x, arenaInfo.z, this.character, difficulty)
    this.zombieMissionPanel?.classList.remove('hidden')
    this.zombieArenaPrompt?.classList.add('hidden')
    this.sound.effect('mission')
    const diffLabel = difficulty === 'hard' ? '🔥 MODO DIFÍCIL (10 ONDAS)!' : '🟢 MODO FÁCIL (5 ONDAS)!'
    this.showToast(`☣️ ARENA DE SOBREVIVÊNCIA INICIADA: ${diffLabel}`)
  }

  private stopZombieArenaMission(): void {
    if (!this.zombieArena.active) return
    this.pursuit.setRallyMissionActive(false)
    this.zombieArena.stopMission(this.character)
    this.zombieResultBanner?.classList.add('hidden')
    this.zombieMissionPanel?.classList.add('hidden')
    this.zombieCardsModal?.classList.add('hidden')
    this.updateVehicleButton()
    this.showToast('MISSÃO ZUMBI ENCERRADA')
  }

  // ==========================================
  // 3.8. CORRIDA CONTRA O TEMPO (3 ETAPAS PELAS RUAS)
  // ==========================================
  private initTimeTrial(): void {
    this.timeTrial.onStageChanged = (stage, total, _time) => {
      if (this.timeTrialStageLabel) {
        const stageWord = this.getLangText('ETAPA', 'STAGE', 'ЭТАП', '阶段')
        this.timeTrialStageLabel.textContent = `${stageWord} ${stage}/${total}`
      }
    }
    this.timeTrial.onTimeTick = (remaining, max) => {
      if (this.timeTrialTimerVal) {
        this.timeTrialTimerVal.textContent = `${remaining.toFixed(1)}s`
        this.timeTrialTimerVal.classList.toggle('critical', remaining <= 10)
      }
      if (this.timeTrialFill) {
        const pct = Math.max(0, Math.min(100, (remaining / max) * 100))
        this.timeTrialFill.style.width = `${pct}%`
      }
    }
    this.timeTrial.onTurnHint = (hint) => {
      if (!this.timeTrialTurnBox || !this.timeTrialTurnArrow || !this.timeTrialTurnText || !this.timeTrialTurnDist) return
      if (!hint.active) {
        this.timeTrialTurnBox.classList.add('hidden')
        this.timeTrialTurnBox.classList.remove('at-intersection')
        return
      }
      this.timeTrialTurnBox.classList.remove('hidden')
      this.timeTrialTurnBox.classList.toggle('at-intersection', hint.atIntersection)

      let arrowChar = '⬆️'
      let dirLabel = this.getLangText('SIGA EM FRENTE', 'GO STRAIGHT', 'ЕДЬТЕ ПРЯМО', '直行')
      if (hint.direction === 'left') {
        arrowChar = '⬅️'
        dirLabel = this.getLangText('DOBRE À ESQUERDA', 'TURN LEFT', 'ПОВЕРНИТЕ НАЛЕВО', '向左转弯')
      } else if (hint.direction === 'right') {
        arrowChar = '➡️'
        dirLabel = this.getLangText('DOBRE À DIREITA', 'TURN RIGHT', 'ПОВЕРНИТЕ НАПРАВО', '向右转弯')
      } else if (hint.direction === 'uturn') {
        arrowChar = '↩️'
        dirLabel = this.getLangText('FAÇA O RETORNO', 'MAKE A U-TURN', 'РАЗВЕРНИТЕСЬ', '请掉头')
      }
      this.timeTrialTurnArrow.textContent = arrowChar
      this.timeTrialTurnText.textContent = dirLabel
      this.timeTrialTurnDist.textContent = hint.atIntersection
        ? this.getLangText(`NO CRUZAMENTO (${hint.distance}m)`, `AT INTERSECTION (${hint.distance}m)`, `НА ПЕРЕКРЁСТКЕ (${hint.distance}m)`, `路口转弯 (${hint.distance}m)`)
        : this.getLangText(`PRÓXIMA CURVA EM ${hint.distance}m`, `NEXT TURN IN ${hint.distance}m`, `ПОВОРОТ ЧЕРЕЗ ${hint.distance}м`, `前方 ${hint.distance}m 转弯`)
    }
    this.timeTrial.onCheckpointPassed = (stage) => {
      this.showToast(`⚡ ETAPA ${stage} CONCLUÍDA! CRONÔMETRO REINICIADO!`)
    }
    this.timeTrial.onVictory = (cash, points, xp, finalTime) => {
      this.cash += cash
      this.distance += points
      localStorage.setItem(CASH_KEY, String(this.cash))
      this.rewardXp(xp)
      this.missions.recordTimeTrialVictory()
      this.updateHud()
      this.updateMissionCards()
      if (this.timeTrialResultBanner && this.timeTrialResultTitle && this.timeTrialResultSubtitle) {
        this.timeTrialResultBanner.classList.remove('hidden')
        this.timeTrialResultTitle.textContent = '🏆 VITÓRIA! CORRIDA CONTRA O TEMPO CONCLUÍDA!'
        this.timeTrialResultSubtitle.textContent = `Você completou as 3 etapas em ${finalTime.toFixed(1)}s! +$${cash.toLocaleString('pt-BR')} +${points.toLocaleString('pt-BR')} PTS (+${xp} XP)`
      }
      this.timeTrialPanel?.classList.add('hidden')
    }
    this.timeTrial.onGameOver = (_reason) => {
      if (this.timeTrialResultBanner && this.timeTrialResultTitle && this.timeTrialResultSubtitle) {
        this.timeTrialResultBanner.classList.remove('hidden')
        this.timeTrialResultTitle.textContent = '💀 TEMPO ESGOTADO! MISSÃO FRACASSADA!'
        this.timeTrialResultSubtitle.textContent = 'O cronômetro chegou a zero antes de você cruzar o arco final!'
      }
      this.timeTrialPanel?.classList.add('hidden')
    }
    this.timeTrial.onToast = (msg) => {
      this.showToast(msg)
    }

    this.timeTrialCloseBannerBtn?.addEventListener('click', () => {
      this.timeTrialResultBanner?.classList.add('hidden')
      this.timeTrial.setIdleState()
      this.timeTrialPanel?.classList.add('hidden')
    })
  }

  private rewardXp(amount: number): void {
    const res = usersDB.addXp(amount)
    if (res.leveledUp) {
      this.sound.effect('upgrade')
      this.showToast(`⭐ SUBIU DE NÍVEL! NÍVEL ${res.newLevel} ALCANÇADO (+R$ ${res.bonusCash.toLocaleString('pt-BR')})!`)
      this.cash = usersDB.getCurrentUser().cash
    }
    this.updateHud()
  }

  private onUserDataUpdated(user: UserProfile): void {
    this.currentAuthUser = user
    this.cash = user.cash
    this.bestScore = user.highScore
    this.updateHud()
    this.updateProfileModalUI()
  }

  private updateProfileModalUI(): void {
    const user = usersDB.getCurrentUser()

    // Title kicker & modal title
    const authModalKicker = document.querySelector<HTMLElement>('#auth-modal-kicker')
    if (authModalKicker) {
      authModalKicker.innerHTML = this.getLangText(
        '<span></span> CONEXÃO DE JOGADOR & NUVEM',
        '<span></span> PLAYER CONNECTION & CLOUD',
        '<span></span> ПОДКЛЮЧЕНИЕ И ОБЛАКО',
        '<span></span> 玩家连接与云端'
      )
    }

    const authModalTitle = document.querySelector<HTMLElement>('#auth-modal-title')
    if (authModalTitle) {
      authModalTitle.textContent = this.getLangText('PERFIL DO PILOTO', 'PILOT PROFILE', 'ПРОФИЛЬ ПИЛОТА', '车手档案')
    }

    // Stat labels
    const statLevelLabel = document.querySelector<HTMLElement>('#profile-stat-level-label')
    if (statLevelLabel) statLevelLabel.textContent = this.getLangText('NÍVEL ATUAL', 'CURRENT LEVEL', 'ТЕКУЩИЙ УРОВЕНЬ', '当前等级')

    const statXpLabel = document.querySelector<HTMLElement>('#profile-stat-xp-label')
    if (statXpLabel) statXpLabel.textContent = this.getLangText('XP TOTAL', 'TOTAL XP', 'ВСЕГО ОПЫТА', '总经验值')

    const statCashLabel = document.querySelector<HTMLElement>('#profile-stat-cash-label')
    if (statCashLabel) statCashLabel.textContent = this.getLangText('SALDO EM NUVEM', 'CLOUD BALANCE', 'ОБЛАЧНЫЙ БАЛАНС', '云端余额')

    const statRecordLabel = document.querySelector<HTMLElement>('#profile-stat-record-label')
    if (statRecordLabel) statRecordLabel.textContent = this.getLangText('RECORDE DISTÂNCIA', 'DISTANCE RECORD', 'РЕКОРД ДИСТАНЦИИ', '最高距离记录')

    if (this.profileUserName) {
      this.profileUserName.textContent = user.isGuest
        ? this.getLangText('ANÔNIMO', 'ANONYMOUS', 'АНОНИМ', '访客')
        : user.displayName
    }

    if (this.profileSyncBadge) {
      if (user.isGuest) {
        this.profileSyncBadge.className = 'sync-badge sync-badge-guest'
        this.profileSyncBadge.textContent = this.getLangText(
          '⚪ Anônimo (Sem Nuvem)',
          '⚪ Anonymous (No Cloud)',
          '⚪ Аноним (Без облака)',
          '⚪ 匿名访客 (未同步)'
        )
      } else if (user.pendingSync) {
        this.profileSyncBadge.className = 'sync-badge sync-badge-offline'
        this.profileSyncBadge.textContent = this.getLangText(
          '🟡 Salvo Offline (users.ts)',
          '🟡 Saved Offline (users.ts)',
          '🟡 Сохранено локально (users.ts)',
          '🟡 离线保存 (users.ts)'
        )
      } else {
        this.profileSyncBadge.className = 'sync-badge sync-badge-online'
        this.profileSyncBadge.textContent = this.getLangText(
          '🟢 Nuvem Sincronizada (Firestore)',
          '🟢 Cloud Synced (Firestore)',
          '🟢 Синхронизировано (Firestore)',
          '🟢 云端已同步 (Firestore)'
        )
      }
    }

    if (this.profileLevelVal) {
      this.profileLevelVal.textContent = this.getLangText(
        `Nível ${user.level}`,
        `Level ${user.level}`,
        `Уровень ${user.level}`,
        `等级 ${user.level}`
      )
    }

    if (this.profileXpVal) {
      const req = getXpRequiredForLevel(user.level)
      const totalLabel = this.getLangText('Total', 'Total', 'Всего', '总计')
      this.profileXpVal.textContent = `${user.xp} / ${req} XP (${totalLabel}: ${user.totalXp.toLocaleString()})`
    }

    if (this.profileCashVal) {
      this.profileCashVal.textContent = `$ ${user.cash.toLocaleString()}`
    }

    if (this.profileHighscoreVal) {
      this.profileHighscoreVal.textContent = `${user.highScore.toLocaleString()} m`
    }

    if (this.guestWarningBanner) {
      this.guestWarningBanner.classList.toggle('hidden', !user.isGuest)
      this.guestWarningBanner.innerHTML = this.getLangText(
        '⚠️ <b>Modo Anônimo:</b> Seus níveis, XP, dinheiro e missões só são salvos na nuvem quando você se autenticar com o <b>Google</b> ou <b>Play Games</b>. Conecte-se abaixo para salvar e sincronizar seu progresso entre dispositivos!',
        '⚠️ <b>Guest Mode:</b> Your levels, XP, cash, and missions are only saved to the cloud when you authenticate with <b>Google</b> or <b>Play Games</b>. Sign in below to save and sync your progress across devices!',
        '⚠️ <b>Анонимный режим:</b> Ваши уровни, опыт, деньги и миссии сохраняются в облаке только при входе через <b>Google</b> или <b>Play Games</b>. Войдите ниже, чтобы сохранить и синхронизировать прогресс между устройствами!',
        '⚠️ <b>访客模式：</b> 只有通过 <b>Google</b> 或 <b>Play Games</b> 登录后，您的等级、经验、金币和任务才会保存到云端。请在下方登录以跨设备同步您的进度！'
      )
    }

    const googleBtnLabel = document.querySelector<HTMLElement>('#google-sign-in-label')
    if (googleBtnLabel) {
      googleBtnLabel.textContent = this.getLangText(
        'Entrar com Google',
        'Sign in with Google',
        'Войти через Google',
        '使用 Google 登录'
      )
    }

    const playGamesBtnLabel = document.querySelector<HTMLElement>('#playgames-sign-in-label')
    if (playGamesBtnLabel) {
      playGamesBtnLabel.textContent = this.getLangText(
        'Login com Google Play Games',
        'Sign in with Google Play Games',
        'Войти через Google Play Games',
        '使用 Google Play Games 登录'
      )
    }

    if (this.authButtonsList) {
      this.authButtonsList.classList.toggle('hidden', !user.isGuest)
    }

    if (this.signOutBtn) {
      this.signOutBtn.classList.toggle('hidden', user.isGuest)
      this.signOutBtn.textContent = this.getLangText(
        '🚪 DESCONECTAR DA CONTA',
        '🚪 SIGN OUT OF ACCOUNT',
        '🚪 ВЫЙТИ ИЗ АККАУНТА',
        '🚪 退出登录'
      )
    }

    if (this.syncNowBtn) {
      this.syncNowBtn.classList.toggle('hidden', user.isGuest)
      this.syncNowBtn.textContent = this.getLangText(
        '🔄 SINCRONIZAR COM FIRESTORE AGORA',
        '🔄 SYNC WITH FIRESTORE NOW',
        '🔄 СИНХРОНИЗИРОВАТЬ С FIRESTORE',
        '🔄 立即与 FIRESTORE 同步'
      )
    }

    if (this.closeAuthModalBtn) {
      this.closeAuthModalBtn.textContent = this.getLangText(
        'FECHAR PAINEL',
        'CLOSE PANEL',
        'ЗАКРЫТЬ ПАНЕЛЬ',
        '关闭面板'
      )
    }

    if (this.authStatusMsg) {
      if (user.isGuest) {
        this.authStatusMsg.textContent = this.getLangText(
          'Modo Anônimo ativo: dados locais não sincronizados entre dispositivos.',
          'Guest Mode active: local data is not synced across devices.',
          'Анонимный режим: локальные данные не синхронизируются между устройствами.',
          '访客模式激活中：本地数据不会在不同设备间同步。'
        )
      } else if (user.pendingSync) {
        this.authStatusMsg.textContent = this.getLangText(
          'Alterações salvas no banco local users.ts. Sincronização automática com Firestore assim que a internet estiver disponível.',
          'Changes saved in local database users.ts. Automatic sync with Firestore as soon as internet is available.',
          'Изменения сохранены в локальной БД users.ts. Автоматическая синхронизация с Firestore при подключении к сети.',
          '更改已保存在本地数据库 users.ts 中。连接网络后将自动同步至 Firestore。'
        )
      } else {
        this.authStatusMsg.textContent = this.getLangText(
          `Conectado como ${user.displayName} via ${user.provider.toUpperCase()}. Firestore ativo.`,
          `Connected as ${user.displayName} via ${user.provider.toUpperCase()}. Firestore active.`,
          `Подключено как ${user.displayName} через ${user.provider.toUpperCase()}. Firestore активен.`,
          `已通过 ${user.provider.toUpperCase()} 登录为 ${user.displayName}。Firestore 正常运行。`
        )
      }
    }
  }

  private async handleSignIn(provider: 'Google' | 'Google Play Games'): Promise<void> {
    if (this.authStatusMsg) {
      this.authStatusMsg.textContent = this.getLangText(
        `Autenticando com ${provider}...`,
        `Authenticating with ${provider}...`,
        `Аутентификация через ${provider}...`,
        `正在通过 ${provider} 验证...`
      )
    }
    try {
      if (provider === 'Google') {
        await usersDB.signInWithGoogle()
      } else {
        await usersDB.signInWithPlayGames()
      }
      this.sound.effect('upgrade')
      this.showToast(this.getLangText(
        `CONECTADO VIA ${provider.toUpperCase()} // DADOS SINCRONIZADOS NO FIRESTORE!`,
        `CONNECTED VIA ${provider.toUpperCase()} // DATA SYNCED TO FIRESTORE!`,
        `ПОДКЛЮЧЕНО ЧЕРЕЗ ${provider.toUpperCase()} // ДАННЫЕ СИНХРОНИЗИРОВАНЫ В FIRESTORE!`,
        `已通过 ${provider.toUpperCase()} 登录 // 数据已同步至 FIRESTORE！`
      ))
      this.updateProfileModalUI()
      this.updateHud()
      setTimeout(() => {
        this.authModal?.classList.add('hidden')
      }, 1000)
    } catch (err) {
      console.error('Sign in error:', err)
      this.showToast(this.getLangText(
        `ERRO AO CONECTAR COM ${provider.toUpperCase()}`,
        `ERROR CONNECTING WITH ${provider.toUpperCase()}`,
        `ОШИБКА ПОДКЛЮЧЕНИЯ ЧЕРЕЗ ${provider.toUpperCase()}`,
        `连接 ${provider.toUpperCase()} 失败`
      ))
    }
  }

  private async handleSignOut(): Promise<void> {
    await usersDB.signOut()
    this.sound.effect('wanted')
    this.showToast(this.getLangText(
      'DESCONECTADO // JOGANDO COMO ANÔNIMO',
      'DISCONNECTED // PLAYING AS GUEST',
      'ОТКЛЮЧЕНО // ИГРА В АНОНИМНОМ РЕЖИМЕ',
      '已退出登录 // 当前为访客模式'
    ))
    this.updateProfileModalUI()
    this.updateHud()
  }

  private async handleManualSync(): Promise<void> {
    if (this.authStatusMsg) {
      this.authStatusMsg.textContent = this.getLangText(
        'Sincronizando com Firebase Firestore...',
        'Syncing with Firebase Firestore...',
        'Синхронизация с Firebase Firestore...',
        '正在与 Firebase Firestore 同步...'
      )
    }
    const success = await usersDB.syncPendingChanges()
    if (success) {
      this.sound.effect('upgrade')
      this.showToast(this.getLangText(
        '✅ DADOS SINCRONIZADOS COM SUCESSO NO FIRESTORE!',
        '✅ DATA SUCCESSFULLY SYNCED TO FIRESTORE!',
        '✅ ДАННЫЕ УСПЕШНО СИНХРОНИЗИРОВАНЫ В FIRESTORE!',
        '✅ 数据已成功同步至 FIRESTORE！'
      ))
    } else {
      this.showToast(this.getLangText(
        '⚠️ OFFLINE: DADOS PROTEGIDOS NO BANCO USERS.TS',
        '⚠️ OFFLINE: DATA PROTECTED IN LOCAL USERS.TS',
        '⚠️ ОФЛАЙН: ДАННЫЕ СОХРАНЕНЫ В ЛОКАЛЬНОЙ БД USERS.TS',
        '⚠️ 离线状态：数据已在本地 USERS.TS 中受保护'
      ))
    }
    this.updateProfileModalUI()
  }

  private createPlayerVehicle(x = 0, z = 0, yaw = 0): Car {
    const user = this.currentAuthUser
    const kind = (user.selectedVehicle || 'sedan') as any
    const car = new Car(this.scene, {
      kind,
      playerControlled: true,
      engineLevel: user.engineUpgradeLevel || 0,
      armorLevel: user.armorUpgradeLevel || 0,
      paintStyle: user.selectedPaint || 'default',
      decalStyle: user.selectedDecal || 'none',
      equippedParts: user.equippedParts || [],
    })
    car.setPosition(x, z, yaw)
    return car
  }

  private rebuildPlayerVehicle(): void {
    const oldPos = this.player.root.position.clone()
    const oldYaw = this.player.yaw
    const oldSpeed = this.player.speed
    const wasRobot = this.player.isRobotMode
    this.player.dispose()
    this.player = this.createPlayerVehicle(oldPos.x, oldPos.z, oldYaw)
    this.player.speed = oldSpeed
    if (wasRobot && this.player.kind === 'monster_truck') {
      this.player.toggleRobotMode(true)
    }
  }

  // ================= MISSION TELEPORT METHODS =================

  private missionTeleportLocations = [
    { id: 'rally-dunes', name: 'Rally das Dunas', x: 1100, z: 0 },
    { id: 'zombie-arena', name: 'Arena de Sobrevivência', x: -1100, z: 0 },
    { id: 'king-kong', name: 'Chefão King Kong', x: 0, z: -200 },
  ]

  private checkMissionTeleportDiscoveries(pos: THREE.Vector3): void {
    const user = usersDB.getCurrentUser()
    for (const m of this.missionTeleportLocations) {
      if (Math.hypot(pos.x - m.x, pos.z - m.z) <= 22) {
        if (!user.unlockedTeleports.includes(m.id)) {
          const unlocked = usersDB.unlockTeleport(m.id)
          if (unlocked) {
            this.sound.effect('upgrade')
            this.showToast(`📍 ÁREA DA MISSÃO "${m.name}" DESCOBERTA! Teletransporte desbloqueado na Loja!`)
          }
        }
      }
    }
  }

  private teleportToMission(x: number, z: number, missionId: string): void {
    if (this.inVehicle) {
      this.player.root.position.set(x, 0.18, z)
      this.player.speed = 0
      this.player.yaw = 0
    } else if (this.inPlane) {
      this.plane.root.position.set(x, 45, z)
      this.plane.speed = 30
    } else {
      this.character.root.position.set(x, 0.18, z)
      this.character.yaw = 0
    }
    this.sound.effect('upgrade')
    this.showToast(`✈️ TELETRANSPORTE REALIZADO PARA A ÁREA DA MISSÃO!`)
    if (missionId === 'zombie-arena' && !this.zombieArena.active) {
      this.startZombieArenaMission()
    }
  }

  // ================= STATUS MISSIONS LIST =================

  private renderStatusMissionsList(): void {
    if (!this.statusMissionsList) return
    const all = this.missions.allMissions
    const completedCount = this.missions.completed.length
    const totalCount = all.length
    if (this.statusMissionsCounter) {
      const completedWord = this.getLangText('CONCLUÍDAS', 'COMPLETED', 'ВЫПОЛНЕНО', '已完成')
      this.statusMissionsCounter.textContent = `${completedCount} / ${totalCount} ${completedWord}`
    }

    const sorted = [...all].sort((a, b) => {
      if (a.completed && !b.completed) return -1
      if (!a.completed && b.completed) return 1
      return 0
    })

    const doneBadge = this.getLangText('CONCLUÍDA', 'COMPLETED', 'ВЫПОЛНЕНО', '已完成')
    const inProgressBadge = this.getLangText('EM ANDAMENTO', 'IN PROGRESS', 'В ПРОЦЕССЕ', '进行中')

    this.statusMissionsList.innerHTML = sorted.map((m) => {
      const isDone = m.completed
      const title = this.getTranslatedTitle(m.id, m.title)
      const progress = Math.floor(m.progress)
      const pct = Math.min(100, Math.round((m.progress / m.target) * 100))

      return `
        <div class="status-mission-item ${isDone ? 'completed' : ''}">
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px;">
              <span style="font-weight: 700; font-size: 11px; color: ${isDone ? '#4ade80' : '#f8fafc'}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                ${isDone ? '✓ ' : '◆ '}${title}
              </span>
              <span style="padding: 2px 6px; border-radius: 4px; font: 700 8.5px var(--mono); white-space: nowrap; ${
                isDone
                  ? 'background: rgba(74, 222, 128, 0.2); color: #4ade80; border: 1px solid rgba(74, 222, 128, 0.4);'
                  : 'background: rgba(250, 204, 21, 0.15); color: #facc15; border: 1px solid rgba(250, 204, 21, 0.4);'
              }">
                ${isDone ? doneBadge : inProgressBadge}
              </span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <div style="flex: 1; height: 5px; background: rgba(255,255,255,0.1); border-radius: 3px; overflow: hidden;">
                <div style="height: 100%; width: ${pct}%; background: ${isDone ? '#4ade80' : '#facc15'}; transition: width 0.3s ease;"></div>
              </div>
              <span style="font: 600 9px var(--mono); color: #94a3b8; white-space: nowrap;">${progress} / ${m.target} ${m.unit === 'm' ? 'm' : ''} (${pct}%)</span>
            </div>
          </div>
          <div style="text-align: right; margin-left: 8px; min-width: 60px;">
            <strong style="font: 700 11px var(--mono); color: ${isDone ? '#4ade80' : '#f7bf4a'};">+$${m.reward.toLocaleString('pt-BR')}</strong>
          </div>
        </div>
      `
    }).join('')
  }

  // ================= GARAGE MODAL METHODS =================

  private openGarage(): void {
    if (!this.garageModal) return
    this.wasPausedBeforeGarage = this.paused
    if (this.running && !this.ended && !this.paused) {
      this.paused = true
      this.input.clear()
      this.sound.update(0, 0)
      if (this.pauseButton) {
        this.pauseButton.textContent = '▶'
        this.pauseButton.setAttribute('aria-label', 'Continuar corrida')
      }
    }
    this.garageModal.classList.remove('hidden')
    this.updateGarageCashDisplay()
    this.renderGarage()
  }

  private closeGarage(): void {
    this.garageModal?.classList.add('hidden')
    this.rebuildPlayerVehicle()
    if (this.running && !this.ended && !this.wasPausedBeforeGarage) {
      this.paused = false
      this.lastFrame = performance.now()
      this.lastRenderTime = performance.now()
      if (this.pauseButton) {
        this.pauseButton.textContent = '❚❚'
        this.pauseButton.setAttribute('aria-label', 'Pausar corrida')
      }
    }
  }

  private updateGarageCashDisplay(): void {
    const user = usersDB.getCurrentUser()
    this.currentAuthUser = user
    if (this.garageUserCash) {
      this.garageUserCash.textContent = `$ ${user.cash.toLocaleString('pt-BR')}`
    }
    if (this.garageFeedbackMsg) {
      if (user.isGuest) {
        this.garageFeedbackMsg.textContent = '👤 Modo Anônimo: Todos os veículos que você desbloquear ou selecionar ficam ativos nesta corrida. Faça login para salvar na nuvem!'
      } else {
        this.garageFeedbackMsg.textContent = `☁️ Conectado como ${user.displayName}: Sua frota e carros desbloqueados são salvos no Firestore.`
      }
    }
  }

  private renderGarage(): void {
    if (!this.garageContentArea) return
    this.updateGarageCashDisplay()
    const user = this.currentAuthUser

    this.garageContentArea.innerHTML = `
      <div class="shop-grid">
        ${SHOP_CATALOG.vehicles
          .map((v) => {
            const isUnlocked = user.unlockedVehicles.includes(v.id)
            const isSelected = user.selectedVehicle === v.id
            const canAfford = user.cash >= v.price

            return `
              <div class="shop-item-card ${isUnlocked ? 'unlocked' : ''} ${isSelected ? 'equipped' : ''}">
                <div class="shop-item-top">
                  <div class="shop-item-icon">${v.icon}</div>
                  <div class="shop-item-info">
                    <div class="shop-item-title">${v.name}</div>
                    <div class="shop-item-desc">${v.description}</div>
                  </div>
                </div>
                <div class="shop-stat-bars">
                  <div class="shop-stat-row">
                    <span>VELOCIDADE</span>
                    <div class="shop-stat-track"><div class="shop-stat-fill speed-fill-bar" style="width: ${v.stats.speed * 10}%"></div></div>
                    <span>${v.stats.speed}/10</span>
                  </div>
                  <div class="shop-stat-row">
                    <span>BLINDAGEM</span>
                    <div class="shop-stat-track"><div class="shop-stat-fill armor-fill-bar" style="width: ${v.stats.armor * 10}%"></div></div>
                    <span>${v.stats.armor}/10</span>
                  </div>
                  <div class="shop-stat-row">
                    <span>ESPECIAL:</span>
                    <span style="color: #facc15; font-size: 7.5px;">${v.stats.special}</span>
                  </div>
                </div>
                <div class="shop-item-action">
                  <div class="shop-item-price ${v.price === 0 ? 'free' : ''}">${v.price === 0 ? 'PADRÃO' : `$ ${v.price.toLocaleString('pt-BR')}`}</div>
                  ${
                    isSelected
                      ? `<button class="shop-select-btn is-selected" type="button" disabled>✓ EM USO</button>`
                      : isUnlocked
                        ? `<button class="shop-select-btn" type="button" data-action="select-vehicle" data-id="${v.id}">DIRIGIR ESTE</button>`
                        : `<button class="shop-buy-btn" type="button" data-action="buy-vehicle" data-id="${v.id}" ${canAfford ? '' : 'disabled'}>COMPRAR ↗</button>`
                  }
                </div>
              </div>
            `
          })
          .join('')}
      </div>
    `

    // Attach click handlers to buy/select buttons inside garage
    const buttons = this.garageContentArea.querySelectorAll<HTMLButtonElement>('button[data-action]')
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action
        const id = btn.dataset.id

        if (action === 'buy-vehicle' && id) {
          const res = usersDB.buyVehicle(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🏎️ VEÍCULO ADQUIRIDO COM SUCESSO!`)
            if (this.garageFeedbackMsg) this.garageFeedbackMsg.textContent = res.message
            this.rebuildPlayerVehicle()
          } else {
            this.showToast(res.message)
          }
        } else if (action === 'select-vehicle' && id) {
          const res = usersDB.selectVehicle(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🏎️ VEÍCULO EQUIPADO!`)
            this.rebuildPlayerVehicle()
          }
        }

        this.renderGarage()
        this.updateHud()
      })
    })
  }

  // ================= CUSTOMIZATION SHOP METHODS =================

  private openShop(): void {
    if (!this.shopModal) return
    this.wasPausedBeforeShop = this.paused
    if (this.running && !this.ended && !this.paused) {
      this.paused = true
      this.input.clear()
      this.sound.update(0, 0)
      if (this.pauseButton) {
        this.pauseButton.textContent = '▶'
        this.pauseButton.setAttribute('aria-label', 'Continuar corrida')
      }
    }
    this.shopModal.classList.remove('hidden')
    this.updateShopCashDisplay()
    this.renderShop()
  }

  private closeShop(): void {
    this.shopModal?.classList.add('hidden')
    this.rebuildPlayerVehicle()
    if (this.running && !this.ended && !this.wasPausedBeforeShop) {
      this.paused = false
      this.lastFrame = performance.now()
      this.lastRenderTime = performance.now()
      if (this.pauseButton) {
        this.pauseButton.textContent = '❚❚'
        this.pauseButton.setAttribute('aria-label', 'Pausar corrida')
      }
    }
  }

  private switchShopTab(tab: 'engine' | 'armor' | 'paints' | 'decals' | 'parts' | 'teleport'): void {
    this.currentShopTab = tab
    this.shopTabEngine?.classList.toggle('active', tab === 'engine')
    this.shopTabArmor?.classList.toggle('active', tab === 'armor')
    this.shopTabPaints?.classList.toggle('active', tab === 'paints')
    this.shopTabDecals?.classList.toggle('active', tab === 'decals')
    this.shopTabParts?.classList.toggle('active', tab === 'parts')
    this.shopTabTeleport?.classList.toggle('active', tab === 'teleport')
    this.renderShop()
  }

  private updateShopCashDisplay(): void {
    const user = usersDB.getCurrentUser()
    this.currentAuthUser = user
    if (this.shopUserCash) {
      this.shopUserCash.textContent = `$ ${user.cash.toLocaleString('pt-BR')}`
    }
    if (this.shopFeedbackMsg) {
      if (user.isGuest) {
        this.shopFeedbackMsg.textContent = '👤 Modo Anônimo: Você pode comprar e usar tudo nesta sessão! Conecte-se com Google ou Play Games para salvar permanentemente na nuvem.'
      } else {
        this.shopFeedbackMsg.textContent = `☁️ Conectado como ${user.displayName}: Suas compras e upgrades são salvos no Firestore.`
      }
    }
  }

  private renderShop(): void {
    if (!this.shopContentArea) return
    this.updateShopCashDisplay()
    const user = this.currentAuthUser
    const tab = this.currentShopTab

    if (tab === 'engine') {
      const currentLevel = user.engineUpgradeLevel || 0
      this.shopContentArea.innerHTML = `
        <div class="shop-grid">
          ${SHOP_CATALOG.engineUpgrades
            .map((u) => {
              const isUnlocked = currentLevel >= u.level
              const isNext = u.level === currentLevel + 1
              const canAfford = user.cash >= u.price

              return `
                <div class="shop-item-card ${isUnlocked ? 'equipped' : ''}">
                  <div class="shop-item-top">
                    <div class="shop-item-icon">⚡</div>
                    <div class="shop-item-info">
                      <div class="shop-item-title">${u.name}</div>
                      <div class="shop-item-desc" style="color: #38bdf8;">${u.bonusText}</div>
                    </div>
                  </div>
                  <div class="shop-stat-bars">
                    <div class="shop-stat-row">
                      <span>POTÊNCIA DO MOTOR</span>
                      <div class="shop-stat-track"><div class="shop-stat-fill speed-fill-bar" style="width: ${(u.level / 5) * 100}%"></div></div>
                      <span>NÍVEL ${u.level}</span>
                    </div>
                  </div>
                  <div class="shop-item-action">
                    <div class="shop-item-price">$ ${u.price.toLocaleString('pt-BR')}</div>
                    ${
                      isUnlocked
                        ? `<button class="shop-select-btn is-selected" type="button" disabled>✓ INSTALADO</button>`
                        : isNext
                          ? `<button class="shop-buy-btn" type="button" data-action="buy-engine" ${canAfford ? '' : 'disabled'}>TURBINAR ↗</button>`
                          : `<button class="shop-buy-btn" type="button" disabled>BLOQUEADO</button>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      `
    } else if (tab === 'armor') {
      const currentLevel = user.armorUpgradeLevel || 0
      this.shopContentArea.innerHTML = `
        <div class="shop-grid">
          ${SHOP_CATALOG.armorUpgrades
            .map((u) => {
              const isUnlocked = currentLevel >= u.level
              const isNext = u.level === currentLevel + 1
              const canAfford = user.cash >= u.price

              return `
                <div class="shop-item-card ${isUnlocked ? 'equipped' : ''}">
                  <div class="shop-item-top">
                    <div class="shop-item-icon">🛡️</div>
                    <div class="shop-item-info">
                      <div class="shop-item-title">${u.name}</div>
                      <div class="shop-item-desc" style="color: #34d399;">${u.bonusText}</div>
                    </div>
                  </div>
                  <div class="shop-stat-bars">
                    <div class="shop-stat-row">
                      <span>RESISTÊNCIA DO CHASSI</span>
                      <div class="shop-stat-track"><div class="shop-stat-fill armor-fill-bar" style="width: ${(u.level / 5) * 100}%"></div></div>
                      <span>NÍVEL ${u.level}</span>
                    </div>
                  </div>
                  <div class="shop-item-action">
                    <div class="shop-item-price">$ ${u.price.toLocaleString('pt-BR')}</div>
                    ${
                      isUnlocked
                        ? `<button class="shop-select-btn is-selected" type="button" disabled>✓ BLINDADO</button>`
                        : isNext
                          ? `<button class="shop-buy-btn" type="button" data-action="buy-armor" ${canAfford ? '' : 'disabled'}>REFORÇAR ↗</button>`
                          : `<button class="shop-buy-btn" type="button" disabled>BLOQUEADO</button>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      `
    } else if (tab === 'paints') {
      this.shopContentArea.innerHTML = `
        <div class="shop-grid">
          ${SHOP_CATALOG.paints
            .map((p) => {
              const isUnlocked = user.unlockedPaints.includes(p.id)
              const isSelected = user.selectedPaint === p.id
              const canAfford = user.cash >= p.price

              return `
                <div class="shop-item-card ${isUnlocked ? 'unlocked' : ''} ${isSelected ? 'equipped' : ''}">
                  <div class="shop-item-top">
                    <div class="shop-item-icon" style="background: ${p.colorHex}; box-shadow: 0 0 12px ${p.colorHex}66;">🎨</div>
                    <div class="shop-item-info">
                      <div class="shop-item-title">${p.name}</div>
                      <div class="shop-item-desc">${p.description}</div>
                    </div>
                  </div>
                  <div class="shop-item-action">
                    <div class="shop-item-price ${p.price === 0 ? 'free' : ''}">${p.price === 0 ? 'GRÁTIS' : `$ ${p.price.toLocaleString('pt-BR')}`}</div>
                    ${
                      isSelected
                        ? `<button class="shop-select-btn is-selected" type="button" disabled>✓ APLICADA</button>`
                        : isUnlocked
                          ? `<button class="shop-select-btn" type="button" data-action="select-paint" data-id="${p.id}">APLICAR</button>`
                          : `<button class="shop-buy-btn" type="button" data-action="buy-paint" data-id="${p.id}" ${canAfford ? '' : 'disabled'}>COMPRAR ↗</button>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      `
    } else if (tab === 'decals') {
      this.shopContentArea.innerHTML = `
        <div class="shop-grid">
          ${SHOP_CATALOG.decals
            .map((d) => {
              const isUnlocked = user.unlockedDecals.includes(d.id)
              const isSelected = user.selectedDecal === d.id
              const canAfford = user.cash >= d.price

              return `
                <div class="shop-item-card ${isUnlocked ? 'unlocked' : ''} ${isSelected ? 'equipped' : ''}">
                  <div class="shop-item-top">
                    <div class="shop-item-icon">${d.icon}</div>
                    <div class="shop-item-info">
                      <div class="shop-item-title">${d.name}</div>
                      <div class="shop-item-desc">${d.description}</div>
                    </div>
                  </div>
                  <div class="shop-item-action">
                    <div class="shop-item-price ${d.price === 0 ? 'free' : ''}">${d.price === 0 ? 'PADRÃO' : `$ ${d.price.toLocaleString('pt-BR')}`}</div>
                    ${
                      isSelected
                        ? `<button class="shop-select-btn is-selected" type="button" disabled>✓ EQUIPADO</button>`
                        : isUnlocked
                          ? `<button class="shop-select-btn" type="button" data-action="select-decal" data-id="${d.id}">EQUIPAR</button>`
                          : `<button class="shop-buy-btn" type="button" data-action="buy-decal" data-id="${d.id}" ${canAfford ? '' : 'disabled'}>COMPRAR ↗</button>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      `
    } else if (tab === 'parts') {
      this.shopContentArea.innerHTML = `
        <div class="shop-grid">
          ${SHOP_CATALOG.parts
            .map((pt) => {
              const isUnlocked = user.unlockedParts.includes(pt.id)
              const isEquipped = user.equippedParts.includes(pt.id)
              const canAfford = user.cash >= pt.price

              return `
                <div class="shop-item-card ${isUnlocked ? 'unlocked' : ''} ${isEquipped ? 'equipped' : ''}">
                  <div class="shop-item-top">
                    <div class="shop-item-icon">${pt.icon}</div>
                    <div class="shop-item-info">
                      <div class="shop-item-title">${pt.name}</div>
                      <div class="shop-item-desc">${pt.description}</div>
                    </div>
                  </div>
                  <div class="shop-stat-bars">
                    <div class="shop-stat-row">
                      <span>EFEITO ESPECIAL:</span>
                      <span style="color: #38bdf8; font-size: 7.5px;">${pt.effect}</span>
                    </div>
                  </div>
                  <div class="shop-item-action">
                    <div class="shop-item-price">$ ${pt.price.toLocaleString('pt-BR')}</div>
                    ${
                      pt.isConsumable
                        ? `<button class="shop-buy-btn" type="button" data-action="buy-part" data-id="${pt.id}" ${canAfford ? '' : 'disabled'}>USAR AGORA ↗</button>`
                        : isEquipped
                          ? `<button class="shop-select-btn is-selected" type="button" data-action="toggle-part" data-id="${pt.id}">✓ EQUIPADO (DESEQUIPAR)</button>`
                          : isUnlocked
                            ? `<button class="shop-select-btn" type="button" data-action="toggle-part" data-id="${pt.id}">INSTALAR NO CARRO</button>`
                            : `<button class="shop-buy-btn" type="button" data-action="buy-part" data-id="${pt.id}" ${canAfford ? '' : 'disabled'}>COMPRAR ↗</button>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      `
    } else if (tab === 'teleport') {
      const teleportMissions = [
        { id: 'rally-dunes', name: '🏁 Rally das Dunas (Deserto Leste)', desc: 'Circuito oval de alta velocidade e looping 360°', x: 1100, z: 0, price: 250 },
        { id: 'zombie-arena', name: '🧟 Arena de Sobrevivência (Deserto Oeste)', desc: 'Hordas de zumbis e monstros gigantes em área isolada', x: -1100, z: 0, price: 300 },
        { id: 'king-kong', name: '🦍 Chefão King Kong (Praça Central)', desc: 'Batalha épica contra o gorila gigante no arranha-céu', x: 0, z: -200, price: 200 },
      ]

      this.shopContentArea.innerHTML = `
        <div class="shop-grid">
          ${teleportMissions
            .map((m) => {
              const isDiscovered = user.unlockedTeleports.includes(m.id)
              const isPurchased = user.purchasedTeleports.includes(m.id)
              const canAfford = user.cash >= m.price

              return `
                <div class="shop-item-card ${isPurchased ? 'equipped' : isDiscovered ? 'unlocked' : ''}">
                  <div class="shop-item-top">
                    <div class="shop-item-icon">✈️</div>
                    <div class="shop-item-info">
                      <div class="shop-item-title">${m.name}</div>
                      <div class="shop-item-desc">${m.desc}</div>
                    </div>
                  </div>
                  <div class="shop-stat-bars">
                    <div class="shop-stat-row">
                      <span>STATUS:</span>
                      <span style="color: ${isPurchased ? '#4ade80' : isDiscovered ? '#facc15' : '#ef4444'}; font-weight: 700;">
                        ${isPurchased ? '✓ DESBLOQUEADO PARA VIAGEM' : isDiscovered ? '🔓 DESCOBERTO (PRONTO PARA COMPRAR)' : '🔒 BLOQUEADO (VISITE O LOCAL NO MUNDO)'}
                      </span>
                    </div>
                  </div>
                  <div class="shop-item-action">
                    <div class="shop-item-price">$ ${m.price.toLocaleString('pt-BR')}</div>
                    ${
                      isPurchased
                        ? `<button class="shop-select-btn" type="button" data-action="teleport-to" data-id="${m.id}" data-x="${m.x}" data-z="${m.z}">✈️ TELEPORTAR AGORA</button>`
                        : isDiscovered
                          ? `<button class="shop-buy-btn" type="button" data-action="buy-teleport" data-id="${m.id}" ${canAfford ? '' : 'disabled'}>COMPRAR ↗</button>`
                          : `<button class="shop-buy-btn" type="button" disabled>EXPLORE O MAPA</button>`
                    }
                  </div>
                </div>
              `
            })
            .join('')}
        </div>
      `
    }

    // Attach click handlers to buy/select buttons inside shop
    const buttons = this.shopContentArea.querySelectorAll<HTMLButtonElement>('button[data-action]')
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action
        const id = btn.dataset.id

        if (action === 'buy-teleport' && id) {
          const price = id === 'zombie-arena' ? 300 : id === 'rally-dunes' ? 250 : 200
          const res = usersDB.buyTeleport(id, price)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(res.message)
            if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = res.message
          } else {
            this.showToast(res.message)
          }
        } else if (action === 'teleport-to' && id) {
          const tx = Number(btn.dataset.x || 0)
          const tz = Number(btn.dataset.z || 0)
          this.closeShop()
          this.teleportToMission(tx, tz, id)
        } else if (action === 'buy-engine') {
          const res = usersDB.buyEngineUpgrade()
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`⚡ MOTOR TURBINADO PARA O ESTÁGIO ${res.newLevel}!`)
            if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = res.message
            this.rebuildPlayerVehicle()
          } else {
            this.showToast(res.message)
          }
        } else if (action === 'buy-armor') {
          const res = usersDB.buyArmorUpgrade()
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🛡️ BLINDAGEM REFORÇADA PARA O NÍVEL ${res.newLevel}!`)
            if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = res.message
            this.rebuildPlayerVehicle()
          } else {
            this.showToast(res.message)
          }
        } else if (action === 'buy-paint' && id) {
          const res = usersDB.buyPaint(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🎨 NOVA PINTURA ADQUIRIDA E APLICADA!`)
            if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = res.message
            this.rebuildPlayerVehicle()
          } else {
            this.showToast(res.message)
          }
        } else if (action === 'select-paint' && id) {
          const res = usersDB.selectPaint(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🎨 PINTURA ALTERADA COM SUCESSO!`)
            this.rebuildPlayerVehicle()
          }
        } else if (action === 'buy-decal' && id) {
          const res = usersDB.buyDecal(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🏷️ ADESIVO EXCLUSIVO ADQUIRIDO!`)
            if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = res.message
            this.rebuildPlayerVehicle()
          } else {
            this.showToast(res.message)
          }
        } else if (action === 'select-decal' && id) {
          const res = usersDB.selectDecal(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(`🏷️ ADESIVO APLICADO AO CARRO!`)
            this.rebuildPlayerVehicle()
          }
        } else if (action === 'buy-part' && id) {
          if (id === 'wanted_bribe' || id === 'wanted_clear') {
            if (this.wanted.level === 0) {
              this.showToast('Você não tem estrelas de procurado ativas no momento!')
              if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = 'Nenhum nível de procurado ativo no momento.'
              return
            }
            const res = usersDB.buyPart(id)
            if (res.success) {
              this.sound.effect('coin')
              if (id === 'wanted_bribe') {
                this.wanted.removeLevels(2)
                this.showToast('⚖️ SUBORNO ACEITO: NÍVEL DE PROCURADO REDUZIDO EM -2 NÍVEIS!')
                if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = 'Suborno pago às autoridades! Nível de procurado reduzido em -2.'
              } else {
                this.wanted.setLevel(0)
                this.showToast('📜 ADVOGADO VIP: NÍVEL DE PROCURADO TOTALMENTE ZERADO!')
                if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = 'Advogado VIP contratado! Cerco policial cancelado.'
              }
            } else {
              this.showToast(res.message)
            }
          } else {
            const res = usersDB.buyPart(id)
            if (res.success) {
              this.sound.effect('upgrade')
              this.showToast(`🔧 PEÇA EXCLUSIVA INSTALADA!`)
              if (this.shopFeedbackMsg) this.shopFeedbackMsg.textContent = res.message
              this.rebuildPlayerVehicle()
            } else {
              this.showToast(res.message)
            }
          }
        } else if (action === 'toggle-part' && id) {
          const res = usersDB.toggleEquipPart(id)
          if (res.success) {
            this.sound.effect('upgrade')
            this.showToast(res.equipped ? `🔧 PEÇA EQUIPADA NO VEÍCULO!` : `🔧 PEÇA DESEQUIPADA.`)
            this.rebuildPlayerVehicle()
          }
        }

        this.renderShop()
        this.updateHud()
      })
    })
  }

  private openDailyLeaderboard(): void {
    if (!this.leaderboardModal) return
    this.leaderboardModal.classList.remove('hidden')
    void this.loadDailyLeaderboardData()
  }

  private openSettings(): void {
    if (!this.settingsModal) return

    // Pause the game when opening settings so player is not hit or caught
    this.wasPausedBeforeSettings = this.paused
    if (this.running && !this.ended && !this.paused) {
      this.paused = true
      this.input.clear()
      this.sound.update(0, 0)
      if (this.pauseButton) {
        this.pauseButton.textContent = '▶'
        this.pauseButton.setAttribute('aria-label', 'Continuar corrida')
      }
    }
    
    // Update active class on FPS buttons based on current targetFps
    const fpsButtons = this.fpsOptionsContainer?.querySelectorAll('.settings-option-btn')
    fpsButtons?.forEach((btn) => {
      const fpsVal = Number(btn.getAttribute('data-fps'))
      if (fpsVal === this.targetFps) btn.classList.add('active')
      else btn.classList.remove('active')
    })

    // Update active class on Shadow buttons based on renderer shadow status
    const shadowEnabled = this.renderer.shadowMap.enabled
    const shadowButtons = this.shadowOptionsContainer?.querySelectorAll('.settings-option-btn')
    shadowButtons?.forEach((btn) => {
      const isShadowVal = btn.getAttribute('data-shadow') === 'true'
      if (isShadowVal === shadowEnabled) btn.classList.add('active')
      else btn.classList.remove('active')
    })

    // Update active class on Auto-Acceleration buttons
    const accelButtons = this.accelOptionsContainer?.querySelectorAll('.settings-option-btn')
    accelButtons?.forEach((btn) => {
      const isAccelVal = btn.getAttribute('data-accel') === 'true'
      if (isAccelVal === this.autoAccelEnabled) btn.classList.add('active')
      else btn.classList.remove('active')
    })

    // Update active class on Mobile Controls Mode buttons
    const controlButtons = this.controlOptionsContainer?.querySelectorAll('.settings-option-btn')
    controlButtons?.forEach((btn) => {
      const modeVal = btn.getAttribute('data-controls-mode')
      if (modeVal === this.mobileControlsMode) btn.classList.add('active')
      else btn.classList.remove('active')
    })

    // Update active class on Graphics Mode buttons
    const currentGraphicsMode = localStorage.getItem('smash_graphics_mode') || 'medium'
    const allGraphicsContainers = [this.graphicsOptionsContainer, this.startGraphicsContainer]
    for (const container of allGraphicsContainers) {
      const graphicsButtons = container?.querySelectorAll('.settings-option-btn')
      graphicsButtons?.forEach((btn) => {
        const modeVal = btn.getAttribute('data-graphics')
        if (modeVal === currentGraphicsMode) btn.classList.add('active')
        else btn.classList.remove('active')
      })
    }

    // Update active class on Interface Mode buttons
    const uiModeButtons = this.uiModeOptionsContainer?.querySelectorAll('.settings-option-btn')
    uiModeButtons?.forEach((btn) => {
      const modeVal = btn.getAttribute('data-ui-mode')
      if (modeVal === this.uiMode) btn.classList.add('active')
      else btn.classList.remove('active')
    })

    // Update active class on Language buttons
    const langButtons = this.langOptionsContainer?.querySelectorAll('.settings-option-btn')
    langButtons?.forEach((btn) => {
      const langVal = btn.getAttribute('data-lang')
      if (langVal === this.currentGameLang) btn.classList.add('active')
      else btn.classList.remove('active')
    })

    // Update Sound button state
    const soundBtn = document.querySelector<HTMLButtonElement>('#sound-button')
    if (soundBtn) {
      const isEnabled = !this.sound.muted
      soundBtn.classList.toggle('active', isEnabled)
      soundBtn.classList.toggle('muted', !isEnabled)
      soundBtn.setAttribute('aria-label', isEnabled ? 'Desativar som' : 'Ativar som')
      soundBtn.textContent = isEnabled ? '🔊 SOM: ATIVADO' : '🔈 SOM: SILENCIADO'
    }

    this.settingsModal.classList.remove('hidden')
  }

  private applyUiMode(mode: 'default' | 'compact'): void {
    this.gameShell?.classList.toggle('ui-compact', mode === 'compact')
  }

  private closeSettings(): void {
    this.settingsModal?.classList.add('hidden')
    this.applyMobileControlsMode()
    this.updateAutoAccelUI()

    // Resume only if the game was not already paused manually by player before opening settings
    if (this.running && !this.ended && !this.wasPausedBeforeSettings) {
      this.paused = false
      this.lastFrame = performance.now()
      this.lastRenderTime = performance.now()
      if (this.pauseButton) {
        this.pauseButton.textContent = '❚❚'
        this.pauseButton.setAttribute('aria-label', 'Pausar corrida')
      }
    }

    const modeLabel = this.mobileControlsMode === 'joystick'
      ? 'JOYSTICK REDONDO'
      : this.mobileControlsMode === 'tilt'
        ? 'SENSOR DE INCLINAÇÃO'
        : 'TOQUE ESQ / DIR'
    this.showToast(`⚙️ AJUSTES: ${this.targetFps} FPS · SOMBRAS ${this.renderer.shadowMap.enabled ? 'ON' : 'OFF'} · MODO ${modeLabel}`)
  }

  private applyMobileControlsMode(): void {
    this.input.setControlMode(this.mobileControlsMode)
    this.mobileControlsEl?.classList.toggle('mode-joystick', this.mobileControlsMode === 'joystick')
    this.mobileControlsEl?.classList.toggle('mode-tilt', this.mobileControlsMode === 'tilt')
    this.mobileControlsEl?.classList.toggle('mode-touch', this.mobileControlsMode === 'touch')
  }

  private toggleAutoAcceleration(): void {
    this.autoAccelEnabled = !this.autoAccelEnabled
    this.input.setAutoAccel(this.autoAccelEnabled)
    localStorage.setItem('smash_auto_accel', String(this.autoAccelEnabled))
    this.updateAutoAccelUI()
    this.showToast(this.autoAccelEnabled 
      ? this.getLangText('⚡ ACELERAÇÃO AUTOMÁTICA ATIVADA', '⚡ AUTO ACCELERATION ACTIVATED', '⚡ АВТОУСКОРЕНИЕ ВКЛЮЧЕНО', '⚡ 自动油门已启用')
      : this.getLangText('⚡ ACELERAÇÃO AUTOMÁTICA DESATIVADA', '⚡ AUTO ACCELERATION DEACTIVATED', '⚡ АВТОУСКОРЕНИЕ ВЫКЛЮЧЕНО', '⚡ 自动油门已停用')
    )
  }

  private updateAutoAccelUI(): void {
    if (this.autoAccelText) {
      this.autoAccelText.textContent = this.autoAccelEnabled ? 'AUTO: ON' : 'AUTO: OFF'
    }
    this.mobileAutoAccelBtn?.classList.toggle('active', this.autoAccelEnabled)
    this.mobileAccelerateBtn?.classList.toggle('auto-active', this.autoAccelEnabled)

    const accelButtons = this.accelOptionsContainer?.querySelectorAll('.settings-option-btn')
    accelButtons?.forEach((btn) => {
      const isAccelVal = btn.getAttribute('data-accel') === 'true'
      btn.classList.toggle('active', isAccelVal === this.autoAccelEnabled)
    })
  }

  private switchLeaderboardTab(tab: 'xp' | 'cash'): void {
    this.currentLeaderboardTab = tab
    this.lbTabXp?.classList.toggle('active', tab === 'xp')
    this.lbTabCash?.classList.toggle('active', tab === 'cash')
    if (this.lbColScore) {
      this.lbColScore.textContent = tab === 'xp' ? 'XP HOJE' : 'DINHEIRO HOJE'
    }
    void this.loadDailyLeaderboardData()
  }

  private async loadDailyLeaderboardData(): Promise<void> {
    if (!this.leaderboardList) return
    const user = usersDB.getCurrentUser()

    if (this.leaderboardDateLabel) {
      const today = new Date()
      this.leaderboardDateLabel.textContent = `Temporada de Hoje: ${today.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}`
    }

    if (this.leaderboardMyStatVal) {
      if (this.currentLeaderboardTab === 'xp') {
        this.leaderboardMyStatVal.textContent = `${(user.dailyXp || 0).toLocaleString('pt-BR')} XP ganhos hoje`
      } else {
        this.leaderboardMyStatVal.textContent = `$ ${(user.dailyCash || 0).toLocaleString('pt-BR')} ganhos hoje`
      }
    }

    this.leaderboardList.innerHTML = '<div class="leaderboard-loading">Carregando classificação do Firestore...</div>'

    try {
      const data = await usersDB.getDailyLeaderboard(this.currentLeaderboardTab)
      if (!data || data.length === 0) {
        this.leaderboardList.innerHTML = '<div class="leaderboard-loading">Nenhum registro ainda hoje. Seja o primeiro a pontuar!</div>'
        return
      }

      this.leaderboardList.innerHTML = data
        .map((entry, index) => {
          const rank = index + 1
          const rankClass = rank === 1 ? 'lb-rank lb-rank-1' : rank === 2 ? 'lb-rank lb-rank-2' : rank === 3 ? 'lb-rank lb-rank-3' : 'lb-rank'
          const medal = rank === 1 ? '🥇 ' : rank === 2 ? '🥈 ' : rank === 3 ? '🥉 ' : `#${rank}`
          const score = this.currentLeaderboardTab === 'xp'
            ? `${(entry.dailyXp || 0).toLocaleString('pt-BR')} XP`
            : `$ ${(entry.dailyCash || 0).toLocaleString('pt-BR')}`
          const providerIcon = entry.provider === 'google' ? '🇬' : entry.provider === 'playgames' ? '🎮' : '👤'

          return `
            <div class="leaderboard-row ${entry.isCurrentPlayer ? 'player-row' : ''}">
              <span class="${rankClass}">${medal}</span>
              <span class="lb-name" title="${entry.displayName}">${providerIcon} ${entry.displayName}</span>
              <span class="lb-lvl">NV ${entry.level}</span>
              <span class="lb-score">${score}</span>
            </div>
          `
        })
        .join('')
    } catch (err) {
      console.error('Error loading leaderboard:', err)
      this.leaderboardList.innerHTML = '<div class="leaderboard-loading">Erro ao carregar dados online. Exibindo dados locais.</div>'
    }
  }

  private formatTime(seconds: number): string {
    const minutes = Math.floor(seconds / 60).toString().padStart(2, '0')
    const remainder = Math.floor(seconds % 60).toString().padStart(2, '0')
    return `${minutes}:${remainder}`
  }

  private showToast(message: string): void {
    this.toastElement.textContent = message
    this.toastElement.classList.add('visible')
    window.clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => this.toastElement.classList.remove('visible'), 1900)
  }

  private readonly resize = (): void => {
    const width = window.innerWidth
    const height = window.innerHeight
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
    this.composer?.setSize(width, height)
    this.bloomPass?.resolution.set(width, height)
    if (this.voxelPathTracingPass) {
      this.voxelPathTracingPass.uniforms.resolution.value.set(width, height)
    }
    if (this.smaaPass) {
      const pr = this.renderer.getPixelRatio()
      this.smaaPass.setSize(width * pr, height * pr)
    }
    this.pathTracerNeedsUpdate = true
  }

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.input.clear()
      if (this.running && !this.ended && !this.paused) {
        this.setPaused(true)
      }
    }
  }

  get isFastestCabbie(): boolean {
    return this.hasFastestCabbieTitle
  }

  get isUrbanDestroyer(): boolean {
    return this.hasUrbanDestroyerTrophy
  }

  get isSpeedPaintUnlocked(): boolean {
    return this.hasExclusiveSpeedPaint
  }

  get userProfile(): UserProfile {
    return this.currentAuthUser
  }

  dispose(): void {
    window.removeEventListener('resize', this.resize)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.input.dispose()
    this.city.dispose()
    this.pedestrians.dispose()
    this.plane.dispose()
    this.floatingRings.dispose()
    this.projectiles.dispose()
    for (const tank of this.tanks) tank.dispose()
    for (const heli of this.helicopters) heli.dispose()
    for (const car of this.abandonedCars) car.dispose()
    for (const sc of this.strandedCars) {
      sc.car.dispose()
      this.scene.remove(sc.marker)
    }
    this.strandedCars.length = 0
    this.player.dispose()
    this.character.dispose()
    this.pursuit.dispose()
    this.traffic.dispose()
    this.busPassengers.dispose()
    this.rallyRace.dispose()
    this.zombieArena.dispose()
    this.sound.dispose()
    this.pathTracer?.dispose()
    this.composer?.dispose()
    this.renderer.dispose()
  }
}
