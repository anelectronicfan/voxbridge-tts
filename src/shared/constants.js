export const STORAGE_KEY = 'voxbridge_config_v1';

export const BUILD_INFO = {
  version: '1.0.0',
  commit: 'dev',
  dirty: false,
  commitDate: '',
  label: 'v1.0.0 (dev)',
};

export const PROVIDER_TYPES = {
  VOICEBOX: 'voicebox',
  OPENAI_COMPAT: 'openai_compat',
  ELEVENLABS: 'elevenlabs',
  CUSTOM_HTTP: 'custom_http',
  KOKORO_BROWSER: 'kokoro_browser',
  WEB_SPEECH: 'web_speech',
};

export const PROVIDER_TYPE_LABELS = {
  [PROVIDER_TYPES.VOICEBOX]: 'Voicebox (Local Studio)',
  [PROVIDER_TYPES.OPENAI_COMPAT]: 'OpenAI-Compatible (Local / Cloud)',
  [PROVIDER_TYPES.ELEVENLABS]: 'ElevenLabs (Cloud)',
  [PROVIDER_TYPES.CUSTOM_HTTP]: 'Custom HTTP Endpoint',
  [PROVIDER_TYPES.KOKORO_BROWSER]: 'Kokoro-82M In-Browser (WebGPU / WASM)',
  [PROVIDER_TYPES.WEB_SPEECH]: 'Browser Web Speech API (Instant)',
};

export const PLAYBACK_MODES = {
  BROWSER: 'browser',
  VOICEBOX_HANDOFF: 'voicebox_handoff',
};

export const CHUNKING_MODES = {
  INHERIT: 'inherit',
  SENTENCE: 'sentence',
  BALANCED: 'balanced',
  PARAGRAPH: 'paragraph',
  FULL: 'full',
};

export const CHUNKING_MODE_LABELS = {
  [CHUNKING_MODES.SENTENCE]: 'Sentence (Fastest start)',
  [CHUNKING_MODES.BALANCED]: 'Multi-sentence (Balanced)',
  [CHUNKING_MODES.PARAGRAPH]: 'Paragraph (Natural flow)',
  [CHUNKING_MODES.FULL]: 'Whole text (Single pass)',
};

export const CHUNKING_DEFAULT_CHARS = {
  [CHUNKING_MODES.SENTENCE]: 320,
  [CHUNKING_MODES.BALANCED]: 650,
  [CHUNKING_MODES.PARAGRAPH]: 1600,
  [CHUNKING_MODES.FULL]: 8000,
};

export const READING_PROFILES = {
  CLEAN: 'clean',
  SOCIAL: 'social',
  ACCESSIBILITY: 'accessibility',
};

export const READING_PROFILE_DEFAULTS = {
  [READING_PROFILES.CLEAN]: {
    stripEmojis: true,
    stripHashtags: true,
    stripSocialMetrics: true,
    stripFiguresAndCaptions: true,
    shortenUrls: true,
    includeUiControls: false,
  },
  [READING_PROFILES.SOCIAL]: {
    stripEmojis: true,
    stripHashtags: false,
    stripSocialMetrics: false,
    stripFiguresAndCaptions: true,
    shortenUrls: true,
    includeUiControls: false,
  },
  [READING_PROFILES.ACCESSIBILITY]: {
    stripEmojis: false,
    stripHashtags: false,
    stripSocialMetrics: false,
    stripFiguresAndCaptions: false,
    shortenUrls: false,
    includeUiControls: true,
  },
};

export function resolveReadingFilters(settingsOrOptions = null) {
  const src = settingsOrOptions && typeof settingsOrOptions === 'object' ? settingsOrOptions : {};
  const rawProfile = src.readingProfile || src.profile || READING_PROFILES.CLEAN;
  const profile = READING_PROFILE_DEFAULTS[rawProfile] ? rawProfile : READING_PROFILES.CLEAN;
  const base = READING_PROFILE_DEFAULTS[profile];
  const nested = src.readingFilters && typeof src.readingFilters === 'object' ? src.readingFilters : {};

  const pick = (key) => {
    if (typeof src[key] === 'boolean') return src[key];
    if (typeof nested[key] === 'boolean') return nested[key];
    return base[key];
  };

  return {
    profile,
    stripEmojis: pick('stripEmojis'),
    stripHashtags: pick('stripHashtags'),
    stripSocialMetrics: pick('stripSocialMetrics'),
    stripFiguresAndCaptions: pick('stripFiguresAndCaptions'),
    shortenUrls: pick('shortenUrls'),
    includeUiControls: pick('includeUiControls'),
  };
}

