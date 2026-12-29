import { outsider } from './advice.ts';
import type { Lineup, Llm, Settings } from './types.ts';

// 화면에서 LLM마다 무대를 하나씩 보여주는 데 쓴다.

export const LLMS: Llm[] = ['claude', 'codex', 'antigravity', 'gemini'];

/** 이 모델을 돌리는 LLM */
export const llmOf = (model: string) => (outsider(model)?.toLowerCase() ?? 'claude') as Llm;

/** 설정에서 어딘가에 고른 LLM을 모두 모은다. 모델을 부르지 않는 단계는 구현을 맡은 LLM의 것으로 본다. */
export function lineupOf({ models, advisors, together, agents }: Settings): Lineup {
  const implement = llmOf(models.implement);
  const stages = {
    analyze: llmOf(models.analyze), plan: llmOf(models.plan), implement, verify: models.verify ? llmOf(models.verify) : implement, review: llmOf(models.review), commit: implement,
  };
  const helping = [...advisors, ...together.analyze, ...together.review, ...agents.filter((agent) => agent.on).map((agent) => agent.model)];
  const used = new Set([...Object.values(stages), ...helping.map(llmOf)]);
  return { llms: LLMS.filter((llm) => used.has(llm)), stages };
}
