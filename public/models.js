/** 화면에서 고를 수 있는 모델과 그 소개 */

/** 버전을 적지 않은 이름은 설치된 Claude Code가 버전을 정한다. */
const FAMILIES = [
  ['haiku', 'Haiku', '빠르고 가벼움', ['5.5', '4.5']],
  ['sonnet', 'Sonnet', '균형', ['5.6', '5.5', '5', '4.6']],
  ['opus', 'Opus', '가장 꼼꼼함', ['5.6', '5.5', '5', '4.8', '4.7', '4.6']],
];
export const MODELS = FAMILIES.map(([alias, name, about, versions]) => [`${name} (${about})`,
  { [alias]: `${name} 자동`, ...Object.fromEntries(versions.map((version) => [`claude-${alias}-${version.replace('.', '-')}`, `${name} ${version}`])) }]);
const MODEL_NAMES = Object.assign({}, ...MODELS.map(([, models]) => models));
export const EFFORTS = { '': '기본값', low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };
/** 일을 맡길 수 있는 다른 회사의 AI. Codex와 Antigravity의 모델은 자주 바뀌어 이 Mac에 설치된 것이 알려준 것만 보여준다. */
export const OTHERS = {
  codex: {
    name: 'Codex', company: 'OpenAI', account: 'Codex에 로그인한 계정',
    models: (status) => status?.models ?? [],
    setup: ({ installed }) => `위쪽 메뉴의 LLM 연결에서 ${installed ? '로그인해 주세요' : '설치하고 로그인할 수 있습니다'}.`,
  },
  antigravity: {
    name: 'Antigravity', company: 'Google', account: 'Antigravity에 로그인한 Google 계정',
    models: (status) => status?.models ?? [],
    setup: ({ installed }) => `위쪽 메뉴의 LLM 연결에서 ${installed ? '로그인해 주세요' : '설치하고 로그인할 수 있습니다'}.`,
    warning: 'Antigravity로 보낸 내용은 Google이 제품 개선에 쓰고 사람이 볼 수도 있습니다. 회사 코드라면 먼저 터미널에서 agy를 켜고 /config의 Enable Telemetry를 끄세요.',
  },
  gemini: {
    name: 'Gemini', company: 'Google', account: 'Gemini API 키의 계정',
    // 무료 키는 Carbon과 Neon의 한도가 0이다.
    models: () => [['gemini-4-carbon', 'Carbon (유료 키 필요)'], ['gemini-4-neon', 'Neon (유료 키 필요)'], ['gemini-helium', 'Helium'], ['gemini-3.8-flash', '3.8 Flash'], ['gemini-3.5-flash-lite', '3.5 Flash Lite']]
      .map(([id, name]) => ({ id: `gemini:${id}`, name })),
    setup: ({ installed, unsupported }) => `${unsupported ? '지금 방식으로 설치한 Gemini CLI는 쓸 수 없습니다. ' : ''}위쪽 메뉴의 LLM 연결에서 ${installed && !unsupported ? 'API 키를 넣어 주세요' : '설치할 수 있습니다'}.`,
    warning: '무료 API 키로 보낸 내용은 Google이 제품 개선에 쓰고 사람이 읽을 수도 있습니다. 회사 코드라면 결제를 연결한 유료 키만 쓰세요.',
    noEffort: true,
  },
};
export const otherOf = (model) => Object.keys(OTHERS).find((id) => model === id || model.startsWith(`${id}:`));
export const otherModels = (id, data) => ({ [id]: `${OTHERS[id].name} 자동`, ...Object.fromEntries(OTHERS[id].models(data.others?.[id]).map((model) => [model.id, `${OTHERS[id].name} ${model.name}`])) });
export const shortName = (model, data) => {
  const other = otherOf(model);
  return MODEL_NAMES[model] ?? (other ? otherModels(other, data)[model] ?? model.replace(`${other}:`, `${OTHERS[other].name} `) : model);
};
export const effortName = (model, effort) => (OTHERS[otherOf(model)]?.noEffort || !effort ? '' : ` · ${EFFORTS[effort] ?? effort}`);
/** 지금 쓸 수 있는 다른 회사의 AI */
export const readyOthers = (data) => Object.keys(OTHERS).filter((id) => data.others?.[id]?.ready);
/** 다시 켜기 전의 앱은 함께 고민하기를 모른다. */
export const canAdvise = (data) => Array.isArray(data.advisors);
/** 다시 켜기 전의 앱은 구현을 다른 회사의 AI에게 맡기기, 검증 에이전트, 에이전트 만들기를 모른다. */
export const canCrew = (data) => Array.isArray(data.crew);