export const MSG = {
  START_READING: 'VOXBRIDGE_START_READING',
  STOP_READING: 'VOXBRIDGE_STOP_READING',
  TOGGLE_PLAYBACK: 'VOXBRIDGE_TOGGLE_PLAYBACK',
  SYNTHESIZE: 'VOXBRIDGE_SYNTHESIZE',
  VOICEBOX_HANDOFF: 'VOXBRIDGE_VOICEBOX_HANDOFF',
  GET_CONFIG: 'VOXBRIDGE_GET_CONFIG',
  SAVE_CONFIG: 'VOXBRIDGE_SAVE_CONFIG',
  TEST_PROVIDER: 'VOXBRIDGE_TEST_PROVIDER',
  LIST_VOICES: 'VOXBRIDGE_LIST_VOICES',
  LIST_MODELS: 'VOXBRIDGE_LIST_MODELS',
  OPEN_OPTIONS: 'VOXBRIDGE_OPEN_OPTIONS',
  GET_TAB_STATE: 'VOXBRIDGE_GET_TAB_STATE',
  EXTRACT_PREVIEW: 'VOXBRIDGE_EXTRACT_PREVIEW',
  KOKORO_SYNTHESIZE: 'VOXBRIDGE_KOKORO_SYNTHESIZE',
  KOKORO_CANCEL: 'VOXBRIDGE_KOKORO_CANCEL',
  KOKORO_STATUS: 'VOXBRIDGE_KOKORO_STATUS',
  KOKORO_PROGRESS: 'VOXBRIDGE_KOKORO_PROGRESS',
  KOKORO_UNLOAD: 'VOXBRIDGE_KOKORO_UNLOAD',
};

// Cap Kokoro-82M's internal neural duration speed so short opening phonemes never
// round to 0 frames (onset syllable clipping at 1.5x-2x). Higher/lower requested
// speeds are applied cleanly via pitch-preserved HTMLAudio/WebAudio playbackRate.
export const KOKORO_MIN_GEN_SPEED = 0.85;
export const KOKORO_MAX_GEN_SPEED = 1.25;
export const KOKORO_LEADING_SILENCE_MS = 40;
export const HTTP_SYNTHESIS_TIMEOUT_MS = 45000;

export function clampKokoroSpeed(requestedSpeed = 1.0) {
  const numeric = Number(requestedSpeed);
  if (!Number.isFinite(numeric) || numeric <= 0) return 1.0;
  return Math.min(KOKORO_MAX_GEN_SPEED, Math.max(KOKORO_MIN_GEN_SPEED, numeric));
}

export const KOKORO_VOICES = [
  { id: 'af_heart', name: 'Heart (US Female — Warm)' },
  { id: 'af_bella', name: 'Bella (US Female — Clear)' },
  { id: 'af_nicole', name: 'Nicole (US Female — Soft)' },
  { id: 'af_sky', name: 'Sky (US Female — Bright)' },
  { id: 'af_sarah', name: 'Sarah (US Female — Natural)' },
  { id: 'af_nova', name: 'Nova (US Female — Crisp)' },
  { id: 'am_adam', name: 'Adam (US Male — Deep)' },
  { id: 'am_michael', name: 'Michael (US Male — Narrator)' },
  { id: 'am_fenrir', name: 'Fenrir (US Male — Bold)' },
  { id: 'am_echo', name: 'Echo (US Male — Smooth)' },
  { id: 'bf_emma', name: 'Emma (UK Female)' },
  { id: 'bf_isabella', name: 'Isabella (UK Female)' },
  { id: 'bm_george', name: 'George (UK Male)' },
  { id: 'bm_lewis', name: 'Lewis (UK Male)' },
];

export const OPENAI_VOICES = [
  { id: 'alloy', name: 'Alloy' },
  { id: 'ash', name: 'Ash' },
  { id: 'coral', name: 'Coral' },
  { id: 'echo', name: 'Echo' },
  { id: 'fable', name: 'Fable' },
  { id: 'nova', name: 'Nova' },
  { id: 'onyx', name: 'Onyx' },
  { id: 'sage', name: 'Sage' },
  { id: 'shimmer', name: 'Shimmer' },
];

export function createDefaultConfig() {
  return {
    version: 1,
    defaultPresetId: 'preset-voicebox',
    settings: {
      chunkingMode: CHUNKING_MODES.BALANCED,
      chunkMaxChars: 650,
      prefetchCount: 2,
      highlightSpoken: true,
      autoFallbackToWebSpeech: true,
      theme: 'auto', // 'auto' | 'dark' | 'light'
      playerCorner: 'bottom-right', // 'bottom-right' | 'bottom-left' | 'top-right'
      readingProfile: READING_PROFILES.CLEAN,
      readingFilters: { ...READING_PROFILE_DEFAULTS[READING_PROFILES.CLEAN] },
    },
    providers: [
      {
        id: 'prov-voicebox',
        name: 'Voicebox (Local)',
        type: PROVIDER_TYPES.VOICEBOX,
        baseUrl: 'http://127.0.0.1:17493',
        apiKey: '',
        useOpenAICompat: false,
        defaultModel: 'qwen3-tts',
        language: 'en',
      },
      {
        id: 'prov-kokoro-local',
        name: 'Kokoro-FastAPI (Local)',
        type: PROVIDER_TYPES.OPENAI_COMPAT,
        baseUrl: 'http://127.0.0.1:8880/v1',
        apiKey: 'not-needed',
        defaultModel: 'kokoro',
        responseFormat: 'mp3',
      },
      {
        id: 'prov-kokoro-browser',
        name: 'Kokoro-82M In-Browser',
        type: PROVIDER_TYPES.KOKORO_BROWSER,
        modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX',
        dtype: 'q8',
        device: 'auto', // 'auto' (prefers webgpu) | 'webgpu' | 'wasm'
      },
      {
        id: 'prov-openai-cloud',
        name: 'OpenAI TTS (Cloud)',
        type: PROVIDER_TYPES.OPENAI_COMPAT,
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        defaultModel: 'gpt-4o-mini-tts',
        responseFormat: 'mp3',
      },
      {
        id: 'prov-elevenlabs',
        name: 'ElevenLabs (Cloud)',
        type: PROVIDER_TYPES.ELEVENLABS,
        baseUrl: 'https://api.elevenlabs.io/v1',
        apiKey: '',
        defaultModel: 'eleven_flash_v2_5',
        outputFormat: 'mp3_44100_128',
      },
      {
        id: 'prov-webspeech',
        name: 'Browser Voices (Built-in)',
        type: PROVIDER_TYPES.WEB_SPEECH,
      },
    ],
    presets: [
      {
        id: 'preset-voicebox',
        name: 'Voicebox — Balanced',
        providerId: 'prov-voicebox',
        voice: '',
        model: 'qwen3-tts',
        speed: 1.0,
        playbackMode: PLAYBACK_MODES.BROWSER,
        chunkingMode: CHUNKING_MODES.INHERIT,
        chunkMaxChars: null,
        prefetchCount: null,
        extraParams: {},
      },
      {
        id: 'preset-voicebox-story',
        name: 'Voicebox — Story Flow (Paragraph)',
        providerId: 'prov-voicebox',
        voice: '',
        model: 'qwen3-tts',
        speed: 1.0,
        playbackMode: PLAYBACK_MODES.BROWSER,
        chunkingMode: CHUNKING_MODES.PARAGRAPH,
        chunkMaxChars: 1600,
        prefetchCount: 1,
        extraParams: {},
      },
      {
        id: 'preset-voicebox-handoff',
        name: 'Voicebox — Desktop App',
        providerId: 'prov-voicebox',
        voice: '',
        model: 'qwen3-tts',
        speed: 1.0,
        playbackMode: PLAYBACK_MODES.VOICEBOX_HANDOFF,
        chunkingMode: CHUNKING_MODES.FULL,
        chunkMaxChars: null,
        prefetchCount: 0,
        extraParams: {},
      },
      {
        id: 'preset-kokoro-local',
        name: 'Kokoro Local — Heart (1.1x)',
        providerId: 'prov-kokoro-local',
        voice: 'af_heart',
        model: 'kokoro',
        speed: 1.1,
        playbackMode: PLAYBACK_MODES.BROWSER,
        chunkingMode: CHUNKING_MODES.INHERIT,
        chunkMaxChars: null,
        prefetchCount: null,
        extraParams: {},
      },
      {
        id: 'preset-kokoro-browser',
        name: 'In-Browser AI — Kokoro Heart',
        providerId: 'prov-kokoro-browser',
        voice: 'af_heart',
        model: 'onnx-community/Kokoro-82M-v1.0-ONNX',
        speed: 1.0,
        playbackMode: PLAYBACK_MODES.BROWSER,
        chunkingMode: CHUNKING_MODES.SENTENCE,
        chunkMaxChars: 280,
        prefetchCount: 1,
        extraParams: {},
      },
      {
        id: 'preset-webspeech',
        name: 'Browser Voice (Instant)',
        providerId: 'prov-webspeech',
        voice: '',
        model: '',
        speed: 1.05,
        playbackMode: PLAYBACK_MODES.BROWSER,
        chunkingMode: CHUNKING_MODES.SENTENCE,
        chunkMaxChars: 320,
        prefetchCount: 0,
        extraParams: {},
      },
    ],
  };
}
